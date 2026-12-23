// Runs the photo search scenarios (scenarios-photo.mjs) against a disposable local database and the built app.
// Cohere is replaced by ai-stand-in.mjs, so this proves privacy and control flow, not how good live AI is.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";
import * as L from "./lib.mjs";
import { photoScenarios } from "./scenarios-photo.mjs";

const calls = L.out + "/ai-calls.log", read = () => existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").filter(Boolean) : [];
const reset = () => rmSync(calls, { force: true });
const git = (...args) => execFileSync("git", args).toString().trim(), tested = process.env.CF_TESTED_COMMIT ?? git("rev-parse", "HEAD");
if (git("diff", tested, "--stat", "--", "src", "supabase", "package-lock.json")) throw new Error("The code differs from the commit under test");
const fill = (background, format = "jpeg", exif) => { const s = sharp({ create: { width: 320, height: 240, channels: 3, background } }); return (exif ? s.withExif({ IFD0: { ImageDescription: exif } }) : s)[format]().toBuffer(); };
const RED = await fill("#c02020"), RED2 = await fill("#a03030"), BLUE = await fill("#2020c0"), GREEN = await fill("#00c000");
const send = (who, id, photo, { site = who?.site.id, headers = {} } = {}) => L.api(who, `/api/reports/${id}/matches?institutionId=${site}`, photo, { headers: { "content-type": "image/jpeg", ...headers } });
async function withPhoto(staff, text, photo = RED, category = "electronics") {
  const item = await L.register(staff, category, text), res = await L.api(staff, `/api/inventory/${item.id}/images${staff.site.q}`, photo, { headers: { "content-type": "image/jpeg" } });
  if (res.status !== 201) throw new Error("setup: photo " + res.text);
  const { data } = await L.admin.from("item_images").select("object_path").eq("found_item_id", item.id).single();
  return { ...item, path: data.object_path };
}
const sum = (r) => `${r.status} ${r.data?.state ?? r.error?.code} ${r.data?.method ?? ""}`.trim();
const storageReads = (path) => execFileSync("docker", ["logs", "--since", "120s", `supabase_kong_${process.env.CF_STACK ?? "sbproj"}`], { stdio: "pipe", maxBuffer: 1e8 }).toString().split(path).length - 1;

const cases = {
  S01: async (t) => {
    const a = await L.team("A"), b = await L.team("B"), text = L.unique("Folding gadget");
    const own = await withPhoto(a.s1, text), other = await withPhoto(b.s1, text), mine = await L.report(a.ana, "electronics", text), theirs = await L.report(b.ana, "electronics", text);
    const res = await send(a.ana, mine.id, RED2); t.note(`Own campus: ${sum(res)}`);
    t.expect(res.data?.method === "multimodal" && res.data.candidates.length === 1, "control: own campus item not matched by photo");
    t.expect(storageReads(own.path) > 0, "control: reading a photo does not show in the storage log");
    for (const [name, r] of [["other campus in the address", await send(a.ana, mine.id, RED2, { site: b.site.id })], ["other campus's report", await send(a.ana, theirs.id, RED2)], ["both", await send(a.ana, theirs.id, RED2, { site: b.site.id })]]) {
      t.note(`${name}: ${sum(r)}`); t.expect(!r.data?.candidates?.length, name + " gave a suggestion"); t.expect(r.status >= 400, name + " was not refused");
    }
    t.expect(storageReads(other.path) === 0, "a Campus B photo was read"); t.expect(!res.text.includes(other.id), "Campus B's item id was named");
    // A row of this campus's own item that points at the other campus's file, as if the table had been tampered with.
    const bad = await L.admin.from("item_images").update({ object_path: other.path }).eq("found_item_id", own.id);
    if (bad.error) t.note("The database itself refuses a photo path of another campus");
    else { const r = await send(a.ben, (await L.report(a.ben, "electronics", text)).id, RED2); t.note(`Tampered path: ${sum(r)}`); t.expect(storageReads(other.path) === 0, "a tampered path let the server read Campus B's photo"); t.expect(!r.data?.candidates?.length, "a tampered path still gave a suggestion"); }
  },
  S02: async (t) => { const a = await L.team(), text = L.unique("Folding gadget"), item = await withPhoto(a.s1, text), r = await L.report(a.ana, "electronics", text); reset(); const res = await send(a.ben, r.id, RED2); t.note(sum(res)); t.expect(res.status >= 400 && !res.data, "not refused"); t.expect(!read().length, "the AI was called"); t.expect(storageReads(item.path) === 0, "a desk photo was read"); },
  S03: async (t) => { const a = await L.team(), text = L.unique("Folding gadget"); await withPhoto(a.s1, text); const r = await L.report(a.ana, "electronics", text); reset(); const x = await send(null, r.id, RED2, { site: a.site.id }), y = await send(a.s1, r.id, RED2); t.note(`Signed out ${sum(x)}, staff ${sum(y)}`); t.expect(x.status === 401 && y.status === 403, "not refused"); t.expect(!read().length, "the AI was called"); },
  S04: async (t) => {
    const a = await L.team(), text = L.unique("Folding gadget"), item = await withPhoto(a.s1, text), r = await L.report(a.ana, "electronics", text), res = await send(a.ana, r.id, RED2);
    t.expect(res.data?.candidates?.length === 1, "control: no match, " + sum(res));
    const p = await L.view(a.ana, { phone: true }), seen = []; p.on("response", async (x) => { if (x.url().startsWith(L.base) && !x.url().includes("/_next/")) seen.push(await x.text().catch(() => "")); });
    for (const path of ["", "/matches", `/claim?item=${res.data.candidates[0].id}`]) { await p.go(`/student/reports/${r.id}${path}`); await p.waitForLoadState("networkidle"); seen.push(await p.content()); if (path === "/matches") { await t.shot(p); t.expect(await p.getByText("AI compared descriptions and photos.").count() === 1, "the page does not say photos were compared"); } }
    await p.done();
    const all = [res.text, ...seen].join("\n"); for (const [name, v] of [["photo path", item.path], ["storage address", "campusfound-items"], ["signed link", "token="], ["hidden detail", item.hidden], ["shelf", "Shelf Q7"], ["reference", /CF-[0-9A-F]{6}/]]) t.expect(!(v instanceof RegExp ? v.test(all) : all.includes(v)), name + " is visible to the student");
    t.note(`Searched ${seen.length + 1} answers and pages`);
  },
  S05: async (t) => {
    const a = await L.team(), text = L.unique("Folding gadget"), marker = "KEEPSAKE" + L.randomUUID().slice(0, 8); await withPhoto(a.s1, text); const r = await L.report(a.ana, "electronics", text);
    const files = () => Number(L.sql("select count(*) from storage.objects").text), before = files(), photo = await fill("#a03030", "jpeg", marker), res = await send(a.ana, r.id, photo), b64 = photo.toString("base64").slice(200, 260);
    t.expect(res.data?.method === "multimodal", "control: " + sum(res)); t.expect(files() === before, "a file was added to storage");
    const dump = execFileSync("docker", ["exec", `supabase_db_${process.env.CF_STACK ?? "sbproj"}`, "pg_dump", "-U", "postgres", "--data-only", "postgres"], { stdio: "pipe", maxBuffer: 1e9 }).toString();
    t.expect(dump.includes(r.id), "control: the dump misses the report"); t.expect(!dump.includes(marker) && !dump.includes(b64), "the photo is in the database"); t.expect(!L.readLog().includes(marker) && !L.readLog().includes(b64), "the photo is in the app's log");
    t.note(`${before} stored files before and after, ${Math.round(dump.length / 1000)} KB of database text searched`);
  },
  S06: async (t) => {
    const a = await L.team(), text = L.unique("Folding gadget"); await withPhoto(a.s1, text); const r = await L.report(a.ana, "electronics", text); reset();
    for (const [name, body] of [["text", Buffer.from("not a photo at all")], ["SVG", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")], ["empty", Buffer.alloc(0)], ["over 4 MB", Buffer.concat([RED2, Buffer.alloc(4 * 1024 * 1024)])]]) { const x = await send(a.ana, r.id, body); t.note(`${name}: ${sum(x)}`); t.expect(x.status >= 400 && x.status < 500 && !!x.error?.message, name + " did not get a clear refusal"); }
    t.expect(!read().length, "the AI was called");
  },
  S07: async (t) => {
    const text = L.unique("Folding gadget");
    for (const [name, photo, prepare] of [["student's photo is broken", Buffer.concat([RED2.subarray(0, 40), Buffer.alloc(2000, 7)])], ["provider over its limit", GREEN], ["desk photo is gone", RED2, async (item) => { const gone = await L.admin.storage.from("campusfound-items").remove([item.path]); if (gone.error) throw new Error("setup: " + gone.error.message); }]]) {
      const a = await L.team(), item = await withPhoto(a.s1, text); await prepare?.(item); const r = await L.report(a.ana, "electronics", text), x = await send(a.ana, r.id, photo), stored = await L.api(a.ana, `/api/reports/${r.id}/matches${a.site.q}`);
      t.note(`${name}: ${sum(x)}`); t.expect(!x.data?.candidates?.length && !stored.data?.length, `${name}: something was suggested`); t.expect(!!x.error?.message, `${name}: no reason given`);
      const again = await L.search(a.ana, r.id); t.expect(again.candidates.length === 1, `${name}: searching without a photo did not work`);
    }
    const a = await L.team(); await withPhoto(a.s1, text); const r = await L.report(a.ana, "electronics", text), p = await L.view(a.ana, { phone: true });
    await p.go(`/student/reports/${r.id}/matches`); await p.getByLabel(/Photo of your item/).setInputFiles({ name: "mine.jpg", mimeType: "image/jpeg", buffer: GREEN }); await p.getByRole("button", { name: "Find possible matches" }).click();
    await p.getByText("We couldn’t compare your photo").waitFor(); await t.shot(p); t.note("The page explains it"); await p.done();
  },
  S08: async (t) => {
    const a = await L.team(), text = L.unique("Folding gadget"); await withPhoto(a.s1, text); const mine = await L.report(a.ana, "electronics", text), other = await L.report(a.ben, "electronics", text), got = [];
    for (let i = 0; i < 6; i++) got.push((await send(a.ana, mine.id, RED2)).status);
    const x = await send(a.ben, other.id, RED2); t.note(`Six quick searches: ${got.join(", ")}. The other student: ${sum(x)}`); t.expect(got.includes(429), "the first student was never slowed"); t.expect(x.data?.method === "multimodal" || !!x.error?.message, "the other student got neither a result nor a message");
  },
  S09: async (t) => {
    const a = await L.team(), text = L.unique("Folding gadget"), item = await withPhoto(a.s1, text), r = await L.report(a.ana, "electronics", text); reset(); await L.stopApp(); await L.startApp({ ...on, CF_AI_MATCHING: "" });
    const x = await send(a.ana, r.id, RED2), p = await L.view(a.ana); await p.go(`/student/reports/${r.id}/matches`); await p.getByRole("button", { name: "Find possible matches" }).waitFor(); t.expect(await p.getByLabel(/Photo of your item/).count() === 0, "the page offers a photo"); await p.done();
    const plain = await L.search(a.ana, r.id); t.note(`Photo: ${sum(x)}. Without: ${plain.state} ${plain.method}`); t.expect(x.status >= 400 && !read().length, "a photo was sent out"); t.expect(storageReads(item.path) === 0, "a desk photo was read"); t.expect(plain.method === "rules_only" && plain.candidates.length === 1, "rules matching did not work");
    await L.stopApp(); await L.startApp(on);
  },
  // Same steps as S10 with the stand-in, to show that the app acts on a contradiction. It is not a live AI result.
  "S10-stand-in": async (t) => {
    const a = await L.team(), text = L.unique("Folding gadget"); await withPhoto(a.s1, text); const one = await L.report(a.ana, "electronics", text), two = await L.report(a.ben, "electronics", text), same = await send(a.ana, one.id, RED2), clash = await send(a.ben, two.id, BLUE);
    t.note(`Same: ${sum(same)}. Different: ${sum(clash)}`); t.expect(same.data?.method === "multimodal" && same.data.candidates.length === 1, "same photo not matched"); t.expect(clash.data?.state === "no_match" && !clash.data.candidates.length, "contradicting photo not refused");
  },
  // Extra to R14, which uses a real mouse: three submits in the very same instant.
  "R14-same-instant": async (t) => {
    const a = await L.team(), p = await L.view(a.s1); await p.go("/staff/dropoff"); await p.locator("label.field").filter({ hasText: /^Type/ }).locator("select").selectOption("electronics"); await p.locator("label.field").filter({ hasText: /^Desk/ }).locator("select").selectOption(a.site.desk);
    await p.getByLabel("I am holding this item.").check(); await p.getByRole("button", { name: "Receive item" }).evaluate((b) => { b.click(); b.click(); b.click(); }); await p.getByText(/CF-[0-9A-F]{6}/).first().waitFor(); await L.delay(2500);
    const n = await L.countOf("found_items", "institution_id", a.site.id); t.note(`Items created: ${n}`); t.expect(n === 1, `${n} items were created`); await p.done();
  },
};
const on = { CF_AI_MATCHING: "on", COHERE_API_KEY: "stand-in", OPENAI_API_KEY: "", SUPABASE_SERVICE_ROLE_KEY: L.service, CF_AI_CALLS: calls, NODE_OPTIONS: `--import ${resolve("acceptance/ai-stand-in.mjs")}` };
const only = process.argv.slice(2), results = {}, startedAt = new Date().toISOString();
await L.startApp(on); await L.openBrowser();
for (const [id, fn] of Object.entries(cases)) {
  if (only.length && !only.includes(id)) continue;
  const failures = [], notes = [], screens = [], start = Date.now();
  try { await fn({ expect: (good, why) => { if (!good) failures.push(why); }, note: (x) => notes.push(x), shot: async (page) => { await page.screenshot({ path: `${L.out}/screens/${id}.png` }); screens.push(id + ".png"); } }); } catch (e) { failures.push("stopped: " + String(e.message).split("\n")[0]); }
  results[id] = { status: failures.length ? "FAIL" : "PASS", title: photoScenarios.find((s) => s.id === id)?.title, actual: [...notes, ...failures.map((f) => "Problem: " + f)].join(". "), failures, screens, seconds: Math.round((Date.now() - start) / 100) / 10 };
  console.log(id, results[id].status, results[id].actual);
}
const log = L.readLog(), leaked = [L.service, ...L.secrets].filter((v) => log.includes(v)).length; console.log(`App log: ${log.length} characters, ${leaked} secrets`);
await L.closeBrowser(); await L.stopApp();
mkdirSync("acceptance/results", { recursive: true });
const file = `acceptance/results/${startedAt.replace(/[:.]/g, "-")}-${tested.slice(0, 7)}-photo.json`;
writeFileSync(file, JSON.stringify({ startedAt, finishedAt: new Date().toISOString(), testedCommit: tested, suiteCommit: process.env.CF_SUITE_COMMIT ?? git("rev-parse", "HEAD"), tester: "Claude (automated)", environment: "Disposable local Supabase, production build, Chromium, stand-in for Cohere (no live AI)", scope: only.length ? only : "all", secretsInAppLog: leaked, results }, null, 1) + "\n");
console.log(file); process.exit(0);
