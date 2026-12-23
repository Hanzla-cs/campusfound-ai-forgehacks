// Key student pages in WebKitGTK, which shares its engine with Safari. NOT Safari and NOT an iPhone: no iOS camera, home screen or Safari toolbar.
// Same disposable stack as mobile.mjs. Linux: apt install webkit2gtk-driver, then xvfb-run -a node acceptance/webkit.mjs
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import sharp from "sharp";
import * as L from "./lib.mjs";

const jsQR = createRequire((process.env.CF_TOOLS ?? process.cwd()) + "/x.js")("jsqr"), qr = jsQR.default ?? jsQR;
const port = 4445, driver = spawn("WebKitWebDriver", [`--port=${port}`], { stdio: "ignore" });
const call = async (method, path, body) => { const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, body: body && JSON.stringify(body) }), { value } = await r.json(); if (value?.error) throw new Error(`${value.error}: ${value.message}`); return value; };
await L.waitFor(async () => (await call("GET", "/status")).ready, 10);
await L.startApp();
const KEY = "element-6066-11e4-a52e-4f735466cecf", results = [];
const check = (name, good, note = "") => { results.push({ name, status: good ? "PASS" : "FAIL", note: String(note) }); console.log(good ? "PASS" : "FAIL", name, note); };
async function open(who, width = 390, height = 760) {
  const s = await call("POST", "/session", { capabilities: { alwaysMatch: { "webkitgtk:browserOptions": { binary: "/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser", args: ["--automation"] } } } }), at = `/session/${s.sessionId}`;
  const js = (script, ...args) => call("POST", at + "/execute/sync", { script, args });
  const find = (xpath) => call("POST", at + "/element", { using: "xpath", value: xpath }).then((e) => e[KEY]);
  const p = {
    s, js, find, go: (path) => call("POST", at + "/url", { url: L.base + path }), url: () => call("GET", at + "/url"),
    wait: (text, secs = 10) => L.waitFor(() => js("return document.body.innerText.includes(arguments[0])", text), secs),
    async click(xpath) { const id = await find(xpath); await js("arguments[0].scrollIntoView({block:'center'})", { [KEY]: id }); await call("POST", `${at}/element/${id}/click`, {}); },
    type: async (xpath, text) => call("POST", `${at}/element/${await find(xpath)}/value`, { text }),
    shot: async (name) => { const b = Buffer.from(await call("GET", at + "/screenshot"), "base64"); writeFileSync(`${L.out}/screens/webkit-${name}.png`, b); return b; },
    done: () => call("DELETE", at),
  };
  await call("POST", at + "/window/rect", { width, height }); await p.go("/auth/sign-in");
  await js("localStorage.setItem('cf-prepared-seen','1')");
  await p.type("//input[@id='email']", who.email); await p.type("//input[@id='password']", who.password); await p.click("//button[text()='Sign in securely']");
  if (!(await L.waitFor(async () => (await p.url()).endsWith("/student"), 10))) throw new Error("could not sign in");
  return p;
}
try {
  const T = await L.team("WebKit"), m = await L.matched(T.s1, [T.ana], "electronics"), desk = await sharp({ create: { width: 900, height: 600, channels: 3, background: "#7a5230" } }).jpeg().toBuffer();
  await L.api(T.s1, `/api/inventory/${m.item.id}/images${T.site.q}`, desk, { headers: { "content-type": "image/jpeg" } });
  const mine = await L.report(T.ben, "electronics", m.text); let p = await open(T.ben); check("sign in by typing", true);
  console.log(p.s.capabilities.browserName, p.s.capabilities.browserVersion, await p.js("return navigator.userAgent + ' inner ' + innerWidth"));
  await p.go("/student"); check("session survives a reload", await p.wait("Lost or found something on campus?") && (await p.url()).endsWith("/student"));
  for (const path of ["/student", "/student/report/lost", "/student/reports", `/student/reports/${mine.id}`, `/student/reports/${mine.id}/matches`, "/student/activity", "/student/profile"]) { await p.go(path); await L.waitFor(() => p.js("return !document.body.innerText.includes('Loading…')"), 10); const [over, w] = await p.js("return [document.documentElement.scrollWidth - document.documentElement.clientWidth, innerWidth]"); check(`layout ${path.replace(mine.id, ":id")}`, over <= 0 && (await p.url()).endsWith(path), `${w}px wide`); await p.shot(path.replace(mine.id, "id").replace(/\//g, "_")); }
  // An iPhone photo: 12 MP, stored sideways with a rotation flag. Upright it is wide.
  const file = `${L.out}/sideways.jpg`; await sharp({ create: { width: 3024, height: 4032, channels: 3, background: "#7a5230" } }).withMetadata({ orientation: 6 }).jpeg().toFile(file);
  await p.go(`/student/reports/${mine.id}/matches`); await p.wait("Find possible matches");
  await p.js("const f = window.fetch; window.fetch = (u, i) => { if (i && i.body instanceof Blob) createImageBitmap(i.body).then(b => { window.sent = b.width + 'x' + b.height + ' ' + Math.round(i.body.size / 1024) + ' KB' }); return f(u, i); }");
  await p.type("//label[contains(.,'Choose a photo')]/input", file); check("photo chosen", await p.wait("Photo added")); await p.click("//button[contains(.,'Find possible matches')]");
  check("photo search answers", await p.wait("AI compared descriptions and photos", 20)); const sent = await p.js("return window.sent"); check("photo turned upright and made small", /^1600x1200 /.test(sent), sent); await p.shot("match"); await p.done();
  const a = await L.approved(T); p = await open(T.ana, 390, 660); await p.go(`/student/reports/${a.report}/pickup`); await p.wait("Make my pickup pass"); await p.click("//button[contains(.,'Make my pickup pass')]"); await p.wait("Show this at the desk"); await L.delay(500);
  const png = await p.shot("pass"), { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true }), code = qr(new Uint8ClampedArray(data), info.width, info.height)?.data;
  writeFileSync(`${L.out}/screens/webkit-pass.png`, await sharp(png).blur(12).png().toBuffer()); // the code must not be kept
  check("pickup QR is on screen and readable", /^[0-9a-f]{64}$/.test(code ?? "")); check("the scanned code completes the handover", code && (await L.redeem(T.s1, code)).status === 200); check("the phone shows Returned", await p.wait("Pass used", 12)); await p.done();
} catch (e) { check("run", false, e.message); }
driver.kill(); await L.stopApp(); writeFileSync(`${L.out}/webkit.json`, JSON.stringify(results, null, 1)); process.exit(0);
