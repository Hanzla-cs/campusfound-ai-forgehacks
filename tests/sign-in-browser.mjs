// CF-B001. The real sign-in page in a real browser, with a stand-in for Supabase that answers as slowly as a hosted one.
// An instant stand-in hides the bug: there is no wait in which someone can press the button again.
// Run after npm run build. Uses Chrome, or the browser named in CF_BROWSER.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

const PORT = 3204, base = `http://localhost:${PORT}`, SLOW_MS = 400, PASSWORD = "mock-password", SITE = "11111111-1111-4111-8111-111111111111";
const users = { "student@example.test": ["33333333-3333-4333-8333-333333333333", "student"], "staff@example.test": ["55555555-5555-4555-8555-555555555555", "staff"] };
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url"), expires = Math.floor(Date.now() / 1000) + 3600;
let signIns = 0, signOuts = 0, posts = [], browser, app, log = "";

const supabase = createServer(async (req, res) => {
  let body = ""; for await (const chunk of req) body += chunk;
  const send = (status, data) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
  const path = new URL(req.url, "http://localhost").pathname, person = ([id]) => ({ id, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" });
  if (path.startsWith("/auth/v1/") && path !== "/auth/v1/user") await delay(SLOW_MS);
  if (path === "/auth/v1/token") {
    signIns += 1; const { email, password } = JSON.parse(body), user = users[email];
    if (!user || password !== PASSWORD) return send(400, { code: "invalid_credentials", message: "Invalid login credentials" });
    return send(200, { access_token: `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: user[0], exp: expires, role: "authenticated" })}.bW9jaw`, refresh_token: "mock-refresh", expires_in: 3600, expires_at: expires, token_type: "bearer", user: person(user) });
  }
  if (path === "/auth/v1/logout") { signOuts += 1; res.writeHead(204); return res.end(); }
  const id = JSON.parse(Buffer.from(req.headers.authorization?.split(".")[1] ?? "e30", "base64url").toString() || "{}").sub, user = Object.values(users).find((u) => u[0] === id);
  if (!user) return send(401, { code: "bad_jwt", message: "Signed out" });
  if (path === "/auth/v1/user") return send(200, person(user));
  if (path === "/rest/v1/memberships") { const row = { institution_id: SITE, role: user[1], institutions: { name: "Synthetic campus" } }; return send(200, req.headers.accept?.includes("pgrst.object") ? row : [row]); }
  return send(200, []);
});

before(async () => {
  // A copy left over from a stopped run would answer in place of this one.
  assert.ok(await fetch(base).then(() => false, () => true), `port ${PORT} is already in use`);
  await new Promise((done) => supabase.listen(0, "127.0.0.1", done));
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(PORT)], { stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${supabase.address().port}`, NEXT_PUBLIC_SUPABASE_ANON_KEY: "mock-anon-not-a-real-key", NEXT_TELEMETRY_DISABLED: "1" } });
  for (const stream of [app.stdout, app.stderr]) stream.on("data", (chunk) => { log += chunk; });
  for (let i = 0; ; i++) { try { await fetch(base + "/auth/sign-in"); break; } catch { assert.ok(i < 60, "app did not start " + log); await delay(200); } }
  browser = await chromium.launch(process.env.CF_BROWSER ? { executablePath: process.env.CF_BROWSER } : { channel: "chrome" });
});
after(async () => { await browser?.close(); app?.kill(); supabase.closeAllConnections(); supabase.close(); });
beforeEach(() => { signIns = 0; signOuts = 0; posts = []; });

async function open(path = "/auth/sign-in", cookies = []) {
  const context = await browser.newContext(); await context.addCookies(cookies);
  const page = await context.newPage(); page.setDefaultTimeout(15_000);
  page.on("request", (r) => { if (r.method() === "POST" && r.url().startsWith(base)) posts.push(new URL(r.url()).pathname); });
  await page.goto(base + path, { waitUntil: "networkidle" });
  return page;
}
const fill = async (page, who, password = PASSWORD) => { await page.getByLabel("Email").fill(who + "@example.test"); await page.getByLabel("Password", { exact: true }).fill(password); };
const button = (page) => page.locator("form button:not([type=button])");
/** Long enough for a queued second request to be sent, if there is one. */
const settle = (page) => page.waitForTimeout(SLOW_MS * 2);

const WAYS = {
  "one click": (page) => button(page).click(),
  "a double click": (page) => button(page).dblclick(),
  "clicking again while waiting": async (page) => { for (let i = 0; i < 5; i++) { await button(page).click({ force: true, timeout: 200 }).catch(() => {}); await page.waitForTimeout(100); } },
  "holding Enter": async (page) => { await page.getByLabel("Password", { exact: true }).focus(); for (let i = 0; i < 20; i++) { await page.keyboard.down("Enter"); await page.waitForTimeout(30); } await page.keyboard.up("Enter"); },
};
for (const who of ["student", "staff"]) for (const [way, press] of Object.entries(WAYS)) {
  test(`${who} sign-in by ${way} is sent once and opens the ${who} home`, async () => {
    const page = await open(); await fill(page, who); await press(page);
    await page.waitForURL("**/" + who); await settle(page);
    assert.deepEqual(posts, ["/auth/sign-in"]); assert.equal(signIns, 1);
    assert.equal(new URL(page.url()).pathname, "/" + who);
    await page.reload(); assert.equal(new URL(page.url()).pathname, "/" + who, "the session survives a reload");
    await page.context().close();
  });
}

test("while it waits, the page says so", async () => {
  const page = await open(); await fill(page, "student"); await button(page).click();
  await page.getByRole("button", { name: "Signing in…" }).waitFor(); assert.ok(await button(page).isDisabled());
  await page.waitForURL("**/student"); await page.context().close();
});

test("a wrong password is refused once, and the form can be used again", async () => {
  const page = await open();
  for (const attempt of [1, 2]) { // The second refusal leads to the same address, so nothing but the form tells them apart.
    await fill(page, "staff", "wrong"); await button(page).dblclick(); await page.getByRole("alert").filter({ hasText: "Check your email and password" }).waitFor(); await settle(page);
    assert.equal(signIns, attempt); assert.ok(await button(page).isEnabled());
  }
  assert.deepEqual((await page.context().cookies()).filter((c) => c.name.includes("auth-token")), []);
  await fill(page, "staff"); await button(page).click(); await page.waitForURL("**/staff"); assert.equal(signIns, 3);
  await page.context().close();
});

test("a refused form leaves nothing behind that blocks the next one", async () => {
  const page = await open(); await button(page).click(); await page.getByLabel("Email").fill("not an address"); await button(page).click();
  assert.equal(posts.length, 0, "the browser holds back an incomplete form");
  await fill(page, "student"); await button(page).click(); await page.waitForURL("**/student"); await page.context().close();
});

for (const [who, path] of [["student", "/student/profile"], ["staff", "/staff/settings"]]) test(`${who} sign-out by a double click is sent once and ends the session`, async () => {
  const page = await open(); await fill(page, who); await button(page).click(); await page.waitForURL("**/" + who); posts = [];
  await page.goto(base + path, { waitUntil: "networkidle" }); if (await page.locator("dialog[open]").count()) await page.locator("dialog[open] .close").click();
  await page.getByRole("button", { name: "Sign out" }).dblclick(); await page.waitForURL("**/auth/sign-in"); await settle(page);
  assert.equal(signOuts, 1); assert.deepEqual(posts, [path]);
  await page.goto(base + "/" + who); assert.equal(new URL(page.url()).pathname, "/auth/sign-in", "the session is over");
  await page.context().close();
});

test("the page-not-found button leads home, signed in or not", async () => {
  const page = await open("/nothing-here"); await page.getByRole("link", { name: "Go to my home page" }).click(); await page.waitForURL("**/auth/sign-in");
  for (const who of ["student", "staff"]) {
    await page.context().clearCookies(); await page.goto(base + "/auth/sign-in", { waitUntil: "networkidle" }); await fill(page, who); await button(page).click(); await page.waitForURL("**/" + who);
    await page.goto(base + "/nothing-here", { waitUntil: "networkidle" }); await page.getByRole("link", { name: "Go to my home page" }).click(); await page.waitForURL("**/" + who);
  }
  await page.context().close();
});

test("the keyboard reaches everything in order, and the password can be shown and hidden", async () => {
  const page = await open(), focused = () => page.evaluate(() => document.activeElement.getAttribute("aria-label") ?? document.activeElement.id ?? ""), type = () => page.locator("#password").getAttribute("type");
  const order = []; for (let i = 0; i < 5; i++) { await page.keyboard.press("Tab"); order.push(await focused() || await page.evaluate(() => document.activeElement.textContent.trim())); }
  assert.deepEqual(order, ["CampusFound", "email", "password", "Show password", "Sign in"]);
  await fill(page, "student"); await page.getByRole("button", { name: "Show password" }).focus(); await page.keyboard.press("Enter");
  assert.deepEqual([await type(), await page.locator("#password").inputValue(), posts.length], ["text", PASSWORD, 0], "showing it sends nothing");
  await page.getByRole("button", { name: "Hide password" }).click(); assert.equal(await type(), "password");
  await page.locator("#password").press("Enter"); await page.waitForURL("**/student"); await page.context().close();
});

test("password managers recognize the form", async () => {
  const page = await open(), field = (id) => page.locator("form #" + id).evaluate((e) => [e.name, e.type, e.autocomplete]);
  assert.deepEqual([await field("email"), await field("password")], [["email", "email", "username"], ["password", "password", "current-password"]]);
  // A manager writes into the page without typing. What it wrote must be what is sent, also when it wrote before the scripts ran.
  await page.evaluate((password) => { for (const [id, value] of [["email", "student@example.test"], ["password", password]]) { const e = document.getElementById(id); e.value = value; e.dispatchEvent(new Event("input", { bubbles: true })); } }, PASSWORD);
  await button(page).click(); await page.waitForURL("**/student"); assert.equal(signIns, 1); await page.context().close();
});

test("the form fits a phone without scrolling, and the photo is only fetched where it is shown", async () => {
  for (const [width, height, photo] of [[390, 844, false], [360, 640, false], [320, 568, false], [768, 1024, false], [1366, 768, true], [1440, 900, true]]) {
    const context = await browser.newContext({ viewport: { width, height } }), page = await context.newPage(); let fetched = false;
    page.on("request", (r) => { if (r.url().includes("/images/")) fetched = true; });
    await page.goto(base + "/auth/sign-in", { waitUntil: "networkidle" });
    const seen = await page.evaluate(() => ({ button: document.querySelector("form button:not([type=button])").getBoundingClientRect().bottom, wide: document.documentElement.scrollWidth, small: [...document.querySelectorAll("form input:not([type=hidden]), form button")].filter((e) => e.getBoundingClientRect().height < 44 || parseFloat(getComputedStyle(e).fontSize) < 13).length }));
    assert.ok(seen.button <= height && seen.wide <= width && seen.small === 0, `${width}x${height} ${JSON.stringify(seen)}`); assert.equal(fetched, photo, `${width}x${height} photo`);
    await context.close();
  }
});

test("without scripts, the form still signs in", async () => {
  const context = await browser.newContext({ javaScriptEnabled: false }), page = await context.newPage();
  await page.goto(base + "/auth/sign-in"); await fill(page, "student"); await button(page).click(); await page.waitForURL("**/student"); assert.equal(signIns, 1);
  await context.close();
});
