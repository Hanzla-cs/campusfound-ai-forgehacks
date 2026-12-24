// Helpers for the acceptance run: a disposable local database, the built app, people and a browser.
import { spawn, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

const { CF_E2E_URL: url, CF_E2E_ANON_KEY: anon, CF_E2E_SERVICE_KEY: service, CF_STACK = "sbproj" } = process.env;
if (!url || !anon || !service) throw new Error("Set CF_E2E_URL, CF_E2E_ANON_KEY and CF_E2E_SERVICE_KEY");
if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname)) throw new Error("Refusing to run: local databases only");
export { delay, randomUUID, url, anon, service };
// localhost, not 127.0.0.1: Next.js reports its own address as localhost, and the same-site check compares the two.
export const base = "http://localhost:3210";
export const out = process.env.CF_OUT ?? "/tmp/acceptance-out";
mkdirSync(out + "/screens", { recursive: true });
export const admin = createClient(url, service, { auth: { persistSession: false } });
const playwright = createRequire(import.meta.url)(process.env.CF_PLAYWRIGHT ?? "playwright");

/** Everything that must never show up in a log. Checked by X08. */
export const secrets = new Set();
export const secret = (text) => { secrets.add(text); return text; };

/* ---------- app and services ---------- */
export const appLog = out + "/app.log";
let app;
export async function startApp(extra = {}) {
  // Another copy left on this port would answer in place of the one under test, and its log would be lost.
  if (await fetch(base + "/api/me").then(() => true, () => false)) throw new Error("Port 3210 is already in use. Stop the other app first.");
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "3210"], {
    env: { ...process.env, CF_E2E_SERVICE_KEY: "", NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: anon, NEXT_TELEMETRY_DISABLED: "1", ...extra }, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [app.stdout, app.stderr]) stream.on("data", (chunk) => appendFileSync(appLog, chunk));
  for (let i = 0; i < 100; i++) { if (app.exitCode !== null) throw new Error("The app stopped while starting"); try { await fetch(base + "/api/me"); return; } catch { await delay(150); } }
  throw new Error("The app did not start");
}
export async function stopApp() { const gone = new Promise((r) => app.once("exit", r)), late = setTimeout(() => app.kill("SIGKILL"), 8_000); app.kill(); await gone; clearTimeout(late); }
export const container = (action, name) => execFileSync("docker", [action, `supabase_${name}_${CF_STACK}`], { stdio: "pipe" });
export async function waitFor(check, seconds = 40) { for (let i = 0; i < seconds * 4; i++) { if (await check().catch(() => false)) return true; await delay(250); } return false; }
/** Runs SQL as the database owner. Only for setup a user cannot do, such as making a pass old. */
export function sql(text) {
  try { return { ok: true, text: execFileSync("docker", ["exec", "-i", `supabase_db_${CF_STACK}`, "psql", "-U", "postgres", "-XqAt", "-v", "ON_ERROR_STOP=1"], { input: text, stdio: ["pipe", "pipe", "pipe"] }).toString().trim() }; }
  catch (e) { return { ok: false, text: String(e.stderr) }; }
}

/* ---------- people and places ---------- */
export async function campus(name = "Campus") {
  const id = randomUUID(), desk = randomUUID(), room = randomUUID();
  const a = await admin.from("institutions").insert({ id, name: `${name} ${id.slice(0, 4)}` });
  const b = await admin.from("campus_locations").insert([{ id: desk, institution_id: id, name: "Main desk", is_dropoff: true }, { id: room, institution_id: id, name: "Science Hall", is_dropoff: false }]);
  if (a.error || b.error) throw new Error("setup: " + (a.error ?? b.error).message);
  return { id, desk, room, q: `?institutionId=${id}` };
}
/** Students here have already closed the safety tips, unless a scenario is about them. */
export async function person(site, role, { tips = false } = {}) {
  const email = `t-${randomUUID().slice(0, 13)}@example.test`, password = secret(randomUUID());
  const made = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (made.error) throw new Error("setup: " + made.error.message);
  const id = made.data.user.id;
  if (role) { const joined = await admin.from("memberships").insert({ institution_id: site.id, user_id: id, role }); if (joined.error) throw new Error("setup: " + joined.error.message); }
  const jar = new Map();
  const db = createServerClient(url, anon, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (all) => { for (const { name, value } of all) if (value) jar.set(name, value); else jar.delete(name); } } });
  const signed = await db.auth.signInWithPassword({ email, password });
  if (signed.error) throw new Error("setup: " + signed.error.message);
  if (role === "student" && !tips) { const closed = await db.rpc("cf_mark_tips_seen", { p_institution_id: site.id }); if (closed.error) throw new Error("setup: " + closed.error.message); }
  return { id, email, password, role, site, db, jar, cookie: () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ") };
}
export async function team(name) {
  const site = await campus(name);
  const [s1, s2, ana, ben] = await Promise.all([person(site, "staff"), person(site, "staff"), person(site, "student"), person(site, "student")]);
  return { site, s1, s2, ana, ben };
}

/* ---------- API ---------- */
export async function api(who, path, body, { headers = {}, cookie } = {}) {
  const raw = Buffer.isBuffer(body) || typeof body === "string";
  const res = await fetch(base + path, { method: body === undefined ? "GET" : "POST", redirect: "manual", body: raw ? body : body && JSON.stringify(body),
    headers: { "idempotency-key": randomUUID(), ...(who || cookie ? { cookie: cookie ?? who.cookie() } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers } });
  const text = await res.text();
  let json = {}; try { json = JSON.parse(text); } catch { /* A page, not data. */ }
  return { status: res.status, text, data: json.data ?? null, error: json.error ?? null, headers: res.headers };
}
export async function ok(who, path, body) {
  const res = await api(who, path, body);
  if (res.status >= 300) throw new Error(`setup: ${path.split("?")[0]} answered ${res.status} ${res.text.slice(0, 160)}`);
  return res.data;
}
export const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
export const report = (who, category, description, { color = null, days = 1, place = null } = {}) =>
  ok(who, "/api/reports", { institutionId: who.site.id, category, description, color, locationId: place, occurredAt: ago(days) });
export const search = (who, id) => ok(who, `/api/reports/${id}/matches`, { institutionId: who.site.id });
export const register = (who, category, description, { color = null, days = 0.5, place = null, hidden = `hidden mark ${randomUUID()}` } = {}) =>
  ok(who, "/api/inventory", { institutionId: who.site.id, category, description, color, locationId: place, occurredAt: ago(days), privateEvidence: secret(hidden), custodyNote: "Shelf Q7" }).then((item) => ({ ...item, hidden }));
export const deposit = (who, extra = {}) => ok(who, "/api/inventory/quick-intake", { institutionId: who.site.id, category: "electronics", receivedLocationId: who.site.desk, custodyConfirmed: true, ...extra });
export const act = (who, claim, action, extra = {}) => api(who, `/api/recovery/claims/${claim}/actions`, { institutionId: who.site.id, action, ...extra });
export const redeem = (who, token, { site = who.site.id, identityChecked = true } = {}) => api(who, "/api/recovery/pickup/redeem", { institutionId: site, token, identityChecked });
export const ALL = ["details_match", "context_match", "provenance_verified", "conflict_resolved"];
export const proof = (text = `private proof ${randomUUID()}`) => ({ details: secret(text), context: secret(`last had it at lunch ${randomUUID()}`), provenance: secret(`receipt from the shop ${randomUUID()}`) });

let serial = 0;
const words = ["walnut", "copper", "velvet", "marble", "saffron", "indigo", "bamboo", "crimson", "pebble", "lantern", "harbor", "meadow", "falcon", "glacier", "tulip", "anchor"];
/** A description no other item shares, so a scenario only ever meets its own item. */
export const unique = (noun) => { serial += 1; const code = serial.toString(36).padStart(3, "z"); return `${noun} engraved ${words[serial % 16]}${code} ${words[(serial * 7 + 3) % 16]}${code}`; };
/** One available item and, for each student, a report with that item as a suggestion. */
export async function matched(staff, students, category = "electronics", hidden) {
  const text = unique("Folding gadget"), item = await register(staff, category, text, hidden ? { hidden } : {});
  const cases = await Promise.all(students.map(async (who) => {
    const lostReport = await report(who, category, text), found = await search(who, lostReport.id);
    if (!found.candidates.length) throw new Error("setup: no suggestion for " + text);
    return { who, report: lostReport.id, candidate: found.candidates[0].id };
  }));
  return { item, cases, text };
}
export const claimOn = (c, evidence = proof()) => api(c.who, "/api/recovery/claims", { institutionId: c.who.site.id, reportId: c.report, candidateId: c.candidate, privateEvidence: evidence });
export async function claimed(staff, students, category) {
  const m = await matched(staff, students, category);
  for (const c of m.cases) { const res = await claimOn(c); if (res.status !== 201) throw new Error("setup: claim " + res.text); c.claim = res.data.id; }
  return m;
}
export async function approved(t, category = "electronics") {
  const m = await claimed(t.s1, [t.ana], category), c = m.cases[0];
  for (const [who, action] of [[t.s1, "verify"], [t.s2, "approve"]]) { const res = await act(who, c.claim, action, { checks: ALL }); if (res.status !== 200) throw new Error("setup: " + action + res.text); }
  return { ...m, ...c };
}
export async function pass(who, claim) { const res = await act(who, claim, "issue_pickup"); if (res.status !== 201) throw new Error("setup: pass " + res.text); return secret(res.data.token); }
export const itemNow = (id) => admin.from("found_items").select("*").eq("id", id).single().then((r) => r.data);
export const claimNow = (id) => admin.from("claims").select("*").eq("id", id).single().then((r) => r.data);
export const reportNow = (id) => admin.from("lost_reports").select("*").eq("id", id).single().then((r) => r.data);
export const countOf = (table, column, value) => admin.from(table).select("*", { count: "exact", head: true }).eq(column, value).then((r) => r.count);

/* ---------- browser ---------- */
let browser;
export const openBrowser = async () => { browser = await playwright.chromium.launch(); };
export const closeBrowser = () => browser?.close();
export async function view(who, { phone = false } = {}) {
  const context = await browser.newContext({ timezoneId: "America/Denver", viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  if (who) await context.addCookies([...who.jar].map(([name, value]) => ({ name, value, url: base })));
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.dialogs = [];
  page.on("dialog", (d) => { page.dialogs.push(d.message()); void d.accept(); });
  page.go = (path) => page.goto(base + path);
  page.done = () => context.close();
  return page;
}
/** The server saves the first request to this address, but its answer never reaches the page. Later answers do. Keeps every key and answer. */
export async function loseFirstAnswer(page, path) {
  const seen = { keys: [], answers: [] };
  await page.route((u) => u.pathname === path, async (r) => {
    if (r.request().method() !== "POST") return r.continue();
    const res = await r.fetch(); seen.keys.push(r.request().headers()["idempotency-key"]); seen.answers.push({ status: res.status(), ...(await res.json()) });
    return seen.answers.length === 1 ? r.abort("connectionreset") : r.fulfill({ response: res });
  });
  return seen;
}
export async function typeSignIn(page, email, password) {
  await page.go("/auth/sign-in");
  await page.getByLabel("Email").fill(email); await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}
export const localTime = (page, hoursAgo) => page.evaluate((h) => { const d = new Date(Date.now() - h * 3_600_000); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); }, hoursAgo);
export const save = (name, value) => writeFileSync(`${out}/${name}`, value);
export const readLog = () => { try { return readFileSync(appLog, "utf8"); } catch { return ""; } };
