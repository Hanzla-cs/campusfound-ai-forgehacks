// The real Next.js route and storage code, against a local stand-in for Supabase. Run after npm run build.
// By default Cohere is a local stand-in too. With --live and COHERE_API_KEY set, photos go to the real API:
//   node --env-file=.env.local tests/photo-match-smoke.mjs --live
// The pictures are simple drawings. They prove the path works, not how accurate it is.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";

const live = process.argv.includes("--live");
if (live) assert.ok(process.env.COHERE_API_KEY, "COHERE_API_KEY is not set");
const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222";
const S = "33333333-3333-4333-8333-333333333333", F = "55555555-5555-4555-8555-555555555555";
const R = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", I = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SERVICE = "mock-service-role", at = new Date().toISOString(), now = Math.floor(Date.now() / 1000);
const b64 = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
const account = (id) => ({ id, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: at });
const jwt = (id) => [b64({ alg: "HS256", typ: "JWT" }), b64({ sub: id, exp: now + 3600, role: "authenticated" }), "bW9jaw"].join(".");
const cookie = (id) => "sb-127-auth-token=base64-" + b64({ access_token: jwt(id), refresh_token: "mock", expires_at: now + 3600, expires_in: 3600, token_type: "bearer", user: account(id) });
// AI searches are limited per student, so each check signs in as a new one unless it tests the limit.
let students = 0, searching = S;
const newStudent = () => S.slice(0, -4) + String(++students).padStart(4, "0");

const wallet = (tilt, bg) => `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="${bg}"/><g transform="rotate(${tilt} 320 240)"><rect x="150" y="130" width="340" height="220" rx="22" fill="#5b3318"/><rect x="164" y="144" width="312" height="192" rx="14" fill="none" stroke="#d8b48a" stroke-width="4" stroke-dasharray="10 8"/><path d="M150 230h340" stroke="#3b1f0d" stroke-width="6"/><circle cx="450" cy="240" r="14" fill="#d9a531"/></g></svg>`;
const bottle = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#dfeedd"/><rect x="280" y="40" width="80" height="50" rx="8" fill="#222"/><path d="M285 90h70v40q45 20 45 70v210q0 30-30 30H270q-30 0-30-30V200q0-50 45-70z" fill="#1f7fd6"/><rect x="240" y="250" width="160" height="80" fill="#fff"/></svg>`;
const draw = (svg) => sharp(Buffer.from(svg)).jpeg().toBuffer();
const pictures = { desk: await draw(wallet(0, "#c9ccd4")), own: await draw(wallet(14, "#f3e7d3")), bottle: await draw(bottle),
  // The stand-in for Cohere refuses this one.
  refused: await sharp({ create: { width: 640, height: 480, channels: 3, background: "#ff00ff" } }).jpeg().toBuffer() };
const damaged = (photo) => photo.subarray(0, photo.length >> 1);

const base = { category: "wallets", color: "brown", location_id: null, occurred_at: at };
const path = `${A}/${I}/99999999-9999-4999-8999-999999999999.jpg`, second = path.replace("9999.jpg", "9998.jpg");
let mode = "normal", saved = [], seen = [];
const problems = [];
const mock = createServer(async (req, res) => {
  const reply = (status, data) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
  try {
    const url = new URL(req.url, "http://127.0.0.1"), p = url.pathname, q = url.searchParams;
    const bearer = req.headers.authorization?.replace(/^Bearer /, ""), sub = bearer?.split(".")[1] && JSON.parse(Buffer.from(bearer.split(".")[1], "base64url")).sub, user = sub && bearer === jwt(sub) ? sub : undefined;
    const service = bearer === SERVICE || req.headers.apikey === SERVICE;
    let raw = ""; for await (const chunk of req) raw += chunk;
    const args = raw ? JSON.parse(raw) : {};
    seen.push(p.split("/").pop());
    if (p === "/auth/v1/user") return user ? reply(200, account(user)) : reply(401, { code: "bad_jwt" });
    if (p === "/rest/v1/memberships") return reply(200, q.get("institution_id") === "eq." + A ? [{ role: user === F ? "staff" : "student" }] : []);
    if (p === "/rest/v1/rpc/cf_ai_match_context") {
      assert.ok(service); assert.deepEqual(args, { p_institution_id: A, p_report_id: R, p_student_id: searching, p_limit: 192 });
      return reply(200, { report: { ...base, description: mode === "vague" ? "Brown wallet" : "Brown leather bifold wallet with stitched edge" }, items: mode === "vague" || mode === "nothing_at_desk" ? [] : [{ ...base, id: I, description: "Leather bifold wallet, contrast stitching, brass snap" }] });
    }
    if (p === "/rest/v1/item_images") {
      assert.ok(service, "photos are read with the server credential");
      assert.equal(q.get("institution_id"), "eq." + A); assert.equal(q.get("found_item_id"), `in.(${I})`);
      return mode === "list_down" ? reply(500, { code: "XX000" }) : reply(200, mode === "no_desk_photo" ? [] : [path, second].map((object_path) => ({ found_item_id: I, object_path })));
    }
    if (p === `/storage/v1/object/campusfound-items/${path}` || p === `/storage/v1/object/campusfound-items/${second}`) {
      assert.ok(service);
      if (mode === "file_missing") return reply(404, { statusCode: "404", error: "not_found", message: path });
      res.writeHead(200, { "content-type": "image/jpeg" }); return res.end(mode === "all_damaged" || (mode === "first_damaged" && p.endsWith(path)) ? damaged(pictures.desk) : pictures.desk);
    }
    if (p === "/rest/v1/rpc/cf_store_ai_matches") {
      assert.ok(service);
      saved = args.p_candidates.map((c, n) => ({ id: c.found_item_id, rank: n + 1, score: c.score, description: "Leather bifold wallet", category: "wallets", color: "brown", location_label: null, reasons: c.reasons, method: args.p_method, version: args.p_version }));
      return reply(200, saved.length);
    }
    if (p === "/rest/v1/rpc/cf_run_rules_match") return reply(200, 0);
    if (p === "/rest/v1/rpc/cf_report_candidates") return reply(200, saved);
    throw new Error("unexpected " + req.method + " " + p);
  } catch (e) { problems.push(String(e)); reply(500, { code: "MOCK" }); }
});
await new Promise((done) => mock.listen(0, "127.0.0.1", done));

let log = "";
async function start(port, extra) {
  const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:" + mock.address().port, NEXT_PUBLIC_SUPABASE_ANON_KEY: "mock-anon", SUPABASE_SERVICE_ROLE_KEY: SERVICE,
      OPENAI_API_KEY: "", NEXT_TELEMETRY_DISABLED: "1", ...(live ? {} : { COHERE_API_KEY: "mock-cohere", NODE_OPTIONS: "--import ./tests/fixtures/mock-cohere.mjs" }), ...extra },
    stdio: ["ignore", "pipe", "pipe"],
  });
  app.stdout.on("data", (d) => log += d); app.stderr.on("data", (d) => log += d);
  for (let i = 0; i < 80; i++) { try { await fetch(`http://127.0.0.1:${port}/api/me`); return app; } catch { await delay(150); } }
  app.kill(); throw new Error("app not ready\n" + log.slice(-2000));
}
let checks = 0;
async function send(port, label, status, body, { who = newStudent(), institution = A, type = "image/jpeg", origin } = {}) {
  saved = []; seen = []; searching = who;
  const started = performance.now();
  const res = await fetch(`http://127.0.0.1:${port}/api/reports/${R}/matches?institutionId=${institution}`, {
    method: "POST", body, headers: { "content-type": type, ...(who ? { cookie: cookie(who) } : {}), ...(origin ? { origin } : {}) },
  });
  const text = await res.text(), payload = JSON.parse(text), ms = Math.round(performance.now() - started);
  assert.equal(res.status, status, label + " " + text);
  assert.equal(res.headers.get("cache-control"), "no-store");
  for (const hidden of [path, "campusfound-items", "student-photo", "99999999"]) assert.ok(!text.includes(hidden), label + " leaks " + hidden);
  if (status !== 200) assert.equal(saved.length, 0, label + " saved a suggestion");
  checks++; console.log("PASS", label, status, payload.data?.state ?? payload.error.code, payload.data?.method ?? "", ms + "ms", (payload.data?.candidates ?? []).map((c) => [c.score, ...c.reasons].join("; ")).join(""));
  return payload.data;
}
const notCompared = async (label, body) => {
  assert.equal(await send(3202, label, 503, body), null);
  assert.ok(!seen.includes("cf_run_rules_match"), label + " fell back to rules");
};

const apps = await Promise.all([start(3202, { CF_AI_MATCHING: "on" }), start(3203, { CF_AI_MATCHING: "" })]);
try {
  const same = await send(3202, "own photo of the item", 200, pictures.own);
  assert.equal(same.state, "matched"); assert.equal(same.method, "multimodal"); assert.ok(seen.includes("cf_store_ai_matches"));
  const wrong = await send(3202, "same words, unrelated photo", 200, pictures.bottle);
  if (live) console.log("LIVE contradiction result:", wrong.state);
  else assert.deepEqual([wrong.state, wrong.method, wrong.candidates.length], ["no_match", "multimodal", 0]);
  const words = await send(3202, "no photo sent", 200, JSON.stringify({ institutionId: A }), { type: "application/json" });
  assert.deepEqual([words.state, words.method], ["matched", "semantic"]); assert.ok(!seen.includes("item_images"));
  if (!live) {
    mode = "no_desk_photo"; assert.equal((await send(3202, "desk has no photo", 200, pictures.own)).method, "semantic");
    mode = "file_missing"; await notCompared("desk photo missing", pictures.own);
    mode = "list_down"; await notCompared("photo list unavailable", pictures.own);
    mode = "first_damaged"; assert.equal((await send(3202, "first desk photo damaged, second one used", 200, pictures.own)).method, "multimodal");
    mode = "all_damaged"; await notCompared("every desk photo damaged", pictures.own);
    mode = "vague"; assert.equal(await send(3202, "vague report", 422, pictures.own), null); assert.ok(!seen.includes("cf_run_rules_match"));
    mode = "nothing_at_desk"; assert.deepEqual(await send(3202, "nothing at the desk could be it", 200, pictures.own), { state: "no_match", method: "rules_only", version: "rules-v2", candidates: [] });
    mode = "normal"; await notCompared("provider over its limit", pictures.refused);
    await send(3202, "damaged photo", 400, damaged(pictures.own));
    await send(3202, "not a photo", 400, Buffer.from("<svg/>"));
    await send(3202, "photo over 4 MB", 400, Buffer.concat([pictures.own, Buffer.alloc(4 * 1024 * 1024)]));
    const busy = newStudent();
    for (let i = 1; i <= 3; i++) await send(3202, "photo search " + i + " of one student", 200, pictures.own, { who: busy });
    assert.equal(await send(3202, "photo search 4 of the same student", 429, pictures.own, { who: busy }), null);
    assert.ok(!seen.includes("cf_ai_match_context") && !seen.includes("cf_run_rules_match"));
    assert.equal((await send(3202, "same student without a photo", 200, JSON.stringify({ institutionId: A }), { who: busy, type: "application/json" })).method, "rules_only");
    assert.equal((await send(3202, "another student is not affected", 200, pictures.own)).method, "multimodal");
    await send(3202, "empty file", 400, Buffer.alloc(0));
    await send(3202, "other campus", 403, pictures.own, { institution: B });
    await send(3202, "staff", 403, pictures.own, { who: F });
    await send(3202, "signed out", 401, pictures.own, { who: null });
    await send(3202, "another website", 403, pictures.own, { origin: "https://example.com" });
    await send(3203, "AI matching off", 503, pictures.own);
    assert.ok(!seen.includes("cf_ai_match_context") && !seen.includes("cf_run_rules_match"));
    assert.equal((await send(3203, "AI matching off, no photo", 200, JSON.stringify({ institutionId: A }), { type: "application/json" })).method, "rules_only");
    for (const [port, shown] of [[3202, true], [3203, false]]) {
      const html = await (await fetch(`http://127.0.0.1:${port}/student/reports/${R}/matches`, { headers: { cookie: cookie(S) } })).text();
      assert.equal(/photos\\?":(true|false)/.exec(html)?.[1], String(shown), "photo field follows the setting"); checks++;
    }
  }
  assert.deepEqual(problems, []);
  for (const hidden of [path, "mock-service-role", process.env.COHERE_API_KEY].filter(Boolean)) assert.ok(!log.includes(hidden), "server log leaks a private value");
  console.log(`${checks} photo matching HTTP checks passed. Supabase was a stand-in${live ? "; Cohere was the real API" : ", and so was Cohere"}.`);
} catch (e) { console.error(problems, log.slice(-3000)); throw e; }
finally { for (const app of apps) app.kill(); mock.closeAllConnections(); mock.close(); }
