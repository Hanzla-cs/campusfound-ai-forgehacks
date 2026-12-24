// End to end: built Next.js handlers -> real Supabase Auth, PostgREST, Storage and PostgreSQL.
// Runs only against a local Supabase stack and creates synthetic accounts there.
// Usage: see docs/CORE_RECOVERY_HANDOFF.md. Needs CF_E2E_URL, CF_E2E_ANON_KEY and CF_E2E_SERVICE_KEY.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, test } from "node:test";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";

const { CF_E2E_URL: url, CF_E2E_ANON_KEY: anon, CF_E2E_SERVICE_KEY: service } = process.env;
assert.ok(url && anon && service, "local stack settings are required");
assert.ok(["127.0.0.1", "localhost"].includes(new URL(url).hostname), "local stacks only");

const port = 3202, base = "http://127.0.0.1:" + port;
const admin = createClient(url, service, { auth: { persistSession: false } });
const A = randomUUID(), B = randomUUID(), desk = randomUUID(), hall = randomUUID(), otherDesk = randomUUID();
const people = {}, checks = ["details_match", "context_match", "provenance_verified"];
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let app, log = "";

async function person(name, institution, role) {
  const email = name + "-" + randomUUID().slice(0, 8) + "@example.test", password = randomUUID();
  const made = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ifError(made.error);
  const joined = await admin.from("memberships").insert({ institution_id: institution, user_id: made.data.user.id, role });
  assert.ifError(joined.error);
  const jar = new Map();
  const db = createServerClient(url, anon, { cookies: {
    getAll: () => [...jar].map(([key, value]) => ({ name: key, value })),
    setAll: (entries) => { for (const entry of entries) jar.set(entry.name, entry.value); },
  } });
  const signedIn = await db.auth.signInWithPassword({ email, password });
  assert.ifError(signedIn.error);
  people[name] = { email, password, jar, id: made.data.user.id, db, cookie: () => [...jar].map(([key, value]) => key + "=" + value).join("; ") };
}

/** Ends the session and starts another, as signing out and in does. */
async function signInAgain(name) {
  const { db, jar, email, password } = people[name];
  assert.ifError((await db.auth.signOut()).error); jar.clear();
  assert.ifError((await db.auth.signInWithPassword({ email, password })).error);
}

async function api(name, path, body, { type = "application/json", key = randomUUID() } = {}) {
  const raw = Buffer.isBuffer(body);
  const res = await fetch(base + path, {
    method: body ? "POST" : "GET", body: raw ? body : body && JSON.stringify(body),
    headers: { ...(name ? { cookie: people[name].cookie() } : {}), ...(body ? { "content-type": type, "idempotency-key": key } : {}) },
  });
  assert.match(res.headers.get("cache-control") ?? "", /no-store/);
  return { status: res.status, ...(await res.json()) };
}
async function ok(status, ...args) {
  const res = await api(...args);
  assert.equal(res.status, status, args.slice(0, 2).join(" ") + " " + JSON.stringify(res.error));
  return res.data;
}
const q = "?institutionId=" + A;
const act = (id, action, extra = {}) => ["/api/recovery/claims/" + id + "/actions", { institutionId: A, action, ...extra }];
const report = (name, category, description, color) => ok(201, name, "/api/reports",
  { institutionId: A, category, description, color, occurredAt: new Date().toISOString() });
const match = (name, id) => ok(200, name, "/api/reports/" + id + "/matches", { institutionId: A });
const claimBody = (reportId, candidateId, details) => ({ institutionId: A, reportId, candidateId,
  privateEvidence: { details, context: "Left it beside the reading room", provenance: "Shop receipt with matching serial" } });

before(async () => {
  assert.ifError((await admin.from("institutions").insert([{ id: A, name: "Synthetic A" }, { id: B, name: "Synthetic B" }])).error);
  assert.ifError((await admin.from("campus_locations").insert([
    { id: desk, institution_id: A, name: "Library desk", is_dropoff: true },
    { id: hall, institution_id: A, name: "Lecture hall", is_dropoff: false },
    { id: otherDesk, institution_id: B, name: "Other desk", is_dropoff: true }])).error);
  for (const [name, campus, role] of [["ana", A, "student"], ["ben", A, "student"], ["staff1", A, "staff"], ["staff2", A, "staff"],
    ["outsider", B, "staff"], ["visitor", B, "student"]]) await person(name, campus, role);
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)],
    { env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: anon, NEXT_TELEMETRY_DISABLED: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [app.stdout, app.stderr]) stream.on("data", (chunk) => { log += chunk; });
  for (let i = 0; ; i++) {
    try { await fetch(base + "/api/me"); break; } catch { assert.ok(i < 60, "app did not start " + log); await delay(200); }
  }
});
after(() => app?.kill());

let item, claims = {}, winner, token;

test("a drop-off is recorded in one request and stays invisible to matching", async () => {
  await ok(401, null, "/api/me");
  assert.deepEqual(await ok(200, "ana", "/api/dropoff-locations" + q), [{ id: desk, name: "Library desk" }]);
  const intake = { institutionId: A, category: "electronics", receivedLocationId: desk, custodyConfirmed: true, color: "silver" };
  await ok(403, "ana", "/api/inventory/quick-intake", intake);
  await ok(403, "outsider", "/api/inventory/quick-intake", intake);
  await ok(400, "staff1", "/api/inventory/quick-intake", { ...intake, custodyConfirmed: false });
  await ok(400, "staff1", "/api/inventory/quick-intake", { ...intake, receivedLocationId: hall });
  await ok(400, "staff1", "/api/inventory/quick-intake", { ...intake, receivedLocationId: otherDesk });
  item = await ok(201, "staff1", "/api/inventory/quick-intake", intake);
  assert.equal(item.status, "unverified");
  assert.match(item.reference, /^CF-[0-9A-F]{10}$/);
  assert.equal((await ok(200, "staff2", "/api/inventory" + q + "&status=unverified")).length, 1);
  const lost = await report("ana", "electronics", "Folding headphones with braided cable", "silver");
  assert.equal((await match("ana", lost.id)).state, "no_match");
  claims.ana = { report: lost.id };
});

test("item photos stay with staff of the same institution", async () => {
  const path = "/api/inventory/" + item.id + "/images" + q, type = { type: "image/png" };
  await ok(403, "ana", path, png, type);
  await ok(403, "outsider", path, png, type);
  await ok(403, "outsider", path.replace(A, B), png, type);
  await ok(400, "staff1", path, Buffer.from("<svg onload=alert(1)>"), type);
  await ok(201, "staff1", path, png, type);
  // What is stored is a fresh copy. A sender's own hidden data and a half file never get in.
  const camera = await sharp(png).resize(64, 48, { fit: "fill" }).withExif({ IFD0: { Copyright: "hidden-owner" } }).jpeg().toBuffer();
  assert.ok(camera.includes("hidden-owner"));
  await ok(201, "staff1", path, camera, { type: "image/jpeg" });
  await ok(400, "staff1", path, camera.subarray(0, camera.length - 60), { type: "image/jpeg" });
  const photos = await ok(200, "staff2", path);
  assert.equal(photos.length, 2);
  for (const photo of photos) {
    const bytes = Buffer.from(await (await fetch(photo.url)).arrayBuffer());
    assert.equal((await sharp(bytes).metadata()).format, "jpeg"); assert.ok(!bytes.includes("hidden-owner"));
  }
  await ok(403, "ana", path);
  const stored = await admin.from("item_images").select("object_path").eq("found_item_id", item.id).limit(1).single();
  for (const name of ["ana", "outsider"]) {
    const direct = await people[name].db.storage.from("campusfound-items").download(stored.data.object_path);
    assert.ok(direct.error, name + " cannot download the photo directly");
  }
  const upload = await people.ana.db.storage.from("campusfound-items").upload([A, item.id, "x.png"].join("/"), png, { contentType: "image/png" });
  assert.ok(upload.error);
});

test("verification makes the deposit matchable exactly once", async () => {
  const path = "/api/inventory/" + item.id + "/verify";
  const body = { institutionId: A, description: "Folding headphones with braided cable", privateEvidence: "Initials inside left cup", storageLocation: "Shelf B" };
  await ok(403, "ana", path, body);
  await ok(403, "outsider", path, { ...body, institutionId: B });
  const both = await Promise.all([api("staff1", path, body), api("staff2", path, body)]);
  assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409]);
  const found = await match("ana", claims.ana.report);
  assert.equal(found.state, "matched");
  assert.ok(!JSON.stringify(found).includes("Initials"));
  claims.ana.candidate = found.candidates[0].id;
  const other = await report("ben", "electronics", "Folding headphones, braided cable", "silver");
  claims.ben = { report: other.id, candidate: (await match("ben", other.id)).candidates[0].id };
  const vague = await report("ben", "electronics", "electronic device", "silver");
  assert.equal((await match("ben", vague.id)).state, "no_match");
});

test("two people claim the same item at once and evidence stays private", async () => {
  const [a, b] = await Promise.all([
    ok(201, "ana", "/api/recovery/claims", claimBody(claims.ana.report, claims.ana.candidate, "Initials inside the left cup")),
    ok(201, "ben", "/api/recovery/claims", claimBody(claims.ben.report, claims.ben.candidate, "Small dent on the right hinge"))]);
  claims.ana.id = a.id; claims.ben.id = b.id;
  const detail = "/api/recovery/claims/" + a.id;
  await ok(403, "ana", detail + q);
  await ok(403, "ben", detail + q);
  await ok(403, "outsider", detail + q);
  await ok(403, "outsider", detail + "?institutionId=" + B);
  assert.deepEqual((await ok(200, "staff1", detail + q)).flags, ["competing_claim"]);
  assert.deepEqual((await ok(200, "ben", "/api/recovery/claims" + q)).map(({ id }) => id), [b.id]);
  const queue = await ok(200, "staff1", "/api/recovery/claims/queue" + q);
  assert.deepEqual(queue.map(({ id, competing, item: { id: found } }) => [id, competing, found]).sort(), [[a.id, 1, item.id], [b.id, 1, item.id]].sort());
  assert.ok(!/Initials|dent on|receipt/i.test(JSON.stringify(queue)), "the list holds no proof");
  for (const name of ["ana", "outsider"]) await ok(403, name, "/api/recovery/claims/queue" + q);
  assert.equal((await ok(200, "staff2", "/api/inventory/" + item.id + q)).reference, item.reference);
  for (const name of ["ana", "outsider"]) await ok(403, name, "/api/inventory/" + item.id + q);
  await ok(404, "outsider", "/api/inventory/" + item.id + "?institutionId=" + B);
});

test("direct database access through the public API is refused", async () => {
  for (const table of ["claim_evidence", "found_evidence", "handover_authorizations", "match_candidates"]) {
    for (const name of ["ana", "staff1", "outsider"]) assert.ok((await people[name].db.from(table).select("*")).error, name + " " + table);
  }
  for (const table of ["found_items", "case_events", "verification_events", "item_images"]) {
    for (const name of ["ana", "outsider"]) assert.deepEqual((await people[name].db.from(table).select("*").eq("institution_id", A)).data, [], name + " " + table);
  }
  for (const [table, change] of [["claims", { status: "approved" }], ["found_items", { status: "available" }], ["memberships", { role: "staff" }]]) {
    for (const name of ["ana", "staff1"]) assert.ok((await people[name].db.from(table).update(change).eq("institution_id", A)).error, name + " " + table);
  }
  for (const name of ["ana", "staff1"]) {
    for (const fn of ["cf_ai_match_context", "cf_store_ai_matches"]) {
      const extra = fn === "cf_store_ai_matches" ? { p_method: "semantic", p_version: "x", p_candidates: [] } : {};
      const res = await people[name].db.rpc(fn, { p_institution_id: A, p_report_id: claims.ana.report, p_student_id: people.ana.id, ...extra });
      assert.equal(res.error?.code, "42501", name + " " + fn);
    }
  }
  assert.ok((await createClient(url, anon).rpc("cf_recovery_analytics", { p_institution_id: A })).error);
});

test("high-risk approval needs a second reviewer and only one concurrent approval wins", async () => {
  const all = { checks: [...checks, "conflict_resolved"] };
  await ok(403, "ana", ...act(claims.ana.id, "approve", all));
  await ok(400, "staff1", ...act(claims.ana.id, "approve", { ...all, risk: "low" }));
  await ok(409, "staff1", ...act(claims.ana.id, "approve", all));
  for (const id of [claims.ana.id, claims.ben.id]) await ok(200, "staff1", ...act(id, "verify", all));
  await ok(409, "staff1", ...act(claims.ana.id, "approve", all));
  await ok(200, "staff2", ...act(claims.ben.id, "verify", all));
  const both = await Promise.all([api("staff2", ...act(claims.ana.id, "approve", all)), api("staff1", ...act(claims.ben.id, "approve", all))]);
  assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409]);
  winner = both[0].status === 200 ? "ana" : "ben";
  assert.equal((await ok(200, winner, "/api/recovery/claims" + q))[0].status, "approved");
  await ok(409, winner, ...act(claims[winner].id, "withdraw"));
});

test("pickup codes expire, bind to the campus and work once under concurrent use", async () => {
  const redeem = (name, value, site = A) => api(name, "/api/recovery/pickup/redeem", { institutionId: site, token: value, identityChecked: true });
  const loser = winner === "ana" ? "ben" : "ana";
  await ok(403, loser, ...act(claims[winner].id, "issue_pickup"));
  const stale = (await ok(201, winner, ...act(claims[winner].id, "issue_pickup"))).token;
  const past = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
  assert.ifError((await admin.from("handover_authorizations").update({ created_at: past(20), expires_at: past(10) }).eq("claim_id", claims[winner].id)).error);
  assert.equal((await redeem("staff1", stale)).status, 409);
  token = (await ok(201, winner, ...act(claims[winner].id, "issue_pickup"))).token;
  const look = (name, value, site = A) => api(name, "/api/recovery/pickup/preview", { institutionId: site, token: value });
  assert.equal((await look("staff1", stale)).status, 409);
  const shown = (await look("staff1", token)).data;
  assert.deepEqual([shown.claimant_email, shown.item_reference, shown.storage_location], [people[winner].email, item.reference, "Shelf B"]);
  assert.deepEqual([(await look(winner, token)).status, (await look("outsider", token)).status, (await look("outsider", token, B)).status], [403, 403, 409]);
  assert.equal((await redeem("outsider", token)).status, 403);
  assert.equal((await redeem("outsider", token, B)).status, 409);
  assert.equal((await redeem(winner, token)).status, 403);
  const both = await Promise.all([redeem("staff1", token), redeem("staff2", token)]);
  assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409]);
  assert.equal(both.find(({ status }) => status === 409).data, null);
  assert.equal((await redeem("staff1", token)).status, 409);
  const metrics = await ok(200, "staff1", "/api/recovery/analytics" + q);
  assert.equal(metrics.recoveries, 1);
  await ok(403, "ana", "/api/recovery/analytics" + q);
  const history = (await ok(200, "staff1", "/api/recovery/claims/" + claims[winner].id + q)).custody.map(({ kind }) => kind);
  assert.equal(history.filter((kind) => kind === "returned").length, 1);
  assert.ok(history.indexOf("deposit_received") < history.indexOf("deposit_verified"));
});

test("mistakes on both sides can be undone over HTTP", async () => {
  const found = await ok(201, "staff1", "/api/inventory", { institutionId: A, category: "bottles", description: "Enamel flask with fern print", color: "green", occurredAt: new Date().toISOString(), privateEvidence: "Chip under the lid" });
  const lost = await report("ana", "bottles", "Enamel flask, fern print", "green");
  const saved = () => ok(200, "ana", "/api/reports/" + lost.id + "/matches" + q);
  const claim = async () => (await ok(201, "ana", "/api/recovery/claims", { institutionId: A, reportId: lost.id, candidateId: (await saved())[0].id, privateEvidence: { details: "Chip under the lid" } })).id;
  assert.equal((await match("ana", lost.id)).state, "matched");
  const first = await claim();
  await ok(200, "ana", ...act(first, "withdraw"));
  const second = await claim();
  await ok(200, "staff1", ...act(second, "reject", { reason: "insufficient_evidence" }));
  assert.deepEqual(await saved(), [], "a refused item is no longer suggested");
  await ok(403, "ana", ...act(second, "reopen"));
  await ok(403, "outsider", ...act(second, "reopen"));
  await ok(200, "staff2", ...act(second, "reopen"));
  await ok(409, "staff2", ...act(second, "reopen"));
  await ok(200, "staff1", ...act(second, "approve", { checks: ["details_match"] }));
  assert.deepEqual(await saved(), [], "a reserved item is no longer suggested");
  await ok(200, "staff2", ...act(second, "revoke"));
  assert.equal((await ok(200, "staff1", "/api/inventory/" + found.id + q)).status, "available");
  assert.equal((await saved()).length, 1);
  await ok(200, "ana", "/api/reports/" + lost.id + "/close", { institutionId: A });
  await ok(409, "staff1", ...act(second, "reopen"));
});

test("a dismissal lasts through new searches and sign-ins, for one report only", async () => {
  await ok(201, "staff1", "/api/inventory", { institutionId: A, category: "clothing", description: "Quilted jacket with walrus toggle", color: "olive", occurredAt: new Date().toISOString(), privateEvidence: "Ticket stub in pocket" });
  const make = (name) => report(name, "clothing", "Quilted jacket, walrus toggle", "olive");
  const mine = await make("ana"), again = await make("ana"), theirs = await make("ben");
  const rule = (name, body, id = mine.id, site = A) => api(name, "/api/reports/" + id + "/dismissals", { institutionId: site, ...body });
  const first = (await match("ana", mine.id)).candidates[0].id, dismiss = { action: "dismiss", candidateIds: [first] };
  assert.deepEqual([(await rule("ben", dismiss)).status, (await rule("staff1", dismiss)).status, (await rule("visitor", dismiss)).status, (await rule("visitor", dismiss, mine.id, B)).status], [403, 403, 403, 403]);
  assert.equal((await rule("ana", dismiss)).status, 200);
  await signInAgain("ana");
  for (let i = 0; i < 3; i++) assert.equal((await match("ana", mine.id)).state, "no_match");
  assert.deepEqual(await ok(200, "ana", "/api/reports/" + mine.id + "/match-notes" + q), { dismissed: 1, claimed: [] });
  assert.equal((await rule("ana", dismiss)).status, 409, "that suggestion was replaced");
  assert.equal((await match("ana", again.id)).state, "matched"); assert.equal((await match("ben", theirs.id)).state, "matched");
  assert.equal((await ok(200, "staff1", "/api/inventory" + q)).find((i) => i.description.startsWith("Quilted jacket")).status, "available");
  assert.equal((await rule("ana", { action: "restore" })).status, 200);
  assert.equal((await match("ana", mine.id)).state, "matched");
  assert.ok((await people.ana.db.schema("cf_recovery").from("dismissed_matches").select("*")).error);
});

test("closing the safety tips lasts through new sign-ins, for that student only", async () => {
  const seen = (name) => ok(200, name, "/api/tips" + q);
  assert.deepEqual([await seen("ana"), await seen("ben")], [{ seen: false }, { seen: false }]);
  await ok(200, "ana", "/api/tips", { institutionId: A }); await signInAgain("ana");
  assert.deepEqual([await seen("ana"), await seen("ben")], [{ seen: true }, { seen: false }]);
  await ok(403, "staff1", "/api/tips" + q); await ok(403, "outsider", "/api/tips" + q);
});

test("staff find a rejected claim again, and the case keeps every step", async () => {
  const found = await ok(201, "staff1", "/api/inventory", { institutionId: A, category: "bags", description: "Umbrella with otter handle", color: "teal", occurredAt: new Date().toISOString(), privateEvidence: "Tag inside the sleeve" });
  const lost = await report("ana", "bags", "Umbrella, otter handle", "teal"), candidate = (await match("ana", lost.id)).candidates[0].id;
  const { id } = await ok(201, "ana", "/api/recovery/claims", claimBody(lost.id, candidate, "Tag inside the sleeve")), needed = { checks: ["details_match", "context_match"] };
  await ok(200, "staff2", ...act(id, "reject", { reason: "evidence_mismatch" }));
  const past = "/api/recovery/claims/history" + q, story = "/api/recovery/claims/" + id + "/timeline" + q;
  for (const path of [past, story]) { await ok(403, "ana", path); await ok(403, "outsider", path); }
  assert.deepEqual((await ok(200, "outsider", past.replace(A, B))).claims, []);
  const hit = (await ok(200, "staff1", past + "&status=rejected&search=" + found.reference)).claims;
  assert.deepEqual(hit.map((c) => [c.id, c.status, c.reason]), [[id, "rejected", "evidence_mismatch"]]);
  assert.ok(!/Tag inside/.test(JSON.stringify(hit)));
  const both = await Promise.all([api("staff1", ...act(id, "reopen")), api("staff2", ...act(id, "reopen"))]);
  assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409], "two people can't reopen it twice");
  // staff1 wrote down the hidden detail, so staff1's check is only the first of two. No earlier check counts.
  await ok(409, "staff1", ...act(id, "approve", needed)); await ok(200, "staff1", ...act(id, "verify", needed));
  await ok(409, "staff1", ...act(id, "approve", needed)); await ok(200, "staff2", ...act(id, "approve", needed));
  const steps = (await ok(200, "staff1", story)).filter((e) => /^(claim_|checks_)/.test(e.kind)).map((e) => [e.kind, e.by_student ? "student" : e.actor_email, e.reason, e.stage]);
  const reopener = both[0].status === 200 ? people.staff1.email : people.staff2.email;
  assert.deepEqual(steps, [["claim_submitted", "student", null, null], ["claim_rejected", people.staff2.email, "evidence_mismatch", null], ["claim_reopened", reopener, null, null],
    ["checks_verified", people.staff1.email, null, 1], ["claim_approved", people.staff2.email, null, 2]]);
  await ok(200, "staff1", "/api/recovery/analytics/period" + q); await ok(403, "ana", "/api/recovery/analytics/period" + q); await ok(403, "outsider", "/api/recovery/analytics/period" + q);
});

test("the same form or photo sent again is saved once", async () => {
  const intake = { institutionId: A, category: "keys", receivedLocationId: desk, custodyConfirmed: true }, route = "/api/inventory/quick-intake", key = randomUUID();
  const sent = await Promise.all(Array.from({ length: 12 }, () => ok(201, "staff1", route, intake, { key })));
  assert.equal(new Set(sent.map(({ id }) => id)).size, 1, "twelve at once make one item");
  assert.equal((await ok(200, "staff1", "/api/inventory" + q + "&status=unverified")).filter((i) => i.category === "keys").length, 1);
  assert.equal((await api("staff1", route, { ...intake, color: "red" }, { key })).error.code, "ALREADY_SAVED");
  // The app always confirms custody, and anyone who goes around it can't reuse the key to get the item without confirming.
  assert.equal((await api("staff1", route, { ...intake, custodyConfirmed: false }, { key })).status, 400);
  const straight = (p_custody_confirmed, p_request_key = key) => people.staff1.db.rpc("cf_quick_intake", { p_institution_id: A, p_category: "keys", p_received_location_id: desk, p_custody_confirmed,
    p_color: null, p_description: null, p_found_location_id: null, p_found_at: null, p_storage_location: null, p_request_key });
  assert.equal((await straight(true)).data, sent[0].id);
  for (const custody of [false, null]) { const res = await straight(custody); assert.equal(res.data, null); assert.equal(res.error.code, "CF422"); }
  assert.equal((await straight(false, randomUUID())).error.code, "22023");
  assert.notEqual((await ok(201, "staff2", route, intake, { key })).id, sent[0].id);
  assert.equal((await api("staff1", route, intake, { key: "x" })).status, 400);
  const path = "/api/inventory/" + sent[0].id + "/images" + q, type = { type: "image/png" };
  const photo = await sharp(png).resize(80, 60, { fit: "fill" }).png().toBuffer();
  const photos = await Promise.all(Array.from({ length: 5 }, () => ok(201, "staff1", path, photo, type)));
  assert.equal(new Set(photos.map(({ id }) => id)).size, 1);
  assert.equal((await ok(200, "staff1", path)).length, 1);
  await ok(403, "outsider", path, photo, type);
  const direct = await people.staff1.db.schema("cf_recovery").from("saved_requests").select("*");
  assert.ok(direct.error, "what was sent before is not readable");
});

test("evidence and pickup codes never reach the server log", () => {
  for (const secret of [token, "Initials inside", "Small dent", "Shop receipt"]) assert.ok(!log.includes(secret), "leaked");
});
