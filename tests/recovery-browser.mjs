// The mentor's findings, replayed through the real pages: built app -> real Supabase Auth, PostgREST and PostgreSQL.
// Runs only against a local Supabase stack and creates synthetic accounts there. Same settings as tests/recovery-e2e.mjs.
// Matching here is the rules matcher, not live AI. Uses Chrome, or the browser named in CF_BROWSER.
import assert from "node:assert/strict";
import sharp from "sharp";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright-core";

const { CF_E2E_URL: url, CF_E2E_ANON_KEY: anon, CF_E2E_SERVICE_KEY: service, CF_BROWSER, CF_SHOTS } = process.env;
assert.ok(url && anon && service, "local stack settings are required");
assert.ok(["127.0.0.1", "localhost"].includes(new URL(url).hostname), "local stacks only");

const PORT = 3205, base = `http://localhost:${PORT}`, A = randomUUID(), desk = randomUUID(), q = "?institutionId=" + A;
const admin = createClient(url, service, { auth: { persistSession: false } });
const people = {};
let browser, app, log = "";
const tag = (id) => String(parseInt(id.replace(/-/g, "").slice(-6), 16) % 1000).padStart(3, "0");

async function signIn(name) {
  const { page, email, password } = people[name];
  await page.goto(base + "/auth/sign-in", { waitUntil: "networkidle" });
  await page.getByLabel("Email").fill(email); await page.getByLabel("Password", { exact: true }).fill(password);
  await page.locator("form button:not([type=button])").click();
  await page.waitForURL(/\/(student|staff)$/);
}
before(async () => {
  assert.ok(await fetch(base).then(() => false, () => true), `port ${PORT} is already in use`);
  assert.ifError((await admin.from("institutions").insert({ id: A, name: "Synthetic browser campus" })).error);
  assert.ifError((await admin.from("campus_locations").insert({ id: desk, institution_id: A, name: "Library desk", is_dropoff: true })).error);
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(PORT)],
    { env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: anon, NEXT_TELEMETRY_DISABLED: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [app.stdout, app.stderr]) stream.on("data", (chunk) => { log += chunk; });
  for (let i = 0; ; i++) { try { await fetch(base + "/auth/sign-in"); break; } catch { assert.ok(i < 60, "app did not start " + log); await delay(200); } }
  browser = await chromium.launch(CF_BROWSER ? { executablePath: CF_BROWSER } : { channel: "chrome" });
  for (const [name, role] of [["ana", "student"], ["ben", "student"], ["staff1", "staff"], ["staff2", "staff"]]) {
    const email = `${name}-${randomUUID().slice(0, 8)}@example.test`, password = randomUUID(), made = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    assert.ifError(made.error);
    assert.ifError((await admin.from("memberships").insert({ institution_id: A, user_id: made.data.user.id, role })).error);
    const context = await browser.newContext({ timezoneId: "America/Phoenix", viewport: role === "student" ? { width: 390, height: 844 } : { width: 1440, height: 900 } }), page = await context.newPage();
    page.setDefaultTimeout(15_000);
    page.on("dialog", (d) => void d.accept());
    await page.addLocatorHandler(page.locator("dialog[open]"), () => page.locator("dialog[open] .close").click());
    people[name] = { page, email, password };
    await signIn(name);
  }
});
after(async () => { await browser?.close(); app?.kill(); });

/** The same request the page sends, with this person's own session. */
async function call(name, path, data, status = 200) {
  const { request } = people[name].page.context(), headers = { "idempotency-key": randomUUID() };
  const res = await (data ? request.post(base + path, { data: { institutionId: A, ...data }, headers }) : request.get(base + path + q)), body = await res.json();
  assert.equal(res.status(), status, `${name} ${path} ${JSON.stringify(body.error)}`);
  return body.data;
}
const go = async (name, path) => { const { page } = people[name]; await page.goto(base + path, { waitUntil: "networkidle" }); return page; };
const shot = async (page, name) => { if (CF_SHOTS) await page.screenshot({ path: `${CF_SHOTS}/${name}.png`, fullPage: true }); };
const found = (description, category, detail, color = "Brown") => call("staff1", "/api/inventory", { category, description, color, locationId: desk, occurredAt: new Date(Date.now() - 20 * 86_400_000).toISOString(), privateEvidence: detail }, 201);
const lost = (name, description, category, color = "Brown") => call(name, "/api/reports", { category, description, color, occurredAt: new Date(Date.now() - 20 * 86_400_000).toISOString() }, 201);
const ruledOut = async (page) => { await h1(page, "No match yet"); await page.getByText("You ruled out what we found before.").waitFor(); };
const h1 = (page, text) => page.getByRole("heading", { name: text }).first().waitFor();

/** A new browser, signed in as this student, as on another device. */
async function device(name, viewport = { width: 390, height: 844 }) {
  const { email, password } = people[name], context = await browser.newContext({ viewport }), page = await context.newPage(); page.setDefaultTimeout(15_000);
  await page.goto(base + "/auth/sign-in", { waitUntil: "networkidle" }); await page.getByLabel("Email").fill(email); await page.getByLabel("Password", { exact: true }).fill(password);
  await page.locator("form button:not([type=button])").click(); await page.waitForURL("**/student"); await page.waitForLoadState("networkidle"); return page;
}
const tips = (page) => page.getByRole("dialog", { name: "Be prepared before it’s lost" });

test("the safety tips open on the first sign-in only, for each student, on every device", async () => {
  // Reading the page with networkidle is what makes "it isn't there" mean something.
  const first = await device("ana"); await tips(first).waitFor(); await shot(first, "tips");
  assert.equal(await first.evaluate(() => document.querySelector("dialog").contains(document.activeElement)), true, "the keyboard starts inside it");
  for (let i = 0; i < 6; i++) { await first.keyboard.press("Tab"); assert.equal(await first.evaluate(() => document.activeElement === document.body || document.querySelector("dialog").contains(document.activeElement)), true, "and stays there"); }
  // Closing it while the campus can't save that: it comes back next time instead of being lost.
  await first.route("**/api/tips", (r) => r.abort(), { times: 1 }); await first.keyboard.press("Escape"); await tips(first).waitFor({ state: "hidden" });
  await first.reload({ waitUntil: "networkidle" }); await tips(first).waitFor();
  const kept = first.waitForResponse((r) => r.url().endsWith("/api/tips") && r.request().method() === "POST");
  await first.getByRole("button", { name: "Show me how" }).click(); await first.waitForURL("**/student/protect"); assert.equal((await kept).status(), 200);
  await h1(first, "Be prepared before it’s lost"); await first.getByRole("heading", { name: "Never photograph" }).waitFor(); await shot(first, "protect");
  assert.equal(await first.locator("main input, main button[type=submit]").count(), 0, "nothing here asks for a photo or a detail");
  // Another student on the same device still gets it. Ana doesn't, there or on another one.
  const local = await first.evaluate(() => JSON.stringify({ ...localStorage })); assert.ok(!/prepared|tips/.test(local));
  const second = await device("ana", { width: 1440, height: 900 }); assert.equal(await tips(second).count(), 0);
  await second.goto(base + "/student/profile", { waitUntil: "networkidle" }); await second.getByRole("link", { name: "Be prepared before it’s lost" }).click(); await second.waitForURL("**/student/protect");
  await first.goto(base + "/student/profile", { waitUntil: "networkidle" }); await first.getByRole("button", { name: "Sign out" }).click(); await first.waitForURL("**/auth/sign-in");
  const { email, password } = people.ben; await first.waitForLoadState("networkidle"); await first.getByLabel("Email").fill(email); await first.getByLabel("Password", { exact: true }).fill(password);
  await first.locator("form button:not([type=button])").click(); await first.waitForURL("**/student"); await tips(first).waitFor();
  await first.route("**/api/tips*", (r) => r.abort()); await first.reload({ waitUntil: "networkidle" }); assert.equal(await tips(first).count(), 0, "it stays away when nobody can say whether it was seen");
  for (const page of [first, second]) await page.context().close();
  await signIn("ana"); // Signing out ends the session on every device.
});

test("the campus desk page names only the desks this campus has listed", async () => {
  const page = await go("ana", "/student/report/found"); await h1(page, "Take it to the campus desk");
  assert.deepEqual((await page.locator(".places li").allInnerTexts()).map((x) => x.trim()), ["Library desk"]); await shot(page, "desk");
  const answer = (make) => page.route("**/api/dropoff-locations*", make, { times: 1 });
  await answer((r) => r.fulfill({ json: { data: [], error: null } })); await page.reload({ waitUntil: "networkidle" });
  await page.getByText("No desk is listed for your campus yet.").waitFor(); assert.equal(await page.locator(".places li").count(), 0); await shot(page, "desk-none");
  await answer((r) => r.abort()); await page.reload({ waitUntil: "networkidle" }); await page.getByText("The list of desks didn’t load.").waitFor(); await shot(page, "desk-failed");
  await page.getByRole("button", { name: "Try again" }).click(); await page.locator(".places li").waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test("a dismissed match stays dismissed after a reload, a new search and a new sign-in", async () => {
  await found("Corduroy cap with whale badge", "clothing", "Blue thread"); await found("Corduroy cap with heron badge", "clothing", "Red thread");
  const words = "Corduroy cap with whale badge or heron badge", mine = await lost("ana", words, "clothing"), again = await lost("ana", words, "clothing"), theirs = await lost("ben", words, "clothing");
  let page = await go("ana", `/student/reports/${mine.id}/matches`);
  await page.getByRole("button", { name: "Find possible matches" }).click(); await h1(page, "Two items could be yours");
  await shot(page, "matches");
  const gone = await page.locator("article h2").first().innerText();
  await page.getByRole("button", { name: "Not mine: " + gone }).click(); await h1(page, "One item could be yours");
  await page.reload({ waitUntil: "networkidle" }); await h1(page, "One item could be yours");
  assert.equal(await page.getByText(gone, { exact: true }).count(), 0);
  await page.getByRole("button", { name: "None of these are mine" }).click(); await ruledOut(page);
  await page.getByRole("button", { name: "Search again" }).click(); await page.getByRole("button", { name: "Search again" }).waitFor(); await ruledOut(page);
  await go("ana", "/student/profile"); await page.getByRole("button", { name: "Sign out" }).click(); await page.waitForURL("**/auth/sign-in"); await signIn("ana");
  page = await go("ana", `/student/reports/${mine.id}/matches`); await ruledOut(page);
  await page.getByRole("button", { name: "Search again" }).click(); await page.getByRole("button", { name: "Search again" }).waitFor(); await ruledOut(page);
  await shot(page, "matches-ruled-out");
  for (const [name, report] of [["ana", again], ["ben", theirs]]) {
    const other = await go(name, `/student/reports/${report.id}/matches`);
    await other.getByRole("button", { name: "Find possible matches" }).click(); await h1(other, "Two items could be yours");
  }
  const items = await go("staff1", "/staff/items"); assert.equal(await items.getByText("Corduroy cap with").count(), 2, "the desk still has both");
  page = await go("ana", `/student/reports/${mine.id}/matches`);
  await page.getByRole("button", { name: "Bring back the 2 items you ruled out" }).click(); await page.getByRole("button", { name: "Find possible matches" }).click(); await h1(page, "Two items could be yours");
});

let claim, first, second, item;
test("a rejected claim explains itself to the student, and staff find it in the history and reopen it", async () => {
  item = await found("Canvas satchel with otter charm", "bags", "Initials inside the flap", "Green");
  first = await lost("ana", "Canvas satchel, otter charm", "bags", "Green");
  const page = await go("ana", `/student/reports/${first.id}/matches`);
  await page.getByRole("button", { name: "Find possible matches" }).click(); await page.getByRole("link", { name: "This looks like mine" }).click();
  await page.locator("[name=details]").fill("Initials inside the flap"); await page.locator("[name=context]").fill("Left near the lockers");
  await page.locator("form button:not([type=button])").dblclick(); await page.waitForURL(`**/student/reports/${first.id}`);
  const made = (await call("ana", "/api/recovery/claims")).filter((c) => c.report_id === first.id); assert.equal(made.length, 1, "a double click sends one claim"); claim = made[0].id;

  const staff = await go("staff2", `/staff/claims/${claim}`);
  await staff.getByLabel("Reason for rejecting").selectOption("evidence_mismatch"); await staff.getByRole("button", { name: "Reject claim" }).click();
  await staff.getByRole("heading", { name: "Rejected" }).waitFor();
  await staff.goto(base + "/staff/claims", { waitUntil: "networkidle" }); assert.equal(await staff.getByText("Canvas satchel").count(), 0, "it has left the queue");

  second = await lost("ana", "Canvas satchel, otter charm", "bags", "Green");
  await go("ana", `/student/reports/${second.id}/matches`);
  await page.getByRole("button", { name: "Find possible matches" }).click(); await h1(page, "You’ve already claimed this item");
  await page.getByText(`ask them to reopen the claim on tag ${tag(first.id)}`).waitFor(); assert.equal(await page.getByText("No match yet").count(), 0);
  assert.equal(await page.getByText(/proof doesn’t match/).count(), 0, "the reason stays with staff");
  await shot(page, "already-claimed");
  assert.equal(await page.getByRole("link", { name: "Open tag " + tag(first.id) }).getAttribute("href"), `/student/reports/${first.id}`);

  await staff.getByRole("link", { name: "Claim history" }).click(); await staff.waitForURL("**/staff/claims/history");
  const rows = staff.locator(".stack ul.list li");
  for (const words of [item.reference, tag(first.id), "otter charm"]) {
    await staff.getByLabel("Search").fill(words); await staff.getByRole("button", { name: "Search", exact: true }).click();
    await rows.filter({ hasText: "Canvas satchel" }).first().waitFor();
  }
  await staff.getByRole("button", { name: "Withdrawn" }).click(); await staff.getByText("No claims match this search.").waitFor();
  await staff.getByRole("button", { name: "Rejected" }).click(); await rows.filter({ hasText: "The proof doesn’t match the item" }).waitFor();
  await shot(staff, "claim-history");
  await rows.getByRole("link").click(); await staff.waitForURL(`**/staff/claims/${claim}`);
  await staff.getByRole("button", { name: "Reopen this claim" }).dblclick(); await staff.getByRole("heading", { name: "Your check" }).waitFor();
  const student = await go("ana", "/staff/claims/history"); assert.equal(await student.getByLabel("Search").count(), 0, "a student can't open the history");
});

test("a reopened claim needs every check again, and each check is in the history with its reviewer", async () => {
  // staff1 recorded this item, so the two-person rule applies to staff1.
  let page = await go("staff1", `/staff/claims/${claim}`); await page.getByRole("heading", { name: "First check" }).waitFor();
  const tick = async (p) => { for (const box of await p.locator("form.stack input[type=checkbox]").all()) await box.check(); };
  await tick(page); await page.getByRole("button", { name: "Save first check" }).click(); await page.getByRole("heading", { name: "Waiting for a second staff member" }).waitFor();
  page = await go("staff2", `/staff/claims/${claim}`); await tick(page); await page.getByRole("button", { name: "Approve and reserve" }).click(); await page.getByRole("heading", { name: "Approved and reserved" }).waitFor();
  await page.getByText("History of this case").click();
  const lines = (await page.locator("details .mini .grow").allInnerTexts()).map((t) => t.replace(/\s*\n\s*/g, " | ")), { email } = people.staff1;
  await shot(page, "case-history");
  assert.deepEqual(lines.slice(-5), ["Claim received | The student", "Claim rejected | You. Reason: The proof doesn’t match the item", "Claim reopened | You",
    `First check completed | ${email}`, "Second check completed, claim approved and item reserved | You"]);
  // Found weeks ago, handed in today: both are shown, and neither is called the other.
  assert.match(await page.locator("header.side-tag").innerText(), /handed in Today[^]*Found Library desk/i);
});

test("analytics counts an item on the day it came in and a return on the day it went back", async () => {
  const pass = await call("ana", `/api/recovery/claims/${claim}/actions`, { action: "issue_pickup" }, 201);
  await call("staff1", "/api/recovery/pickup/redeem", { token: pass.token, identityChecked: true });
  // Came in 40 days ago, so it's outside the last 30 days. Its return today is not.
  assert.ifError((await admin.from("found_items").update({ received_at: new Date(Date.now() - 40 * 86_400_000).toISOString() }).eq("id", item.id)).error);
  const page = await go("staff1", "/staff/analytics"), shows = async (text, ...numbers) => {
    await page.getByText(text).waitFor(); assert.deepEqual((await page.locator(".facts").first().locator("dd").allInnerTexts()).slice(0, 2), numbers);
  };
  await shows(/took in 2 items and returned 1 since [A-Z]/, "2", "1"); await shot(page, "analytics");
  await page.getByRole("button", { name: "Last 7 days" }).click(); await shows(/took in 2 items and returned 1 since [A-Z]/, "2", "1");
  await page.getByRole("button", { name: "All time" }).click(); await shows(/took in 3 items and returned 1 since the desk started/, "3", "1");
  await go("staff1", "/staff/claims/history"); await page.getByRole("button", { name: "Returned" }).click(); await page.locator("ul.list li").filter({ hasText: "Canvas satchel" }).waitFor();
});

test("one drop-off is saved once by a double click or after a lost answer, and a second real one is saved too", async () => {
  const count = async () => (await call("staff1", "/api/inventory")).filter((i) => i.category === "keys").length;
  const page = await go("staff1", "/staff/dropoff"), fill = async () => {
    await page.getByLabel("Type").selectOption("keys"); await page.locator("label").filter({ hasText: /^Desk/ }).locator("select").selectOption(desk); await page.getByLabel("Color").fill("Silver"); await page.getByLabel("I am holding this item.").check();
  }, send = page.getByRole("button", { name: "Receive item" }), saved = page.getByRole("heading", { name: "Received. Write this on the label:" });
  await fill(); await send.dblclick(); await saved.waitFor(); await delay(500); assert.equal(await count(), 1);
  // The same details again on a new form are a second item. Nothing merges them.
  await page.getByRole("button", { name: "Next drop-off" }).click(); await fill();
  let cut = 0;
  await page.route("**/api/inventory/quick-intake", async (route) => { await route.fetch(); cut++; await route.abort(); }, { times: 1 });
  await send.click(); await page.locator("form [role=alert]").waitFor(); assert.equal(cut, 1); assert.equal(await count(), 2, "saved, but the page never heard");
  await send.click(); await saved.waitFor(); assert.equal(await count(), 2, "sending it again finds the same item");
});

test("a found item opens from the list and the dashboard, and only for staff of its campus", async () => {
  const text = "Enamel lantern with fern etching", detail = "Scratch under the lantern base", kept = await found(text, "other", detail);
  await found("Wicker basket with plum ribbon", "other", "Loose handle");
  const { page } = people.staff1, picture = await sharp({ create: { width: 640, height: 480, channels: 3, background: "#7a5230" } }).jpeg().toBuffer();
  assert.equal((await page.context().request.post(`${base}/api/inventory/${kept.id}/images${q}`, { data: picture, headers: { "content-type": "image/jpeg" } })).status(), 201);
  const deposit = await call("staff1", "/api/inventory/quick-intake", { category: "other", receivedLocationId: desk, custodyConfirmed: true }, 201);

  // The box on the dashboard and the boxes above the list. Each shows as many items as its number says.
  await go("staff1", "/staff"); await page.locator(".tile", { hasText: "Handed in today" }).click(); await page.waitForURL("**/staff/items?show=today"); await page.locator(".facts [aria-pressed=true]", { hasText: "Handed in today" }).waitFor();
  await page.getByRole("link", { name: "Found items" }).first().click(); await page.waitForURL("**/staff/items"); await page.locator(".facts [aria-pressed=true]").waitFor({ state: "detached" });
  const here = page.locator("nav a[aria-current=page]"); await here.hover(); assert.equal(await here.evaluate((e) => getComputedStyle(e).backgroundColor === getComputedStyle(document.querySelector("main .btn")).backgroundColor), true, "its name stays readable under the mouse");
  await page.locator(".list li", { hasText: text }).waitFor(); const all = await page.locator(".list li").count(); assert.equal(await page.locator(".facts button").count(), 5);
  for (const box of await page.locator(".facts button").all()) {
    await box.focus(); await page.keyboard.press("Enter"); assert.equal(await box.getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator(".list li").count(), Number(await box.locator(".code").innerText()), await box.innerText());
  }
  await page.getByRole("button", { name: "Show all items" }).focus(); await page.keyboard.press("Enter"); assert.equal(await page.locator(".list li").count(), all);
  assert.equal(await page.evaluate(() => document.activeElement.closest(".facts") !== null), true, "the keyboard stays with the boxes");

  // By keyboard, and by a click anywhere in the row. "Check it" keeps its own place.
  await page.getByRole("link", { name: text }).focus(); await page.keyboard.press("Enter"); await page.waitForURL("**/staff/items/" + kept.id); await h1(page, text);
  await page.locator(".photos img").waitFor(); await page.waitForFunction(() => document.querySelector(".photos img").naturalWidth > 0);
  assert.ok(!(await page.content()).includes(detail), "the hidden detail is not on this page"); await shot(page, "item");
  await go("staff1", "/staff/items"); await page.locator(".list li", { hasText: text }).click({ position: { x: 8, y: 8 } }); await page.waitForURL("**/staff/items/" + kept.id);
  await go("staff1", "/staff/items"); await page.locator(`a[href="/staff/dropoff/${deposit.id}"]`).click(); await page.waitForURL("**/staff/dropoff/" + deposit.id);
  await go("staff1", "/staff/items/" + deposit.id); await page.getByText("This item needs checking.").waitFor();
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    for (const path of ["/staff/items", "/staff/items/" + kept.id]) { await go("staff1", path); await page.getByText(text).first().waitFor(); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, width + path); await shot(page, `item-${width}${path.length > 20 ? "" : "-list"}`); }
    await go("staff1", "/staff/items"); assert.ok((await page.locator(".list li", { hasText: "Check it" }).first().locator(".grow").boundingBox()).width >= 160, "an unchecked item stays readable");
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // A student, and staff of another campus.
  const student = await go("ana", "/staff/items/" + kept.id); assert.equal(await student.getByText(text).count(), 0); await call("ana", "/api/inventory/" + kept.id, undefined, 403); await call("ana", `/api/inventory/${kept.id}/images`, undefined, 403);
  const other = randomUUID(), email = `other-${other.slice(0, 8)}@example.test`, password = randomUUID();
  assert.ifError((await admin.from("institutions").insert({ id: other, name: "Another browser campus" })).error);
  const made = await admin.auth.admin.createUser({ email, password, email_confirm: true }); assert.ifError(made.error);
  assert.ifError((await admin.from("memberships").insert({ institution_id: other, user_id: made.data.user.id, role: "staff" })).error);
  const context = await browser.newContext(); people.other = { page: await context.newPage(), email, password }; await signIn("other");
  const outside = await go("other", "/staff/items/" + kept.id); await h1(outside, "Item not found"); assert.equal(await outside.getByText(text).count(), 0);
  for (const path of ["", "/images"]) await call("other", `/api/inventory/${kept.id}${path}`, undefined, 403);
  await context.close();
});
