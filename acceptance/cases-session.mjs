// Sign-in, sessions and repeated sends, added for CF-B001. They come on top of the 100 frozen scenarios and the seven corrections.
// They use the real local sign-in service, so they also count what it recorded. The slow-network version is tests/sign-in-browser.mjs.
import * as L from "./lib.mjs";
const { api, team, view, sql } = L;
const s = (id, name, setup, steps, expected) => ({ id, area: "Sessions", name, setup, steps, expected, where: "both" });
export const sessionScenarios = [
  s("T01", "Signing in once makes one session", "Student and staff accounts", "Press the button once, press it twice quickly, and hold Enter in the password box", "Each way opens the right home by itself and adds exactly one session"),
  s("T02", "A session survives a refresh and a new tab", "Signed in through the page", "Refresh five times, then open the home page in a second tab", "The same session is used throughout and no other one is made"),
  s("T03", "An expired sign-in is renewed quietly", "Sessions whose access token has run out", "Open the home page, refresh it, then open five addresses at once with a second expired session", "Every page opens, the token is renewed, and it is still the same session"),
  s("T04", "An ended session leads to sign-in", "Sessions ended on the server, one with a live access token and one with an expired one", "Open the home page and call the API, then sign in again", "The sign-in page appears once, the API answers signed out, and signing in works"),
  s("T05", "Signing out in one tab signs out the other", "One browser with two tabs", "Press Sign out twice quickly in the first tab, then refresh the second", "Both end at sign-in and the session is gone from the server"),
  s("T06", "The way home from a missing page", "Student, staff and a visitor", "Open an address that doesn't exist and press the button", "Student home, campus desk and sign-in, each without a loop"),
  s("T07", "Sending again after a lost answer", "Staff receive an item and the answer is lost", "Press Receive item again on the same page", "The page shows the reference and exactly one item is saved"),
  s("T08", "Sending again after a lost answer, the other forms", "A lost report, a found item and a claim, each saved with its answer lost", "Press the button again on the same page", "No page claims success the first time. The second answer is the record that was saved first, and there is exactly one of each"),
  s("T09", "Changing a form after its answer was lost", "A lost report was saved, but its answer was lost", "Change the description, press the button again on the same page", "The change is not taken as saved. The page says that the first try was saved, and there is one report with the first description"),
];
const home = { student: ["/student", "Lost or found something on campus?"], staff: ["/staff", "Campus desk"] };
const sessions = (who) => sql(`select coalesce(string_agg(id::text, ',' order by created_at), '') from auth.sessions where user_id='${who.id}'`).text.split(",").filter(Boolean);
const forget = (who) => sql(`delete from auth.sessions where user_id='${who.id}'`);
const landed = async (page, who) => { const [path, title] = home[who.role]; await page.waitForURL("**" + path); await page.getByRole("heading", { name: title }).waitFor(); };
/** Counts documents asked for, address changes (the app's router adds one per load) and sends, so a loop can't hide behind the right end page. */
const watch = (page) => { const n = { posts: 0, loads: 0, moves: 0 }; page.on("request", (r) => { if (r.method() === "POST" && r.url().startsWith(L.base)) n.posts += 1; if (r.isNavigationRequest() && r.frame() === page.mainFrame()) n.loads += 1; }); page.on("framenavigated", (f) => { if (f === page.mainFrame()) n.moves += 1; }); return n; };
async function signedIn(who, options) { forget(who); const page = await view(null, options); await L.typeSignIn(page, who.email, who.password); await landed(page, who); return page; }
/** The session cookie can be split into parts. Its content is changed the way time would change it. */
const readSession = (cookies) => { const parts = cookies.filter((c) => /-auth-token(\.\d+)?$/.test(c.name) && c.value).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true })); return { parts, value: JSON.parse(Buffer.from(parts.map((c) => c.value).join("").replace(/^base64-/, ""), "base64url").toString()) }; };
async function expire(page) {
  const context = page.context(), { parts, value } = readSession(await context.cookies()), text = "base64-" + Buffer.from(JSON.stringify({ ...value, expires_at: Math.floor(Date.now() / 1000) - 60, expires_in: 0 })).toString("base64url");
  const size = Math.ceil(text.length / parts.length), left = parts.map((c, n) => ({ ...c, value: text.slice(n * size, (n + 1) * size) }));
  await context.addCookies(left); return value.access_token;
}
const tokenOf = async (page) => readSession(await page.context().cookies()).value.access_token;

export const sessionCases = {
  T01: async (t) => {
    const x = await team();
    for (const who of [x.ana, x.s1]) for (const [way, send] of [["one press", (p, b) => b.click()], ["two presses", (p, b) => b.dblclick({ noWaitAfter: true })], ["held Enter", async (p) => { await p.getByLabel("Password", { exact: true }).focus(); for (let n = 0; n < 15; n++) { await p.keyboard.down("Enter"); await L.delay(30); } await p.keyboard.up("Enter"); }]]) {
      forget(who); const p = await view(null), n = watch(p); await p.go("/auth/sign-in"); await p.getByLabel("Email").fill(who.email); await p.getByLabel("Password", { exact: true }).fill(who.password); await send(p, p.getByRole("button", { name: "Sign in", exact: true })).catch((e) => { if (!/detached|closed/i.test(e.message)) throw e; });
      await landed(p, who); await L.delay(1500); const made = sessions(who).length; t.expect(made === 1 && n.posts === 1, `${who.role}, ${way}: ${made} sessions, ${n.posts} sends`); t.expect(p.url() === L.base + home[who.role][0], `${who.role}, ${way}: ended at ${p.url()}`); await p.done();
    }
    t.note("6 sign-ins, each one send and one session");
  },
  T02: async (t) => {
    const x = await team(); for (const who of [x.ana, x.s1]) { const p = await signedIn(who), before = sessions(who).join(); for (let n = 0; n < 5; n++) { await p.reload(); await landed(p, who); } const tab = await p.context().newPage(); await tab.goto(L.base + "/"); await tab.goto(L.base + "/auth/session"); await landed(tab, who); t.expect(sessions(who).join() === before && before.split(",").length === 1, `${who.role}: sessions changed`); await p.done(); } t.note("Same single session after 5 refreshes and a second tab");
  },
  T03: async (t) => {
    const x = await team();
    for (const who of [x.ana, x.s1]) {
      const p = await signedIn(who), before = sessions(who).join(), old = await expire(p), n = watch(p); await p.reload(); await landed(p, who); const next = await tokenOf(p); t.expect(next !== old, `${who.role}: token not renewed`); await p.reload(); await landed(p, who); t.expect(n.loads === 2 && n.moves <= 4 && !n.posts, `${who.role}: ${n.loads} loads, ${n.moves} moves for two refreshes`); t.expect(sessions(who).join() === before, `${who.role}: session changed`);
      await expire(p); const paths = who.role === "student" ? ["/student", "/student/reports", "/student/activity", "/student/profile", "/student/report/lost"] : ["/staff", "/staff/items", "/staff/claims", "/staff/dropoff", "/staff/handover"], tabs = await Promise.all(paths.map(() => p.context().newPage()));
      await Promise.all(tabs.map((tab, i) => tab.goto(L.base + paths[i]))); await L.delay(800); t.expect(tabs.every((tab, i) => tab.url() === L.base + paths[i]), `${who.role}: five at once ended at ${tabs.map((tab) => tab.url()).join(" ")}`); await p.reload(); await landed(p, who); t.expect(sessions(who).join() === before, `${who.role}: session changed by five at once`); await p.done();
    }
    t.note("Renewed on the next page, also with five tabs at once. The clock in the cookie was moved instead of waiting an hour");
  },
  T04: async (t) => {
    const x = await team();
    for (const [who, late] of [[x.ana, false], [x.s1, false], [x.ben, true], [x.s2, true]]) {
      const p = await signedIn(who); if (late) await expire(p); const cookie = (await p.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; "); forget(who);
      const r = await api(null, "/api/me", undefined, { cookie }); t.expect(r.status === 401 && !r.data, `${who.role} API answered ${r.status}`);
      const n = watch(p); await p.go(home[who.role][0]); await p.getByRole("button", { name: "Sign in", exact: true }).waitFor(); await L.delay(1000); t.expect(p.url().includes("/auth/sign-in") && n.loads <= 3 && n.moves <= 3, `${who.role}: ${p.url()} after ${n.loads} loads`);
      await L.typeSignIn(p, who.email, who.password); await landed(p, who); t.expect(sessions(who).length === 1, "signing in again did not make one session"); await p.done();
    }
    t.note("4 ended sessions, each at sign-in without a loop, and each could sign in again");
  },
  T05: async (t) => {
    const x = await team(); for (const [who, page] of [[x.ana, "/student/profile"], [x.s1, "/staff/settings"]]) { const p = await signedIn(who), tab = await p.context().newPage(), n = watch(p); await tab.goto(L.base + page); await p.go(page); await p.getByRole("button", { name: "Sign out" }).dblclick({ noWaitAfter: true }).catch(() => {}); await p.waitForURL("**/auth/sign-in*"); await L.delay(600); t.expect(n.posts === 1, `${who.role}: ${n.posts} sends`); t.expect(!sessions(who).length, `${who.role}: session still on the server`); await tab.reload(); await tab.waitForURL("**/auth/sign-in*"); await p.done(); } t.note("One send each, session gone, second tab signed out");
  },
  T06: async (t) => {
    const x = await team(); for (const who of [x.ana, x.s1, null]) { const p = await view(who), res = await p.go("/no/such/page"), n = watch(p); t.expect(res.status() === 404, "status " + res.status()); await p.getByRole("link", { name: "Go to my home page" }).click(); if (who) await landed(p, who); else await p.getByRole("button", { name: "Sign in", exact: true }).waitFor(); await L.delay(600); t.expect(n.loads <= 3 && n.moves <= 3 && !n.posts, `${n.loads} loads, ${n.moves} moves, ${n.posts} sends`); if (!who) await t.shot(p); await p.done(); } t.note("Student home, campus desk and sign-in");
  },
  T07: async (t) => {
    const { s1 } = await team(), p = await view(s1); let lost = 0; await p.go("/staff/dropoff"); await p.route("**/quick-intake", async (r) => { if (lost++) return r.continue(); await r.fetch(); await r.abort("connectionreset"); });
    await p.getByLabel("Type").selectOption("bags"); await p.locator("label.field", { hasText: /^Desk/ }).locator("select").selectOption({ label: "Main desk" }); await p.getByLabel("I am holding this item.").check(); const button = p.getByRole("button", { name: "Receive item" }); await button.click(); await p.locator("form [role=alert]").waitFor(); await button.click(); await p.locator(".reference").waitFor(); const n = await L.countOf("found_items", "institution_id", s1.site.id); t.note(`Sent ${lost} times, items saved: ${n}`); t.expect(lost === 2 && n === 1, `${lost} sends, ${n} items`);
  },
  T08: async (t) => {
    const { s1, ana, site } = await team(), again = async (what, p, path, button, table, column, value, before, saved) => {
      const lost = await L.loseFirstAnswer(p, path), b = p.getByRole("button", { name: button }), at = p.url(); await b.click(); const note = p.locator("form [role=alert]"); await note.waitFor(); t.expect(/It won’t be saved twice/.test(await note.innerText()) && p.url() === at, `${what}: misleading after the lost answer`);
      t.expect(await L.countOf(table, column, value) === before + 1, `${what}: the first try was not saved`); await b.click(); await saved(p); const [x, y] = lost.answers; t.expect(lost.answers.length === 2 && lost.keys[0] === lost.keys[1], `${what}: not sent twice with one key`); t.expect(x.data?.id && x.data.id === y?.data?.id, `${what}: not the first record`); t.expect(await L.countOf(table, column, value) === before + 1, `${what}: saved twice`); t.note(`${what}: same record, saved once`); await p.done();
    };
    const lostForm = await view(ana, { phone: true }); await lostForm.go("/student/report/lost"); await lostForm.getByLabel("What is it?").fill(L.unique("Violin bow")); await lostForm.getByLabel("Type").selectOption("other"); await lostForm.getByLabel("When did you last have it?").fill(await L.localTime(lostForm, 3));
    await again("Lost report", lostForm, "/api/reports", "Create my tag", "lost_reports", "owner_id", ana.id, 0, (p) => p.getByRole("heading", { name: "Your report is open" }).waitFor());
    const found = await view(s1); await found.go("/staff/items/new"); await found.getByLabel("What is it?").fill(L.unique("Brass compass")); await found.getByLabel("Type").selectOption("other"); await found.getByLabel("When was it found?").fill(await L.localTime(found, 2)); await found.getByLabel("Hidden detail").fill(L.secret("scratched initials under the lid")); await found.getByLabel("I have this item here").check();
    await again("Found item", found, "/api/inventory", "Add item", "found_items", "institution_id", site.id, 0, (p) => p.waitForURL("**/staff/items"));
    const m = (await L.matched(s1, [ana])).cases[0], claim = await view(ana, { phone: true }); await claim.go(`/student/reports/${m.report}/matches`); await claim.locator(`a[href*="/claim"]`).first().click(); await claim.getByRole("heading", { name: "What would only the owner know?" }).waitFor(); const { details, context, provenance } = L.proof(); await claim.locator("[name=details]").fill(details); await claim.locator("[name=context]").fill(context); await claim.locator("[name=provenance]").fill(provenance);
    await again("Claim", claim, "/api/recovery/claims", "Send to the campus desk", "claims", "claimant_id", ana.id, 0, (p) => p.waitForURL(`**/student/reports/${m.report}`));
  },
  T09: async (t) => {
    const { ana } = await team(), p = await view(ana, { phone: true }), lost = await L.loseFirstAnswer(p, "/api/reports"), first = L.unique("Violin bow"); await p.go("/student/report/lost"); await p.getByLabel("What is it?").fill(first); await p.getByLabel("Type").selectOption("other"); await p.getByLabel("When did you last have it?").fill(await L.localTime(p, 3));
    const b = p.getByRole("button", { name: "Create my tag" }), note = p.locator("form [role=alert]"); await b.click(); await note.waitFor(); await p.getByLabel("What is it?").fill(L.unique("Violin case")); await b.click(); await p.getByText("Your first try was saved").waitFor(); t.note(`Page says: "${(await note.innerText()).trim()}"`); t.expect(lost.answers[1]?.status === 409 && lost.answers[1].error?.code === "ALREADY_SAVED", "not refused");
    const { data } = await L.admin.from("lost_reports").select("description").eq("owner_id", ana.id); t.expect(data.length === 1 && data[0].description === first, `${data.length} reports saved`); await t.shot(p);
  },
};
