// Runs the acceptance scenarios against a disposable local database and the built app.
//   node --import tsx acceptance/run.mjs            all scenarios
//   node --import tsx acceptance/run.mjs M03 X05    only these (a retest)
// Every run is written to its own file. Earlier results are never changed.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { cases as a } from "./cases-a.mjs";
import { cases as b, serial } from "./cases-b.mjs";
import * as L from "./lib.mjs";
import { corrections, correctionCases } from "./corrections.mjs";
import { sessionScenarios, sessionCases } from "./cases-session.mjs";
import { changedExpectations, scenarios as frozen } from "./scenarios.mjs";

const scenarios = [...frozen, ...corrections, ...sessionScenarios];
const only = process.argv.slice(2), wanted = scenarios.filter((s) => !only.length || only.includes(s.id)), results = {};
const git = (...args) => execFileSync("git", args).toString().trim();
const tested = process.env.CF_TESTED_COMMIT ?? git("rev-parse", "HEAD");
if (git("diff", tested, "--stat", "--", "src", "supabase", "package-lock.json")) throw new Error("The code differs from the commit under test");

async function run({ id }, fn) {
  const failures = [], notes = [], screens = [], start = Date.now(); let blocked = null;
  const t = {
    expect: (good, message) => { if (!good) failures.push(message); }, note: (text) => notes.push(text), blocked: (why) => { blocked = why; },
    shot: async (page, name = "", mask = []) => { const file = `${id}${name && "-" + name}${screens.some((s) => s.startsWith(id + (name && "-" + name) + ".")) ? "-" + screens.length : ""}.png`; await page.screenshot({ path: `${L.out}/screens/${file}`, mask }); screens.push(file); },
  };
  try { await fn(t); } catch (e) { failures.push(`${String(e.message).startsWith("setup:") ? "" : "stopped: "}${String(e.message).split("\n")[0]}`); }
  results[id] = { status: blocked ? "BLOCKED" : failures.length ? "FAIL" : "PASS", actual: blocked ?? [...notes, ...failures.map((f) => "Problem: " + f)].join(". "), failures, screens, seconds: Math.round((Date.now() - start) / 100) / 10 };
  console.log(id, results[id].status, `${results[id].seconds}s`, results[id].actual.slice(0, 260));
}
const startedAt = new Date().toISOString();
await L.startApp(); await L.openBrowser();
const cases = { ...a, ...b, ...correctionCases, ...sessionCases }, queue = wanted.filter((s) => cases[s.id]);
queue.sort((p, q) => (q.id === "X05") - (p.id === "X05"));
await Promise.all(Array.from({ length: 4 }, async () => { for (let s; (s = queue.shift());) await run(s, cases[s.id]); }));
for (const id of ["F01", "F02", "F03", "F04", "F05", "X08"]) { const s = wanted.find((w) => w.id === id); if (s) await run(s, serial[id]); }
await L.closeBrowser(); await L.stopApp();
const n = (status) => Object.values(results).filter((r) => r.status === status).length;
const record = { startedAt, finishedAt: new Date().toISOString(), testedCommit: tested, suiteCommit: process.env.CF_SUITE_COMMIT ?? git("rev-parse", "HEAD"), tester: "Claude (automated)", environment: "Disposable local Supabase, production build of the app, Chromium", scope: only.length ? only : "all", changedExpectations, totals: { PASS: n("PASS"), FAIL: n("FAIL"), BLOCKED: n("BLOCKED") }, results: Object.fromEntries(wanted.map((s) => [s.id, results[s.id] ?? { status: "BLOCKED", actual: "Not run", failures: [], screens: [] }])) };
mkdirSync("acceptance/results", { recursive: true });
const file = `acceptance/results/${startedAt.replace(/[:.]/g, "-")}-${tested.slice(0, 7)}.json`; writeFileSync(file, JSON.stringify(record, null, 1) + "\n");
console.log(JSON.stringify(record.totals), file);
process.exit(0);
