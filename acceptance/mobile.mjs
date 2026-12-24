// Mobile checks in Chromium with phone emulation. This is NOT a real phone: see docs/MOBILE_VALIDATION.md.
// Same disposable local stack as run.mjs. Needs jsqr and pngjs from CF_TOOLS (a folder with node_modules).
//   node acceptance/mobile.mjs [ids]
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import sharp from "sharp";
import * as L from "./lib.mjs";

const tools = createRequire((process.env.CF_TOOLS ?? process.cwd()) + "/x.js"), jsQR = tools("jsqr"), { PNG } = tools("pngjs");
const { chromium, devices } = createRequire(import.meta.url)(process.env.CF_PLAYWRIGHT ?? "playwright");
const { default: qr = jsQR } = jsQR;
export const SIZES = {
  "small-320": { ...devices["Pixel 7"], viewport: { width: 320, height: 568 }, deviceScaleFactor: 2 },
  "android-360": { ...devices["Pixel 7"], viewport: { width: 360, height: 640 }, deviceScaleFactor: 3 },
  "pixel-412": devices["Pixel 7"],
  "iphone-390": { ...devices["iPhone 13"], defaultBrowserType: undefined },
  "iphone-430": { ...devices["iPhone 14 Pro Max"], defaultBrowserType: undefined },
  "landscape-740": { ...devices["Pixel 7"], viewport: { width: 740, height: 320 } },
};
const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const results = {}, layout = [];
const only = process.argv.slice(2);

async function phone(who, size = "pixel-412", extra = {}) {
  const device = SIZES[size];
  const context = await browser.newContext({ ...device, timezoneId: "America/Denver", ...extra });
  await context.addInitScript(() => { try { if (!sessionStorage.getItem("cf-popup-test")) localStorage.setItem("cf-prepared-seen", "1"); } catch { /* other page */ } });
  if (who) await context.addCookies([...who.jar].map(([name, value]) => ({ name, value, url: L.base })));
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  page.go = (path) => page.goto(L.base + path);
  page.done = () => context.close();
  return page;
}
/** What a person with thumbs would trip over on this page. */
const audit = (page) => page.evaluate(() => {
  const w = document.documentElement.clientWidth, out = { overflow: document.documentElement.scrollWidth - w, cut: [], small: [], zoom: [] };
  const name = (e) => `${e.tagName.toLowerCase()}${e.className && typeof e.className === "string" ? "." + e.className.split(" ")[0] : ""} "${(e.innerText ?? e.getAttribute("aria-label") ?? "").trim().slice(0, 30)}"`;
  for (const e of document.querySelectorAll("body *")) {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (!r.width || !r.height || s.visibility === "hidden" || e.closest("svg, dialog:not([open]), .sr-only")) continue;
    if ((r.right > w + 1 || r.left < -1) && !e.children.length) out.cut.push(name(e));
    if (e.matches("a, button, select, input, textarea, summary") && (r.height < 44 || r.width < 44) && !(e.matches("input") && e.closest("label"))) out.small.push(`${name(e)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    if (e.matches("input:not([type=checkbox]):not([type=file]), select, textarea") && parseFloat(s.fontSize) < 16) out.zoom.push(name(e));
  }
  return out;
});
function readQr(png) {
  const p = PNG.sync.read(png); return qr(new Uint8ClampedArray(p.data), p.width, p.height)?.data ?? null;
}
/** The code as shown, with its white edge. A full-page picture would draw the menu across it. */
const qrShot = (page) => page.locator(".qr").screenshot();
const photo = async (w, h, extra = (x) => x) => ({ name: "photo.jpg", mimeType: "image/jpeg", buffer: await extra(sharp({ create: { width: w, height: h, channels: 3, background: "#7a5230" } })).jpeg().toBuffer() });

async function fillReport(page, text) {
  await page.go("/student/report/lost");
  await page.getByLabel("What is it?").fill(text);
  await page.getByLabel("Type").selectOption("electronics");
  await page.getByLabel("When did you last").fill(await L.localTime(page, 5));
}
const pages = {
  student: (c) => ["/student", "/student/report/lost", "/student/report/found", "/student/reports", `/student/reports/${c.report}`, `/student/reports/${c.report}/matches`, `/student/activity`, "/student/profile", "/student/protect"],
  staff: (c) => ["/staff", "/staff/items", "/staff/items/new", "/staff/dropoff", `/staff/dropoff/${c.deposit}`, "/staff/claims", "/staff/claims/history", `/staff/claims/${c.claim}`, "/staff/handover", "/staff/analytics", "/staff/settings", "/staff/history", "/staff/matches"],
};

const cases = {
  async MB01(t) { // manifest, icons, installability as Chromium itself judges it
    for (const path of ["/", "/auth/sign-in"]) {
      const page = await phone(null); await page.go(path);
      const cdp = await page.context().newCDPSession(page);
      const m = await cdp.send("Page.getAppManifest"), { installabilityErrors: bad } = await cdp.send("Page.getInstallabilityErrors");
      t.expect(!m.errors.length, `${path}: manifest errors ${JSON.stringify(m.errors)}`);
      t.expect(!bad.filter((e) => e.errorId !== "in-incognito").length, `${path}: not installable ${JSON.stringify(bad)}`);
      t.note(`${path}: Chromium installability errors ${JSON.stringify(bad.map((e) => e.errorId))}`);
      await page.done();
    }
    const manifest = await (await fetch(L.base + "/manifest.webmanifest")).json();
    t.expect(manifest.display === "standalone" && manifest.name && manifest.start_url, "manifest fields");
    for (const i of manifest.icons) {
      const res = await fetch(L.base + i.src), meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
      t.expect(res.ok && `${meta.width}x${meta.height}` === i.sizes, `icon ${i.src}`);
    }
    const page = await phone(null, "iphone-390"); await page.go("/auth/sign-in");
    const apple = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href", { timeout: 1000 }).catch(() => null);
    t.expect(apple, "no apple-touch-icon: older iPhones show a screenshot instead of the icon");
    if (apple) t.expect((await fetch(new URL(apple, L.base))).ok, "apple-touch-icon missing");
    await page.done();
  },
  async MB02(t) { // sign in by typing, reload, reopen, sign out
    const { site } = await L.team("Mobile"), who = await L.person(site, "student");
    const page = await phone(null, "iphone-390"); await page.go("/student");
    t.expect(page.url().endsWith("/auth/sign-in"), "opening the app signed out leads to sign-in");
    await t.shot(page, "sign-in"); const a = await audit(page); t.expect(a.overflow <= 0 && !a.zoom.length, "sign-in layout " + JSON.stringify(a));
    await page.getByLabel("Email").fill(who.email); await page.getByLabel("Password", { exact: true }).fill(who.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).tap(); await page.waitForURL("**/student");
    const cookies = await page.context().cookies(), auth = cookies.filter((c) => c.name.includes("auth-token"));
    const days = Math.min(...auth.map((c) => (c.expires - Date.now() / 1000) / 86400));
    t.note(`session cookie lasts ${Math.round(days)} days`); t.expect(auth.length && days > 30, "session cookie does not survive closing the app");
    const state = await page.context().storageState(); await page.done();
    const again = await phone(null, "iphone-390", { storageState: state }); await again.go("/student");
    t.expect(again.url().endsWith("/student"), "reopening kept the session");
    await again.go("/student/profile"); await again.getByRole("button", { name: "Sign out" }).tap(); await again.waitForURL("**/auth/sign-in");
    await again.go("/student"); t.expect(again.url().endsWith("/auth/sign-in"), "signed out stays signed out");
    await again.done();
  },
  async MB03(t) { // an expired access token is refreshed, as after an hour in a pocket
    const { site } = await L.team("Mobile"), who = await L.person(site, "student");
    const raw = [...who.jar].map(([, v]) => v).join(""), session = JSON.parse(Buffer.from(raw.replace(/^base64-/, ""), "base64url"));
    const old = { ...session, expires_at: Math.floor(Date.now() / 1000) - 60 }, name = [...who.jar.keys()][0].replace(/\.\d+$/, "");
    const value = "base64-" + Buffer.from(JSON.stringify(old)).toString("base64url");
    who.jar.clear(); if (value.length < 3180) who.jar.set(name, value); else for (let i = 0; i * 3180 < value.length; i++) who.jar.set(`${name}.${i}`, value.slice(i * 3180, (i + 1) * 3180));
    const page = await phone(who); await page.go("/student");
    t.expect(page.url().endsWith("/student"), "still signed in after the token expired");
    const now = (await page.context().cookies()).filter((c) => c.name.startsWith(name)).map((c) => c.value).join("");
    t.expect(now && now !== value, "a fresh token was stored"); await page.reload(); t.expect(page.url().endsWith("/student"), "and again after a reload");
    await page.done();
  },
  async MB04(t) { // every student and staff page at every size
    const T = await L.team("Mobile"), m = await L.claimed(T.s1, [T.ana]), dep = await L.deposit(T.s1), open = await L.matched(T.s1, [T.ben]);
    const jobs = [];
    for (const size of Object.keys(SIZES)) for (const [role, who, ids] of [["student", T.ben, { report: open.cases[0].report }], ["staff", T.s1, { claim: m.cases[0].claim, deposit: dep.id }]]) jobs.push([size, role, who, ids]);
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let j; (j = jobs.shift());) {
        const [size, role, who, ids] = j, page = await phone(who, size);
        for (const path of pages[role](ids)) {
          await page.go(path); await page.getByText("Loading…").first().waitFor({ state: "hidden" }).catch(() => t.expect(false, `${size} ${path} kept loading`));
          const a = await audit(page); layout.push({ size, path: path.replace(/[0-9a-f-]{36}/, ":id"), ...a });
          t.expect(a.overflow <= 0 && !a.cut.length, `${size} ${path.replace(/[0-9a-f-]{36}/, ":id")} overflows ${a.overflow}px ${a.cut.slice(0, 3)}`);
          t.expect(!a.zoom.length, `${size} ${path} small input text`);
          if (["small-320", "iphone-390"].includes(size)) await page.screenshot({ path: `${L.out}/screens/MB04-${size}-${path.replace(/[0-9a-f-]{36}/, "id").replace(/\//g, "_")}.png`, fullPage: true });
        }
        t.expect(!page.errors.length, `${size} ${role} script errors ${page.errors.slice(0, 2)}`);
        await page.done();
      }
    }));
  },
  async MB05(t) { // popup fits and closes at the smallest sizes
    const { ana } = await L.team("Mobile");
    for (const size of ["small-320", "landscape-740", "iphone-390"]) {
      const page = await phone(ana, size); await page.addInitScript(() => { sessionStorage.setItem("cf-popup-test", "1"); localStorage.removeItem("cf-prepared-seen"); });
      await page.go("/student"); const box = page.locator("dialog[open]"); await box.waitFor(); await t.shot(page, size);
      const { width, height } = page.viewportSize(), b = await box.boundingBox();
      if (b.y < 0 || b.y + b.height > height) t.note(`${size}: popup is ${Math.round(b.height)}px tall in a ${height}px screen`);
      t.expect(b.x >= 0 && b.x + b.width <= width, `${size}: popup wider than the screen`);
      await page.getByRole("button", { name: "Continue to CampusFound" }).tap({ timeout: 3000 }).catch(() => t.expect(false, `${size}: "Continue to CampusFound" can't be reached`));
      await page.done();
    }
  },
  async MB06(t) { // the whole journey by touch: report, match, claim, pass, handover, returned
    const T = await L.team("Mobile"), text = L.unique("Folding headphones"); await L.register(T.s1, "electronics", text);
    const page = await phone(T.ana, "android-360"); await fillReport(page, text); await page.getByRole("button", { name: "Create my tag" }).tap();
    await page.waitForURL(/reports\/[0-9a-f-]{36}$/); const id = page.url().split("/").pop();
    await page.getByRole("link", { name: "Find possible matches" }).tap(); await page.getByRole("button", { name: "Find possible matches" }).tap();
    await page.getByRole("link", { name: "This looks like mine" }).first().tap();
    const proof = L.proof(); await page.getByLabel("Something only you know").fill(proof.details); await page.getByLabel("Where and when").fill(proof.context); await page.getByLabel("How you can show").fill(proof.provenance);
    await page.getByRole("button", { name: "Send to the campus desk" }).tap(); await page.getByRole("heading", { name: "The desk is checking" }).waitFor(); await t.shot(page, "review");
    const claim = (await L.admin.from("claims").select("id").eq("report_id", id).single()).data.id;
    for (const [who, action] of [[T.s1, "verify"], [T.s2, "approve"]]) { const r = await L.act(who, claim, action, { checks: L.ALL }); t.expect(r.status === 200, `${action} ${r.status}`); }
    await page.go(`/student/reports/${id}`); await page.getByRole("link", { name: "Open pickup pass" }).tap(); await page.getByRole("button", { name: "Make my pickup pass" }).tap();
    await page.locator(".qr svg").waitFor(); const code = readQr(await qrShot(page)); t.expect(/^[0-9a-f]{64}$/.test(code ?? ""), "the QR in the screenshot can be read");
    if (code) { L.secret(code); const r = await L.redeem(T.s1, code); t.expect(r.status === 200, `handover ${r.status}`); await page.getByText("Pass used").waitFor({ timeout: 12000 }).catch(() => t.expect(false, "the phone didn't notice the handover")); await t.shot(page, "returned"); }
    t.expect(!page.errors.length, "script errors " + page.errors); await page.done();
  },
  async MB07(t) { // QR at every size: whole, visible without scrolling, readable also when small and blurred
    const T = await L.team("Mobile"), a = await L.approved(T);
    for (const size of Object.keys(SIZES)) {
      const page = await phone(T.ana, size); await page.go(`/student/reports/${a.report}/pickup`); await page.getByRole("button", { name: /Make/ }).tap();
      const svg = page.locator(".qr svg"); await svg.waitFor(); const box = await svg.boundingBox(), { height } = page.viewportSize(), tabs = await page.locator(".tabs").boundingBox();
      const seen = Math.max(0, Math.min(box.y + box.height, tabs.y) - Math.max(box.y, 0)) / box.height;
      const shot = await qrShot(page), exact = readQr(shot);
      const far = readQr(await sharp(shot).resize(180).blur(0.8).png().toBuffer()); // the whole code only 180 camera pixels wide, slightly out of focus
      t.expect(exact, `${size}: QR can't be read`); t.expect(far, `${size}: QR can't be read when smaller and blurred`);
      t.note(`${size}: QR ${Math.round(box.width)}px, ${Math.round(seen * 100)}% visible before scrolling (screen ${height}px)`);
      t.expect(seen > 0.99 || size === "landscape-740", `${size}: the QR is partly off screen when the pass appears`);
      await page.locator("summary").tap(); const o = await audit(page); t.expect(o.overflow <= 0 && !o.cut.length, `${size}: typed code overflows`);
      await page.screenshot({ path: `${L.out}/screens/MB07-${size}.png`, mask: [svg, page.locator(".pass-code")] });
      await page.done();
    }
  },
  async MB08(t) { // photo search by phone: gallery and camera paths, big and rotated photos, contradiction
    if (process.env.CF_AI_MATCHING !== "on") return t.blocked("AI stand-in is off");
    const T = await L.team("Mobile"), m = await L.matched(T.s1, [T.ana], "electronics");
    const desk = await (await photo(900, 600)).buffer; const up = await L.api(T.s1, `/api/inventory/${m.item.id}/images${T.site.q}`, desk, { headers: { "content-type": "image/jpeg" } }); t.expect(up.status === 201, "desk photo " + up.status);
    const mine = await L.report(T.ben, "electronics", m.text), page = await phone(T.ben); await page.go(`/student/reports/${mine.id}/matches`);
    await page.getByRole("button", { name: "Find possible matches" }).waitFor(); const inputs = await page.locator("input[type=file]").evaluateAll((all) => all.map((e) => ({ accept: e.accept, capture: e.getAttribute("capture") })));
    t.note("photo inputs " + JSON.stringify(inputs));
    t.expect(inputs.some((i) => i.capture), "no way to open the camera on Android 14 and later"); t.expect(inputs.some((i) => !i.capture), "no way to choose from the gallery");
    await t.shot(page, "choose");
    const gallery = page.locator("input[type=file]:not([capture])");
    // 12 megapixels, stored sideways with a rotation flag, as iPhones do. Upright it is wide, like the desk's.
    await gallery.setInputFiles(await photo(3024, 4032, (x) => x.withMetadata({ orientation: 6 })));
    const sent = page.waitForRequest((r) => r.method() === "POST" && r.url().includes("/matches")); await page.getByRole("button", { name: "Find possible matches" }).tap();
    const body = (await sent).postDataBuffer(); if (!body) t.note("photo size not visible to the test"); else { const meta = await sharp(body).metadata(); t.note(`12 MP photo sent as ${meta.width}x${meta.height}, ${Math.round(body.length / 1024)} KB`); t.expect(meta.width > meta.height && !meta.exif, "rotation applied and hidden data removed"); }
    await page.getByRole("heading", { name: "could be yours" }).waitFor(); t.expect(await page.getByText("AI compared descriptions and photos").count(), "compared with photos"); await t.shot(page, "match");
    await page.getByRole("button", { name: "None of these are mine" }).tap();
    const second = page.locator("input[type=file][capture]"); await ((await second.count()) ? second : gallery).setInputFiles(await photo(600, 900));
    await page.getByRole("button", { name: "Search again" }).tap(); await page.getByRole("heading", { name: "No match yet" }).waitFor(); await page.getByText("Looking…").waitFor({ state: "hidden" });
    t.expect(!(await L.admin.from("match_candidates").select("id", { count: "exact" }).eq("report_id", mine.id)).data.length, "the contradicting photo left no suggestion");
    await page.done();
    // A file that isn't a readable photo
    const other = await L.report(T.ana, "electronics", L.unique("Gadget")), p2 = await phone(T.ana); await p2.go(`/student/reports/${other.id}/matches`);
    await p2.locator("input[type=file]:not([capture])").setInputFiles({ name: "x.heic", mimeType: "image/heic", buffer: Buffer.from("not a photo") }); await p2.getByRole("button", { name: "Find possible matches" }).tap();
    t.expect(await p2.getByText("We couldn’t read this photo").waitFor().then(() => true, () => false), "an unreadable photo is explained"); await p2.done();
  },
  async MB09(t) { // staff on a phone: drop-off with a camera photo, then claims and handover
    const T = await L.team("Mobile"), page = await phone(T.s1, "iphone-390"); await page.go("/staff/dropoff"); await t.shot(page, "dropoff");
    const inputs = await page.locator("input[type=file]").evaluateAll((all) => all.map((e) => e.getAttribute("capture"))); t.note("staff photo inputs " + JSON.stringify(inputs));
    t.expect(inputs.includes(null) , "staff can't choose an existing photo on a phone");
    await page.go("/staff/handover"); t.expect(await page.getByLabel("Pickup code").isVisible(), "typed code box");
    const a = await L.approved(T), code = await L.pass(T.ana, a.claim); await page.getByLabel("Pickup code").fill(code.match(/.{4}/g).join(" ")); await page.getByRole("button", { name: "Check the code" }).tap();
    t.expect(await page.getByText("Collecting:").waitFor().then(() => true, () => false), "the item and the account show before anything changes"); await page.getByLabel("I checked this").check(); await page.getByRole("button", { name: "Confirm handover" }).tap();
    t.expect(await page.getByText("was returned").waitFor().then(() => true, () => false), "handover by typed code"); await t.shot(page, "handover");
    t.note("BarcodeDetector here: " + await page.evaluate(() => "BarcodeDetector" in globalThis)); await page.done();
  },
  async MB10(t) { // slow phone network
    const T = await L.team("Mobile"), page = await phone(T.ana), cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable"); await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 400, downloadThroughput: 50_000, uploadThroughput: 25_000 });
    page.setDefaultTimeout(60_000); let start = Date.now(); await page.go("/student"); await page.getByText("When you report something").waitFor(); t.note(`first open on 400 kbps, 400 ms: ${((Date.now() - start) / 1000).toFixed(1)} s`);
    start = Date.now(); await page.reload(); await page.getByText("When you report something").waitFor(); t.note(`second open ${((Date.now() - start) / 1000).toFixed(1)} s`);
    await fillReport(page, L.unique("Slow gadget")); const button = page.getByRole("button", { name: /tag/ }); await button.dblclick(); await page.waitForURL(/reports\/[0-9a-f-]{36}$/);
    t.expect((await L.countOf("lost_reports", "owner_id", T.ana.id)) === 1, "a double tap on a slow network made one report"); await page.done();
  },
  async MB11(t) { // connection lost: nothing false, typed text kept, recovers
    const T = await L.team("Mobile"), page = await phone(T.ana), ctx = page.context(), text = L.unique("Offline gadget"); await fillReport(page, text);
    await ctx.setOffline(true); await page.getByRole("button", { name: "Create my tag" }).tap(); await page.getByRole("alert").filter({ hasText: "It won’t be saved twice" }).waitFor(); await t.shot(page, "offline-report");
    t.expect((await page.getByLabel("What is it?").inputValue()) === text, "the typed text is kept"); t.expect((await L.countOf("lost_reports", "owner_id", T.ana.id)) === 0, "nothing saved");
    await ctx.setOffline(false); await page.getByRole("button", { name: "Create my tag" }).tap(); await page.waitForURL(/reports\/[0-9a-f-]{36}$/); t.expect((await L.countOf("lost_reports", "owner_id", T.ana.id)) === 1, "sent once back online");
    // moving between pages without a connection
    await page.go("/student"); await page.getByRole("heading", { name: "Your recovery tag" }).waitFor(); await ctx.setOffline(true); await page.getByRole("link", { name: "Profile" }).tap(); await L.delay(2500);
    const where = page.url(), body = (await page.locator("body").innerText().catch(() => "")).slice(0, 160); t.note(`tapping a tab offline: ${where.replace(L.base, "")} "${body.replace(/\s+/g, " ")}"`); await t.shot(page, "offline-tab").catch(() => {});
    t.expect(!where.startsWith("chrome-error") && body.includes("offline"), "tapping a tab offline replaces the app with a browser error page"); await ctx.setOffline(false); await page.done();
    // losing the connection while a page refreshes in the background
    const q = await phone(T.ana); await q.go("/student/reports"); await q.getByText(text).waitFor(); await q.context().setOffline(true); await q.evaluate(() => window.dispatchEvent(new Event("focus"))); await q.getByRole("alert").filter({ hasText: "reach CampusFound" }).waitFor().catch(() => {});
    t.expect(await q.getByText(text).isVisible(), "a failed background refresh takes away the list already on screen"); await t.shot(q, "offline-refresh");
    await q.context().setOffline(false); await q.getByRole("button", { name: "Try again" }).tap().catch(() => {}); t.expect(await q.getByText(text).waitFor().then(() => true, () => false), "comes back by itself or with Try again"); await q.done();
  },
  async MB12(t) { // the answer is lost after the server saved it, and a server that never answers
    const T = await L.team("Mobile"), page = await phone(T.ana); await fillReport(page, L.unique("Lost answer"));
    await page.route("**/api/reports", async (r) => { if (r.request().method() !== "POST") return r.continue(); await r.fetch(); await r.abort("connectionreset"); }); await page.getByRole("button", { name: "Create my tag" }).tap();
    await page.getByText("It won’t be saved twice").waitFor(); t.expect(!page.url().match(/[0-9a-f-]{36}$/), "no false success"); await page.done();
    const p2 = await phone(T.ben); await fillReport(p2, L.unique("Hanging")); await p2.route("**/api/reports", (r) => (r.request().method() === "POST" ? undefined : r.continue())); await p2.getByRole("button", { name: "Create my tag" }).tap();
    const gaveUp = await p2.getByRole("alert").filter({ hasText: "It won’t be saved twice" }).waitFor({ timeout: 40_000 }).then(() => true, () => false); t.expect(gaveUp, "a server that never answers leaves \"Creating your tag…\" for over 40 s with no message"); await p2.done();
  },
  async MB13(t) { // the pass survives losing the connection and locking the phone
    const T = await L.team("Mobile"), a = await L.approved(T), page = await phone(T.ana); await page.go(`/student/reports/${a.report}/pickup`); await page.getByRole("button", { name: /Make/ }).tap(); await page.locator(".qr svg").waitFor();
    await page.context().setOffline(true); await L.delay(6500); t.expect(await page.locator(".qr svg").isVisible(), "the pass stays on screen offline"); await t.shot(page, "offline-pass", [page.locator(".qr")]);
    t.expect(!(await page.locator(".tag-name").innerText()).includes("Your item"), "offline, the item's name disappears from the pass");
    const code = readQr(await qrShot(page)); await page.context().setOffline(false); L.secret(code); t.expect((await L.redeem(T.s1, code)).status === 200, "and still works at the desk"); t.expect(await page.getByText("Pass used").waitFor({ timeout: 12_000 }).then(() => true, () => false), "and shows Returned once back online"); await page.done();
  },
  async MB15(t) { // photo storage is refused or down: staff get the true reason. Uses a stand-in answer, not a stopped service
    const T = await L.team("Mobile"), page = await phone(T.s1), dep = await L.deposit(T.s1); await page.route("**/images?*", (r) => (r.request().method() === "POST" ? r.fulfill({ status: 503, json: { data: null, error: { code: "NOT_CONFIGURED", message: "Photos are unavailable" } } }) : r.continue()));
    await page.go(`/staff/dropoff/${dep.id}`); await page.getByLabel("Take a photo").setInputFiles(await photo(600, 400)); await t.shot(page, "added"); await page.getByRole("button", { name: "Add photo" }).tap(); t.expect(await page.getByText("Photos can’t be saved right now").waitFor().then(() => true, () => false), "says photos can't be saved");
    await page.unroute("**/images?*"); await page.getByRole("button", { name: "Add photo" }).tap(); await page.getByAltText("Photo 1 of the item").waitFor(); t.expect(await page.getByText("Photo added").waitFor({ state: "hidden" }).then(() => true, () => false), "the choice clears after sending");
    await page.getByLabel("Choose a photo").setInputFiles(await photo(600, 400)); await page.getByRole("button", { name: "Remove photo" }).tap(); t.expect(await page.locator("input[type=file]").evaluateAll((all) => all.every((e) => !e.files.length)), "Remove photo empties the choice"); await page.done();
  },
  async MB14(t) { // a photo that can't be sent keeps the choice
    if (process.env.CF_AI_MATCHING !== "on") return t.blocked("AI stand-in is off");
    const T = await L.team("Mobile"), r = await L.report(T.ana, "electronics", L.unique("Gadget")), page = await phone(T.ana); await page.go(`/student/reports/${r.id}/matches`);
    const input = page.locator("input[type=file]:not([capture])"); await input.setInputFiles(await photo(800, 600)); await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("focus"))); await L.delay(1500); // coming back from the camera fires this
    t.expect(await input.count() && await input.evaluate((e) => e.files.length) === 1, "coming back from the camera with a weak signal loses the chosen photo"); await t.shot(page, "after-camera"); await page.context().setOffline(false); await page.done();
  },
};

const git = (...args) => execFileSync("git", args).toString().trim();
const tested = process.env.CF_TESTED_COMMIT ?? git("rev-parse", "HEAD"), startedAt = new Date().toISOString();
if (git("diff", tested, "--stat", "--", "src", "public", "supabase", "package-lock.json")) throw new Error("The code differs from the commit under test");
await L.startApp();
const queue = Object.keys(cases).filter((id) => !only.length || only.includes(id));
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let id; (id = queue.shift());) {
    const failures = [], notes = []; let blocked = null; const start = Date.now();
    const t = { expect: (good, m) => { if (!good) failures.push(m); }, note: (m) => notes.push(m), blocked: (m) => { blocked = m; }, shot: (page, name, mask = []) => page.screenshot({ path: `${L.out}/screens/${id}-${name}.png`, mask }) };
    try { await cases[id](t); } catch (e) { failures.push("stopped: " + e.message.split("\n").slice(0, 3).join(" ")); }
    results[id] = { status: blocked ? "BLOCKED" : failures.length ? "FAIL" : "PASS", notes, failures: blocked ? [blocked] : failures, seconds: Math.round((Date.now() - start) / 1000) };
    console.log(id, results[id].status, results[id].seconds + "s", "\n   " + [...notes, ...failures.map((f) => "PROBLEM " + f)].join("\n   "));
  }
}));
await browser.close(); await L.stopApp();
L.save("layout.json", JSON.stringify(layout, null, 1));
mkdirSync("acceptance/results", { recursive: true });
writeFileSync(`acceptance/results/mobile-${startedAt.replace(/[:.]/g, "-")}-${tested.slice(0, 7)}.json`, JSON.stringify({ startedAt, testedCommit: tested, tester: "Claude (automated)", environment: "Chromium phone EMULATION, disposable local Supabase, Cohere stand-in. Not a physical phone.", results }, null, 1) + "\n");
process.exit(0);
