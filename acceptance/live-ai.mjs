// Runs M02, M03, M05 and M18 with the real Cohere API and invented items. Needs Node 22 or later, npm ci and a key. No database, no Docker.
//   node --import tsx acceptance/live-ai.mjs --key-file=D:/CampusFound/.env.local
//   node --import tsx acceptance/live-ai.mjs --dry-run      no key, no network, nothing saved: checks the steps and counts the calls
// It sends 11 requests with 14 texts and 3 drawings, waits 65 seconds once, and stops itself at 12 requests.
// It reads only the COHERE_API_KEY lines of the file, never shows the key, and can reach no address but api.cohere.com.
// The matching code, the thresholds and the photo handling are the app's own. The database is replaced by the list in fixtures.mjs.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { inventory, lost } from "./fixtures.mjs";
import { DEFAULT_THRESHOLDS, DEFAULT_WEIGHTS } from "../src/features/matching/config.ts";
import { CampusFoundMatchingEngine } from "../src/features/matching/engine.ts";
import { buildProviderChain } from "../src/features/matching/provider-chain.ts";
import { matchPhotos } from "../src/lib/matching/photos.ts";
import { runAiMatch } from "../src/lib/matching/run.ts";

const LIMIT = 12, PAUSE = 65_000, frozen = { aiMinScore: 0.48, minSemanticSimilarity: 0.38, minVisualSimilarity: 0.45, rulesMinScore: 0.45 };
const args = process.argv.slice(2), dry = args.includes("--dry-run"), file = args.find((a) => a.startsWith("--key-file="))?.slice(11);
const stop = (why) => { console.error("STOPPED. " + why); process.exit(2); };
if (JSON.stringify(DEFAULT_THRESHOLDS) !== JSON.stringify(frozen)) stop("The matching thresholds are not the frozen ones");
if (args.some((a) => a !== "--dry-run" && !a.startsWith("--key-file=")) || dry === Boolean(file)) stop("Use --key-file=<path>, or --dry-run");
function readKey() {
  let text; try { text = readFileSync(file, "utf8"); } catch { stop("The key file can't be read"); }
  const keys = [...new Set([...text.matchAll(/^[ \t]*(?:export[ \t]+)?COHERE_API_KEY[ \t]*=[ \t]*(.*?)[ \t]*\r?$/gm)].map(([, v]) => v.replace(/^(["'])(.*)\1$/, "$2").trim()).filter(Boolean))];
  if (keys.length !== 1) stop(keys.length ? "The file has more than one different COHERE_API_KEY" : "The file has no COHERE_API_KEY with a value");
  if (!/^[\x21-\x7e]{20,}$/.test(keys[0])) stop("The COHERE_API_KEY value doesn't look like a key");
  console.log("Key found in the file. It is not shown."); return keys[0];
}
const key = dry ? "dry-run-without-a-key" : readKey();

/* ---------- the only way out ---------- */
const requests = [];
// Without a key: words become a vector of the words they share. This checks the steps, never the quality.
const bag = (text) => { const v = Array(512).fill(0); for (const w of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) v[[...w].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 512, 7)] += 1; return v; };
const standIn = ({ texts, images }) => Response.json({ embeddings: { float: texts ? texts.map(bag) : images.map((_, i) => bag("drawing " + i)) } });
async function fetchImpl(input, init) {
  const url = new URL(String(input)); if (url.origin !== "https://api.cohere.com") stop("A request to another address was refused");
  if (requests.length >= LIMIT) stop(`More than ${LIMIT} requests, so something is wrong`);
  const body = JSON.parse(init.body), entry = { texts: body.texts?.length ?? 0, images: body.images?.length ?? 0, model: body.model, status: null, ms: 0 }, from = Date.now(); requests.push(entry);
  try { const res = dry ? standIn(body) : await fetch(url, { ...init, redirect: "error" }); entry.status = res.status; return res; } finally { entry.ms = Date.now() - from; }
}
const providers = buildProviderChain({ cohereApiKey: key, fetchImpl }), engine = new CampusFoundMatchingEngine({ providers, allowRulesFallback: false });

/* ---------- one search, through the app's own code ---------- */
const uuid = (n) => `c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`, campus = uuid(900), scope = { institutionId: campus, reportId: uuid(901), studentId: uuid(902) };
const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString(), items = inventory.map(([name, category, description, color, days], n) => ({ name, id: uuid(n + 1), category, description, color, days })), nameOf = (id) => items.find((i) => i.id === id)?.name;
const round = (n) => n === null || n === undefined ? null : Math.round(n * 10_000) / 10_000;
async function search([category, description, color, days], photo) {
  const row = (i) => ({ category: i.category, description: i.description, color: i.color, location_id: null, occurred_at: ago(i.days) }), at = requests.length;
  let seen = null, stored = null;
  const rpc = async (name, input) => {
    if (name === "cf_ai_match_context") return { data: { report: row({ category, description, color, days }), items: items.filter((i) => i.category === category).map((i) => ({ id: i.id, ...row(i) })) }, error: null };
    stored = input.p_candidates; return { data: stored.length, error: null };
  };
  const photos = photo && matchPhotos({ list: async (site, ids) => ids.includes(photo.item) ? [{ found_item_id: photo.item, object_path: `${site}/${photo.item}/desk.jpg` }] : [], read: async () => photo.desk }, campus, photo.student);
  const looking = photos ? new CampusFoundMatchingEngine({ providers, allowRulesFallback: false, imageResolver: photos.resolve }) : engine;
  const answer = await runAiMatch({ rank: async (r) => { seen = await looking.rankWithDiagnostics(r); return seen.result; } }, rpc, scope, photos);
  return {
    // Anything but a stored AI answer means that the AI was not judged, which is never a pass.
    answered: Boolean(answer && typeof answer === "object"), state: answer?.state ?? answer ?? "no AI answer", method: answer?.method ?? null, version: answer?.version ?? null,
    problem: seen?.providerAttempts.find((a) => a.errorCode)?.errorCode ?? seen?.photoErrorCode ?? null, suggested: (stored ?? []).map((c, n) => ({ rank: n + 1, item: nameOf(c.found_item_id), score: c.score })),
    compared: (seen?.breakdowns ?? []).map((b) => ({ item: nameOf(b.itemId), text: round(b.semantic), photo: round(b.visual), combined: round(b.combinedScore), passedContentGate: b.passedContentGate, passedThreshold: b.passedThreshold })).sort((a, b) => b.combined - a.combined),
    requests: requests.length - at,
  };
}

/* ---------- drawings, the same kind as in tests/photo-match-smoke.mjs ---------- */
const draw = (body, bg) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="${bg}"/>${body}</svg>`)).jpeg().toBuffer();
const wallet = (tilt) => `<g transform="rotate(${tilt} 320 240)"><rect x="150" y="130" width="340" height="220" rx="22" fill="#5b3318"/><rect x="164" y="144" width="312" height="192" rx="14" fill="none" stroke="#d8b48a" stroke-width="4" stroke-dasharray="10 8"/><path d="M320 130v220" stroke="#3b1f0d" stroke-width="6"/><path d="M400 215l-55-28 30 40-30 10 40 8-8 45 23-35 23 35-8-45 40-8-30-10 30-40z" fill="none" stroke="#e8c48f" stroke-width="5"/></g>`;
const bottle = `<rect x="280" y="40" width="80" height="50" rx="8" fill="#222"/><path d="M285 90h70v40q45 20 45 70v210q0 30-30 30H270q-30 0-30-30V200q0-50 45-70z" fill="#1f7fd6"/><rect x="240" y="250" width="160" height="80" fill="#fff"/>`;
const desk = await draw(wallet(0), "#c9ccd4"), own = await draw(wallet(14), "#f3e7d3"), other = await draw(bottle, "#dfeedd"), eagle = items.find((i) => i.name === "eagle");
const walletText = ["wallets", "Brown bifold wallet with an eagle stitched on it", "brown", 2];

/* ---------- the scenarios, with one control each way ---------- */
const results = {}, among = (r, name) => r.suggested.some((s) => s.item === name);
function record(id, what, r, passed, expected) {
  results[id] = { status: !r.answered ? "BLOCKED" : passed ? "PASS" : "FAIL", what, expected, ...r };
  console.log(`\n${id} ${results[id].status}  ${what}\n   expected: ${expected}\n   answer: ${r.state}${r.method ? ", " + r.method : ""}${r.problem ? ", problem " + r.problem : ""}. Suggested: ${r.suggested.map((s) => `${s.rank}. ${s.item} ${s.score}`).join("  ") || "nothing"}`);
  for (const c of r.compared) console.log(`   ${c.item.padEnd(10)} words ${c.text}  photo ${c.photo ?? "none"}  combined ${c.combined}  ${c.passedContentGate && c.passedThreshold ? "passes" : "refused"}`);
}
console.log(`${dry ? "DRY RUN, not a result. " : ""}Thresholds: words ${frozen.minSemanticSimilarity}, photo ${frozen.minVisualSimilarity}, combined ${frozen.aiMinScore}`);
const startedAt = new Date().toISOString();
for (const id of ["M02", "M03", "M05"]) { const r = await search(lost[id]), want = lost[id][4]; record(id, `"${lost[id][1]}"`, r, among(r, want), `${want} is among the suggestions`); if (!r.answered) stop(`Cohere gave no usable answer (${r.problem ?? "no reason given"}), so nothing was judged and nothing is saved`); }
{ const r = await search(lost.M09); record("M09-control", `"${lost.M09[1]}"`, r, r.suggested.length === 0, "nothing, because no tablet was handed in"); }
{ const r = await search(walletText, { item: eagle.id, desk, student: own }); record("M18-control", "Text of the eagle wallet, with a drawing of the same wallet", r, among(r, "eagle") && r.compared.find((c) => c.item === "eagle").photo !== null, "eagle is suggested after its photo was compared"); }
if (!dry) { console.log("\nWaiting 65 seconds, because a trial key takes 5 photos a minute"); await new Promise((ok) => setTimeout(ok, PAUSE)); }
{ const r = await search(walletText, { item: eagle.id, desk, student: other }); record("M18", "Text of the eagle wallet, with a drawing of a bottle", r, !among(r, "eagle") && r.compared.find((c) => c.item === "eagle")?.photo != null, "eagle is not suggested, because the photos contradict each other"); }

const count = (s) => Object.values(results).filter((r) => r.status === s).length, totals = { PASS: count("PASS"), FAIL: count("FAIL"), BLOCKED: count("BLOCKED") };
const sum = (k) => requests.reduce((n, r) => n + r[k], 0);
console.log(`\n${JSON.stringify(totals)}. Requests to Cohere: ${requests.length}, texts ${sum("texts")}, drawings ${sum("images")}${dry ? ". DRY RUN, nothing was sent or saved" : ""}`);
if (!dry) {
  const root = fileURLToPath(new URL("..", import.meta.url)), git = (...a) => execFileSync("git", a, { cwd: root }).toString().trim();
  const saved = { startedAt, finishedAt: new Date().toISOString(), testedCommit: git("rev-parse", "HEAD"), uncommittedChanges: git("status", "--porcelain", "--", "src", "acceptance", "package-lock.json").split("\n").filter((l) => l && !l.startsWith("??")).length,
    environment: "Real Cohere API. The app's matching code without its database, web server or browser. Invented items and drawings", thresholds: DEFAULT_THRESHOLDS, weights: DEFAULT_WEIGHTS, requests, totals, results };
  const path = `acceptance/results/live-ai-${startedAt.replace(/[:.]/g, "-")}-${saved.testedCommit.slice(0, 7)}.json`; mkdirSync(root + "acceptance/results", { recursive: true });
  writeFileSync(root + path, JSON.stringify(saved, null, 1) + "\n", { flag: "wx" }); console.log("Saved " + path);
}
process.exitCode = !dry && (totals.FAIL || totals.BLOCKED) ? 1 : 0;
