// Sign-in, reporting, drop-off and matching.
import { createHmac } from "node:crypto";
import { CampusFoundMatchingEngine, CohereEmbedV4Provider } from "../src/features/matching";
import { runAiMatch } from "../src/lib/matching/run";
import { brands, fishing, inventory, lost, typeOnly } from "./fixtures.mjs";
import * as L from "./lib.mjs";
const { api, ok, team, view, base, randomUUID, admin } = L;

const STAFF_PAGES = ["/staff", "/staff/analytics", "/staff/dropoff", "/staff/items", "/staff/items/new", "/staff/matches", "/staff/claims", "/staff/handover", "/staff/history", "/staff/settings"];
const STUDENT_PAGES = ["/student", "/student/reports", "/student/report/lost", "/student/report/found", "/student/activity", "/student/profile"];
const NO_ACCESS = "You don’t have access to this area";
const x = randomUUID();
/** Every address of the API, with a well-formed request for it. */
export const staffCalls = (site, ids = {}) => {
  const i = { institutionId: site.id }, item = ids.item ?? x, claim = ids.claim ?? x;
  return [["/api/inventory" + site.q], [`/api/inventory/${item}/images` + site.q], [`/api/recovery/claims/${claim}` + site.q], ["/api/recovery/analytics" + site.q],
    ["/api/inventory", { ...i, category: "bags", description: "Test bag", occurredAt: L.ago(1), privateEvidence: "hidden thing" }],
    ["/api/inventory/quick-intake", { ...i, category: "bags", receivedLocationId: site.desk, custodyConfirmed: true }],
    [`/api/inventory/${item}/verify`, { ...i, description: "Changed text", privateEvidence: "hidden thing", storageLocation: "Shelf 1" }],
    ...["verify", "approve"].map((action) => [`/api/recovery/claims/${claim}/actions`, { ...i, action, checks: L.ALL }]),
    [`/api/recovery/claims/${claim}/actions`, { ...i, action: "reject", reason: "invalid_claim" }], [`/api/recovery/claims/${claim}/actions`, { ...i, action: "revoke" }],
    ["/api/recovery/pickup/redeem", { ...i, token: "a".repeat(64), identityChecked: true }],
    // Added in 4a93273.
    ["/api/recovery/pickup/preview", { ...i, token: "a".repeat(64) }], [`/api/recovery/claims/${claim}/actions`, { ...i, action: "reopen" }], [`/api/recovery/claims/queue${site.q}`], [`/api/inventory/${item}${site.q}`]];
};
export const studentCalls = (site, ids = {}) => {
  const i = { institutionId: site.id }, r = ids.report ?? x, claim = ids.claim ?? x;
  return [["/api/reports" + site.q], [`/api/reports/${r}` + site.q], ["/api/reports", { ...i, category: "bags", description: "Test bag", occurredAt: L.ago(1) }], [`/api/reports/${r}/matches`, i], [`/api/reports/${r}/close`, i],
    ["/api/recovery/claims", { ...i, reportId: r, candidateId: ids.candidate ?? x, privateEvidence: { details: "eight letters", context: "ten letters here", provenance: "fifteen letters here" } }],
    [`/api/recovery/claims/${claim}/actions`, { ...i, action: "withdraw" }], [`/api/recovery/claims/${claim}/actions`, { ...i, action: "issue_pickup" }]];
};
export async function allRefused(t, who, calls, status, label) {
  const got = await Promise.all(calls.map(([path, body]) => api(who, path, body)));
  got.forEach((r, n) => t.expect(r.status === status && r.data === null, `${label}: ${calls[n][1] ? "POST" : "GET"} ${calls[n][0].split("?")[0].replace(/[0-9a-f-]{36}/g, ":id")} answered ${r.status}`));
  t.note(`${label}: ${got.filter((r) => r.status === status).length} of ${calls.length} calls answered ${status}`);
}
async function fillReport(page, { what, type, color, place, hours = 5 }) {
  await page.getByLabel("What is it?").fill(what);
  await page.getByLabel("Type").selectOption(type);
  if (color) await page.getByLabel("Color").fill(color);
  if (place) await page.getByLabel("Where did you last have it?").selectOption({ label: place });
  await page.getByLabel("When did you last have it?").fill(await L.localTime(page, hours));
}
async function fillDropOff(page, { type = "electronics", hold = true } = {}) {
  await page.getByLabel("Type").selectOption(type);
  await page.locator("label.field", { hasText: /^Desk/ }).locator("select").selectOption({ label: "Main desk" });
  if (hold) await page.getByLabel("I am holding this item.").check();
}

/* One shared desk for the matching scenarios. */
let shared;
const desk = () => shared ??= (async () => {
  const t = await team("Matching"), items = {};
  for (const [key, category, description, color, days] of inventory) items[key] = await L.register(t.s1, category, description, { color, days, place: key.length % 2 ? t.site.room : t.site.desk });
  return { ...t, items };
})();
async function suggest(category, text, color, days, place = null) {
  const d = await desk(), who = await L.person(d.site, "student"), r = await L.report(who, category, text, { color, days, place }), found = await L.search(who, r.id);
  return { who, r, found, names: found.candidates.map((c) => c.description), keys: found.candidates.map((c) => inventory.find((i) => i[2] === c.description)?.[0]) };
}
const wording = (id) => async (t) => {
  const [category, text, color, days, want, first] = lost[id], { found, keys } = await suggest(category, text, color, days);
  t.note(`Suggested: ${keys.length ? found.candidates.map((c, n) => `${keys[n]} ${c.score}`).join(", ") : "nothing"}. Method: ${found.method}`);
  if (want === null) t.expect(!keys.length, "an item was suggested");
  else t.expect(first ? keys[0] === want : keys.includes(want), `expected "${want}"${first ? " first" : ""}, got ${keys.join(", ") || "no suggestion"}`);
};
/* A stand-in AI provider: identical text always scores 1, photo similarity follows the scene. */
const features = (description, imageRef) => ({ category: "wallets", description, color: null, locationId: null, occurredAt: L.ago(1), imageRef });
const fake = { name: "stand-in", model: "stand-in", dimension: 2, supportsImages: true, version: "stand-in-v1",
  embedTexts: async (texts) => texts.map(() => [1, 0]), embedImages: async (images) => images.map((i) => i.base64 === "Ym90dGxl" ? [0, 1] : [1, 0]) };

export const cases = {
  A01: async (t) => { const { ana } = await team(), p = await view(null, { phone: true }); await L.typeSignIn(p, ana.email, ana.password); await p.waitForURL("**/student"); await p.getByRole("heading", { name: "Lost or found something on campus?" }).waitFor(); await t.shot(p); },
  A02: async (t) => { const { s1 } = await team(), p = await view(null); await L.typeSignIn(p, s1.email, s1.password); await p.waitForURL("**/staff"); await p.getByRole("heading", { name: "Campus desk" }).waitFor(); await t.shot(p); },
  A03: async (t) => {
    const { ana } = await team(), said = [];
    for (const email of [ana.email, `nobody-${randomUUID()}@example.test`]) { const p = await view(null); await L.typeSignIn(p, email, "wrong-password-1"); const m = p.locator("main [role=alert]"); await m.waitFor(); said.push([await m.innerText(), new URL(p.url()).search].join(" | ")); await t.shot(p); await p.done(); }
    t.note("Message: " + said[0]); t.expect(said[0] === said[1], `messages differ: ${said.join(" / ")}`); t.expect(!/exist|unknown|no account|password is/i.test(said[0]), "message reveals the account");
  },
  A04: async (t) => { const s = await L.campus(); await allRefused(t, null, [["/api/me"], ["/api/locations" + s.q], ["/api/dropoff-locations" + s.q], ["/api/recovery/claims" + s.q], ...staffCalls(s), ...studentCalls(s)], 401, "Signed out"); },
  A05: async (t) => { const p = await view(null); for (const path of ["/student", `/student/reports/${x}`, "/staff", "/staff/claims"]) { await p.go(path); await p.waitForURL("**/auth/sign-in*").catch(() => {}); t.expect(p.url().includes("/auth/sign-in"), `${path} stayed at ${p.url()}`); } t.note("4 pages lead to sign-in"); },
  A06: async (t) => { const { ana } = await team(), p = await view(ana); for (const path of STAFF_PAGES) { await p.go(path); const text = await p.locator("body").innerText(); t.expect(text.includes(NO_ACCESS) && !text.includes("Campus desk"), `${path} showed something else`); } t.note(`${STAFF_PAGES.length} staff pages refused`); await t.shot(p); },
  A07: async (t) => { const { s1 } = await team(), p = await view(s1); for (const path of STUDENT_PAGES) { await p.go(path); t.expect((await p.locator("body").innerText()).includes(NO_ACCESS), `${path} opened`); } t.note(`${STUDENT_PAGES.length} student pages refused`); },
  A08: async (t) => { const { ana, site } = await team(); await allRefused(t, ana, staffCalls(site), 403, "Student"); },
  A09: async (t) => { const { s1, site } = await team(); await allRefused(t, s1, studentCalls(site), 403, "Staff"); },
  A10: async (t) => {
    const { ana, s1, site } = await team(); await ok(ana, "/api/reports" + site.q); await ok(s1, "/api/inventory" + site.q);
    await admin.from("memberships").update({ active: false }).in("user_id", [ana.id, s1.id]);
    for (const [who, path] of [[ana, "/api/reports"], [s1, "/api/inventory"]]) { const r = await api(who, path + site.q); t.note(`${path}: ${r.status}`); t.expect(r.status === 403, `${path} answered ${r.status}`); }
    const p = await view(s1); await p.go("/staff"); t.expect((await p.locator("body").innerText()).includes(NO_ACCESS), "the desk still opens");
  },
  A11: async (t) => {
    const site = await L.campus(), who = await L.person(site, null), p = await view(null); await L.typeSignIn(p, who.email, who.password); await p.getByRole("heading", { name: "No campus access" }).waitFor(); await t.shot(p);
    const me = await ok(who, "/api/me"); t.expect(me.memberships.length === 0, "has a membership"); for (const path of ["/student", "/staff"]) { await p.go(path); t.expect((await p.locator("body").innerText()).includes(NO_ACCESS), path + " opened"); }
  },
  A12: async (t) => {
    const { ana } = await team(), text = L.unique("Private umbrella"); await L.report(ana, "other", text); const p = await view(ana, { phone: true });
    await p.go("/student/reports"); await p.getByText(text).first().waitFor(); await p.go("/student/profile"); await p.getByRole("button", { name: "Sign out" }).click(); await p.waitForURL("**/auth/sign-in*");
    for (const [name, step] of [["Back", () => p.goBack()], ["refresh", () => p.reload()], ["the address", () => p.go("/student/reports")]]) { await step().catch(() => {}); await L.delay(700); const body = await p.locator("body").innerText(); t.expect(!body.includes(text), `${name} showed the report`); }
    t.expect(p.url().includes("/auth/sign-in"), "ended at " + p.url()); const c = (await p.context().cookies()).filter((k) => k.name.includes("auth-token") && k.value); t.expect(!c.length, "session cookie still there"); t.note("Back, refresh and the address show no private content");
  },
  A13: async (t) => {
    const { ana, site } = await team();
    const tries = [await ana.db.from("memberships").update({ role: "staff" }).eq("user_id", ana.id).select(), await ana.db.from("memberships").insert({ institution_id: site.id, user_id: ana.id, role: "staff" }), await ana.db.from("memberships").upsert({ institution_id: site.id, user_id: ana.id, role: "institution_admin" })];
    tries.forEach((r, n) => t.expect(r.error, `attempt ${n + 1} was accepted`)); await ana.db.auth.updateUser({ data: { role: "staff", institution_id: site.id } }); await ana.db.auth.refreshSession();
    const row = (await admin.from("memberships").select("role").eq("user_id", ana.id)).data; t.expect(row.length === 1 && row[0].role === "student", "role changed"); await allRefused(t, ana, staffCalls(site), 403, "After the attempts");
  },
  A14: async (t) => {
    const { ana, s1, site } = await team(), session = (await ana.db.auth.getSession()).data.session, [h, body, sig] = session.access_token.split("."), b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url"), claims = JSON.parse(Buffer.from(body, "base64url"));
    const other = b64({ ...claims, sub: s1.id }), guess = createHmac("sha256", "secret").update(`${h}.${other}`).digest("base64url"), name = [...ana.jar.keys()][0].replace(/\.\d+$/, "");
    const forged = { "changed user": `${h}.${other}.${sig}`, "changed signature": `${h}.${body}.${(sig[0] === "A" ? "B" : "A") + sig.slice(1)}`, "guessed key": `${h}.${other}.${guess}`, "no signature": `${b64({ alg: "none", typ: "JWT" })}.${other}.` };
    for (const [label, token] of Object.entries(forged)) { const cookie = `${name}=base64-${b64({ ...session, access_token: token, refresh_token: "x" })}`; for (const path of ["/api/me", "/api/inventory" + site.q]) { const r = await api(null, path, undefined, { cookie }); t.expect(r.status === 401, `${label} on ${path.split("?")[0]} answered ${r.status}`); } }
    const control = await api(null, "/api/me", undefined, { cookie: `${name}=base64-${b64(session)}` }); t.expect(control.status === 200, "control with the real token failed: " + control.status); t.note("4 altered sessions refused, the unaltered one works");
  },
  A15: async (t) => { const { site } = await team(), boss = await L.person(site, "institution_admin"), p = await view(boss); await p.go("/staff"); await p.getByRole("heading", { name: "Campus desk" }).waitFor(); for (const path of ["/api/inventory", "/api/recovery/claims", "/api/recovery/analytics"]) { const r = await api(boss, path + site.q); t.expect(r.status === 200, `${path} ${r.status}`); } await L.deposit(boss); await p.go("/student"); t.expect((await p.locator("body").innerText()).includes(NO_ACCESS), "student area opened"); t.note("Desk, items, claims, analytics and a drop-off work"); },

  R01: async (t) => {
    const { ana } = await team(), p = await view(ana, { phone: true }), what = L.unique("Teal lunch box"); await p.go("/student/report/lost"); await fillReport(p, { what, type: "other", color: "teal", place: "Science Hall" }); await t.shot(p, "form");
    await p.getByRole("button", { name: "Create my tag" }).click(); await p.getByRole("heading", { name: "Your report is open" }).waitFor(); const text = await p.locator("main").innerText(); t.expect(text.includes(what) && text.includes("Science Hall"), "details are missing on the tag"); await t.shot(p);
    const row = (await admin.from("lost_reports").select("*").eq("owner_id", ana.id)).data[0]; const off = Math.abs(Date.now() - 5 * 3_600_000 - Date.parse(row.occurred_at)); t.expect(row.color === "teal" && row.category === "other" && off < 120_000, `saved wrongly: ${row.color} ${row.category}, time off by ${Math.round(off / 60000)} min`); t.note("Saved with the right type, color, place and time");
  },
  R02: async (t) => {
    const { ana } = await team(), p = await view(ana, { phone: true }); await p.go("/student/report/lost"); await fillReport(p, { what: "Future thing", type: "other", hours: -48 }); await p.getByRole("button", { name: "Create my tag" }).click(); await p.getByText("can’t be in the future").waitFor(); await t.shot(p);
    const r = await api(ana, "/api/reports", { institutionId: ana.site.id, category: "other", description: "Future thing", occurredAt: L.ago(-2) }); t.note("Direct call: " + r.status); t.expect(r.status === 400, "direct call answered " + r.status); t.expect(await L.countOf("lost_reports", "owner_id", ana.id) === 0, "something was saved");
  },
  R03: async (t) => { const { ana } = await team(), send = (d) => api(ana, "/api/reports", { institutionId: ana.site.id, category: "other", description: "Old thing", occurredAt: L.ago(d) }); const [a, b] = [await send(61), await send(59)]; t.note(`61 days: ${a.status}, 59 days: ${b.status}`); t.expect(a.status === 400 && b.status === 201, "wrong answers"); },
  R04: async (t) => {
    const { ana } = await team(), other = await L.campus(), good = { institutionId: ana.site.id, category: "other", description: "Some thing", occurredAt: L.ago(1) };
    const bad = { "2 letters": { ...good, description: "ab" }, "501 letters": { ...good, description: "a".repeat(501) }, "unknown type": { ...good, category: "vehicles" }, "no time": { ...good, occurredAt: undefined }, "extra field": { ...good, status: "resolved" }, "place of another campus": { ...good, locationId: other.desk } };
    for (const [label, body] of Object.entries(bad)) { const r = await api(ana, "/api/reports", body); t.expect(r.status === 400, `${label} answered ${r.status}`); } t.expect(await L.countOf("lost_reports", "owner_id", ana.id) === 0, "something was saved"); t.note("6 bad inputs refused, nothing saved");
  },
  R05: async (t) => { const { ana } = await team(), all = await Promise.all(Array.from({ length: 12 }, (_, n) => api(ana, "/api/reports", { institutionId: ana.site.id, category: "other", description: `Thing number ${n}`, occurredAt: L.ago(1) }))); const n = (s) => all.filter((r) => r.status === s).length, saved = await L.countOf("lost_reports", "owner_id", ana.id); t.note(`Saved ${saved}, accepted ${n(201)}, refused as over the limit ${n(429)}`); t.expect(saved === 10 && n(201) === 10 && n(429) === 2, "limit not exact"); },
  R06: async (t) => {
    const { ana, ben } = await team(), mine = L.unique("Ana folder"), theirs = L.unique("Ben folder"); await L.report(ana, "stationery", mine); const b = await L.report(ben, "stationery", theirs), p = await view(null, { phone: true }); await L.typeSignIn(p, ana.email, ana.password); await p.waitForURL("**/student");
    await p.go("/student/reports"); await p.getByText(mine).first().waitFor(); t.expect(!(await p.locator("body").innerText()).includes(theirs), "other report listed"); await p.go(`/student/reports/${b.id}`); await p.getByText("We couldn’t find this report").waitFor(); await t.shot(p); const r = await api(ana, `/api/reports/${b.id}` + ana.site.q); t.expect(r.status === 404 && !r.text.includes(theirs), "direct read " + r.status); t.note("Own report kept, the other one is not found");
  },
  R07: async (t) => {
    const { s1 } = await team(), p = await view(s1); await p.go("/staff/dropoff"); await p.getByLabel("Color").fill("silver"); await fillDropOff(p); await t.shot(p, "form"); await p.getByRole("button", { name: "Receive item" }).click(); const ref = await p.locator(".reference").innerText(); t.note("Reference " + ref); t.expect(/^CF-[0-9A-F]{10}$/.test(ref), "bad reference"); await p.getByRole("region", { name: "Needs checking" }).getByText(ref).waitFor(); await t.shot(p);
  },
  R08: async (t) => { const { s1 } = await team(), p = await view(s1); await p.go("/staff/dropoff"); await fillDropOff(p, { hold: false }); await p.getByRole("button", { name: "Receive item" }).click(); await L.delay(600); t.expect(!(await p.locator(".reference").count()), "was accepted"); for (const v of [false, undefined]) { const r = await api(s1, "/api/inventory/quick-intake", { institutionId: s1.site.id, category: "bags", receivedLocationId: s1.site.desk, custodyConfirmed: v }); t.expect(r.status === 400, "direct call " + r.status); } t.expect(await L.countOf("found_items", "institution_id", s1.site.id) === 0, "an item was created"); t.note("Form not sent, direct calls refused, no item"); },
  R09: async (t) => { const { s1 } = await team(), other = await L.campus(); for (const [label, place] of [["classroom", s1.site.room], ["desk of another campus", other.desk]]) { const r = await api(s1, "/api/inventory/quick-intake", { institutionId: s1.site.id, category: "bags", receivedLocationId: place, custodyConfirmed: true }); t.note(`${label}: ${r.status}`); t.expect(r.status === 400, `${label} answered ${r.status}`); } t.expect(await L.countOf("found_items", "institution_id", s1.site.id) === 0, "an item was created"); },
  R10: async (t) => {
    const { s1 } = await team(), item = await L.deposit(s1), p = await view(s1), hidden = L.secret(`green thread inside ${randomUUID()}`); await p.go(`/staff/dropoff/${item.id}`); await p.getByLabel("What is it?").fill("Travel adapter with two ports"); await p.getByRole("textbox", { name: "Hidden detail" }).fill(hidden); await p.getByLabel("Where it’s kept").fill("Shelf B4"); await t.shot(p, "form"); await p.getByRole("button", { name: "Confirm item" }).click(); await p.getByText("Every drop-off has been checked.").waitFor();
    const now = await L.itemNow(item.id); t.expect(now.status === "available" && now.storage_location === "Shelf B4", "status " + now.status); await p.go("/staff/items"); await p.getByText("Travel adapter with two ports").waitFor(); await t.shot(p); t.note("Item is at the desk and left the list");
  },
  R11: async (t) => { const { s1, s2 } = await team(), item = await L.deposit(s1), send = (who, d) => api(who, `/api/inventory/${item.id}/verify`, { institutionId: who.site.id, description: "Portable speaker", privateEvidence: L.secret(`detail ${d} ${randomUUID()}`), storageLocation: "Shelf " + d }); const got = (await Promise.all([send(s1, "1"), send(s2, "2")])).map((r) => r.status).sort(); t.note("Answers: " + got.join(" and ")); t.expect(got.join() === "200,409", "not one winner"); t.expect(await L.countOf("found_evidence", "item_id", item.id) === 1, "not one hidden detail"); },
  R12: async (t) => {
    const { s1 } = await team(), p = await view(s1); await p.go("/staff/dropoff"); const plain = await p.screenshot({ type: "jpeg" });
    const tiff = Buffer.alloc(62); tiff.write("II*\0", 0, "latin1"); tiff.writeUInt32LE(8, 4); tiff.writeUInt16LE(1, 8); tiff.writeUInt16LE(0x8825, 10); tiff.writeUInt16LE(4, 12); tiff.writeUInt32LE(1, 14); tiff.writeUInt32LE(26, 18); tiff.writeUInt16LE(1, 26); tiff.writeUInt16LE(1, 28); tiff.writeUInt16LE(2, 30); tiff.writeUInt32LE(2, 32); tiff.write("N\0", 36, "latin1"); tiff.write("GPSMARK-51.0447", 45, "latin1");
    const exif = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]), head = Buffer.from([0xff, 0xe1, 0, 0]); head.writeUInt16BE(exif.length + 2, 2); const photo = Buffer.concat([plain.subarray(0, 2), head, exif, plain.subarray(2)]); t.expect(photo.includes("GPSMARK"), "test photo has no GPS data");
    await p.getByLabel("Choose a photo").setInputFiles({ name: "phone.jpg", mimeType: "image/jpeg", buffer: photo }); await fillDropOff(p); await p.getByRole("button", { name: "Receive item" }).click(); await p.locator(".reference").waitFor(); t.expect(!(await p.getByText("the photo isn’t").count()), "photo was not saved"); await p.getByRole("link", { name: "Check it now" }).click(); const img = p.getByAltText("Photo 1 of the item"); await img.waitFor(); await L.waitFor(() => img.evaluate((i) => i.naturalWidth > 0)); await t.shot(p);
    const stored = (await admin.from("item_images").select("object_path").eq("institution_id", s1.site.id).single()).data.object_path, file = Buffer.from(await (await admin.storage.from("campusfound-items").download(stored)).data.arrayBuffer()); t.note(`Stored ${file.length} bytes. GPS data present: ${file.includes("GPSMARK") || file.includes("Exif")}`); t.expect(file.length > 1000 && !file.includes("GPSMARK") && !file.includes("Exif"), "stored file still has hidden data");
  },
  R13: async (t) => {
    const { s1 } = await team(), item = await L.deposit(s1), p = await view(null), jpg = await p.screenshot({ type: "jpeg" }), send = (b) => api(s1, `/api/inventory/${item.id}/images` + s1.site.q, b, { headers: { "content-type": "image/jpeg" } });
    // Since PR 14 the same photo sent again counts as one, so the limit needs four different photos.
    const photos = [jpg]; for (const color of ["red", "green", "blue"]) { await p.evaluate((c) => { document.documentElement.style.background = c; }, color); photos.push(await p.screenshot({ type: "jpeg" })); }
    for (const [label, b] of [["web page", Buffer.from("<html><script>alert(1)</script></html>")], ["empty", Buffer.alloc(0)], ["5 MB", Buffer.concat([jpg, Buffer.alloc(5 * 1024 * 1024)])]]) { const r = await send(b); t.expect(r.status === 400, `${label} answered ${r.status}`); } const good = []; for (const file of photos) good.push((await send(file)).status); t.note("Four different photos in a row: " + good.join(", ")); t.expect(good.join() === "201,201,201,409", "limit wrong"); t.expect(await L.countOf("item_images", "found_item_id", item.id) === 3, "not three photos");
  },
  R14: async (t) => { const { s1 } = await team(), p = await view(s1); await p.go("/staff/dropoff"); await p.route("**/quick-intake", async (r) => { await L.delay(1200); await r.continue(); }); await fillDropOff(p); await p.getByRole("button", { name: "Receive item" }).click({ clickCount: 3, delay: 20, noWaitAfter: true }); await p.locator(".reference").waitFor(); await L.delay(1500); const n = await L.countOf("found_items", "institution_id", s1.site.id); t.note(`Items created: ${n}`); t.expect(n === 1, `${n} items were created`); },
  R15: async (t) => { const { ana } = await team(), p = await view(ana, { phone: true }), what = `<b>Bold</b> <script>window.hacked=1</script> <img src=x onerror="window.hacked=1"> 🎒 میرا بیگ it's mine`; await p.go("/student/report/lost"); await fillReport(p, { what, type: "bags" }); await p.getByRole("button", { name: "Create my tag" }).click(); await p.getByRole("heading", { name: "Your report is open" }).waitFor(); t.expect((await p.locator(".tag-name").first().innerText()).replace(/\s+/g, " ") === what, "shown differently"); t.expect(await p.evaluate(() => window.hacked === undefined), "the script ran"); t.expect(p.dialogs.length === 0, "a dialog opened"); await t.shot(p); t.note("Shown exactly as typed"); },

  ...Object.fromEntries(Object.keys(lost).map((id) => [id, wording(id)])),
  M10: async (t) => { for (const [category, text] of Object.entries(typeOnly)) { const { names } = await suggest(category, text, null, 1); t.expect(!names.length, `"${text}" revealed ${names.join("; ")}`); } t.note("8 type-only reports"); },
  M11: async (t) => { const d = await desk(); for (const [category, text, key] of fishing) { const item = d.items[key], { names } = await suggest(category, text, item.color, inventory.find((i) => i[0] === key)[4], item.location_id); t.expect(!names.length, `"${text}" revealed ${names.join("; ")}`); } t.note("3 reports with exact color, place and time"); },
  M12: async (t) => { const { names } = await suggest(brands[0], brands[1], "silver", 2); t.note(`Listed: ${names.join("; ") || "nothing"}`); t.expect(!names.length, `a list of brand names revealed ${names.length} items: ${names.join("; ")}`); },
  M13: async (t) => { const { s1, ana } = await team(), text = L.unique("Wool mitten"); await L.register(s1, "clothing", text, { days: 7 }); const wrong = await L.search(ana, (await L.report(ana, "clothing", text, { days: 2 })).id), right = await L.search(ana, (await L.report(ana, "clothing", text, { days: 7 })).id); t.note(`Wrong day: ${wrong.candidates.length}, right day: ${right.candidates.length}`); t.expect(!wrong.candidates.length && right.candidates.length === 1, "time window wrong"); },
  M14: async (t) => {
    const a = await team(), b = await team("Other"), text = L.unique("Chess clock"), make = (s) => L.register(s, "electronics", text); const [free, reserved, returned] = [await make(a.s1), await make(a.s1), await make(a.s1)]; await make(b.s1); await L.deposit(a.s1, { description: text }); await admin.from("found_items").update({ status: "reserved" }).eq("id", reserved.id); await admin.from("found_items").update({ status: "returned" }).eq("id", returned.id);
    const r = await L.report(a.ana, "electronics", text); await L.search(a.ana, r.id); const rows = (await admin.from("match_candidates").select("found_item_id").eq("report_id", r.id)).data; t.note(`Suggestions: ${rows.length} of 5 items with the same words`); t.expect(rows.length === 1 && rows[0].found_item_id === free.id, "wrong items suggested");
  },
  M15: async (t) => { const { s1, ana } = await team(), text = L.unique("Spiral notebook"); for (let n = 0; n < 5; n++) await L.register(s1, "stationery", text); const r = await L.report(ana, "stationery", text), one = await L.search(ana, r.id), two = await L.search(ana, r.id), stored = (await admin.from("match_candidates").select("found_item_id").eq("report_id", r.id)).data; t.note(`Ranks ${one.candidates.map((c) => c.rank).join(", ")}`); t.expect(one.candidates.map((c) => c.rank).join() === "1,2,3" && two.candidates.length === 3 && stored.length === 3, "not exactly three"); t.expect(JSON.stringify(one.candidates.map((c) => [c.score, c.description])) === JSON.stringify(two.candidates.map((c) => [c.score, c.description])), "second search differs"); },
  M16: async (t) => { const { s1, ana } = await team(), m = await L.matched(s1, [ana]), p = await view(ana, { phone: true }); await p.go(`/student/reports/${m.cases[0].report}/matches`); await p.getByRole("heading", { name: "could be yours" }).waitFor(); const text = await p.locator("main").innerText(); t.expect(text.includes("Compared by simple rules"), "method not named"); t.expect(!/\bAI\b/.test(text), "mentions AI"); await t.shot(p); t.note("Page says: Compared by simple rules"); },
  M17: async (t) => {
    const { s1, ana, site } = await team(), text = L.unique("Field recorder"), item = await L.deposit(s1), p0 = await view(null); await api(s1, `/api/inventory/${item.id}/images` + site.q, await p0.screenshot({ type: "jpeg" }), { headers: { "content-type": "image/jpeg" } }); const hidden = L.secret(`initials under battery ${randomUUID()}`); await ok(s1, `/api/inventory/${item.id}/verify`, { institutionId: site.id, description: text, privateEvidence: hidden, storageLocation: "Vault-77", custodyNote: "Note-88" });
    const r = await L.report(ana, "electronics", text), found = await L.search(ana, r.id), p = await view(ana, { phone: true }), seen = [JSON.stringify(found)]; t.expect(found.candidates.length === 1, "not found"); p.on("response", async (res) => { seen.push(await res.text().catch(() => "")); }); await p.go(`/student/reports/${r.id}/matches`); await p.getByRole("heading", { name: "could be yours" }).waitFor(); await L.delay(400); seen.push(await p.content()); const all = seen.join("\n"); for (const [label, v] of Object.entries({ "hidden detail": hidden, shelf: "Vault-77", note: "Note-88", reference: item.reference, "staff number": s1.id, "item number": item.id, "photo link": "campusfound-items" })) t.expect(!all.includes(v), `${label} is visible`); t.note(`Searched ${seen.length} answers and the page for 7 desk details`);
  },
  M18: async (t) => t.blocked("Needs a live AI key. The same steps with a stand-in for the AI are in run-photo.mjs (S10-stand-in)."),
  M19: async (t) => {
    const text = "Black leather wallet with a brass snap and three card slots", photos = { wallet: { mimeType: "image/jpeg", base64: "d2FsbGV0" }, bottle: { mimeType: "image/jpeg", base64: "Ym90dGxl" } }, id = randomUUID();
    const rank = (resolver) => new CampusFoundMatchingEngine({ providers: [fake], imageResolver: resolver, allowRulesFallback: false }).rank({ lost: features(text, "lost"), candidates: [{ id, features: features(text, "item") }] });
    const agree = await rank(async () => photos.wallet), clash = await rank(async (ref) => ref === "lost" ? photos.bottle : photos.wallet); t.note(`Photos agree: ${agree.state}. Photos contradict: ${clash.state}`); t.expect(agree.state === "matched" && clash.state === "no_match", "control failed");
    for (const [label, missing] of [["student's photo", "lost"], ["item's photo", "item"]]) { const r = await rank(async (ref) => { if (ref === missing) throw new Error("storage"); return ref === "lost" ? photos.bottle : photos.wallet; }), warned = r.candidates.some((c) => c.reasons.some((x2) => /photo/i.test(x2))); t.note(`${label} fails to load: ${r.state}, method ${r.method}`); t.expect(r.state !== "matched" || warned, `when the ${label} fails to load, a contradicting pair is accepted on its text alone, with no warning`); }
  },
  M20: async (t) => {
    const reply = (status, body) => async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }), hang = (_u, init) => new Promise((_r, no) => init.signal.addEventListener("abort", () => no(new DOMException("aborted", "AbortError"))));
    const text = "Black leather wallet with a brass snap", request = { lost: features(text, null), candidates: [{ id: randomUUID(), features: features(text, null) }] };
    for (const [label, fetchImpl] of Object.entries({ timeout: hang, "refused key": reply(401, {}), "over the limit": reply(429, {}), "server error": reply(500, {}), "wrong shape": reply(200, { embeddings: "nonsense" }), "wrong size": reply(200, { embeddings: { float: [[1, 2]] } }) })) {
      const providers = [new CohereEmbedV4Provider({ apiKey: "not-a-key", timeoutMs: 200, fetchImpl })], engine = new CampusFoundMatchingEngine({ providers, allowRulesFallback: false }), a = await engine.rank(request), b = await new CampusFoundMatchingEngine({ providers }).rank(request);
      t.expect(a.state === "unavailable", `${label}: ${a.state}`); t.expect(b.method === "rules_only", `${label}: fallback labeled ${b.method}`);
      const stored = []; const app = await runAiMatch(engine, async (name) => { stored.push(name); return { data: { report: { category: "wallets", description: text, color: null, location_id: null, occurred_at: L.ago(1) }, items: [{ id: randomUUID(), category: "wallets", description: text, color: null, location_id: null, occurred_at: L.ago(1) }] }, error: null }; }, { institutionId: x, reportId: x, studentId: x }); t.expect(app === null && !stored.includes("cf_store_ai_matches"), `${label}: the app kept an AI result`);
    } t.note("6 failures: engine says unavailable or rules_only, the app falls back to rules and stores no AI result");
  },
};
void base;
