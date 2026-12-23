// Scenarios for what changed in 4a93273. They come on top of the 100 in scenarios.mjs, which stay as they were.
// The expected results were written before the first run.
import * as L from "./lib.mjs";
const { api, ok, team, view, act, redeem, ALL, admin } = L;
const s = (id, name, setup, steps, expected) => ({ id, area: "Corrections", name, setup, steps, expected, where: "both" });
export const corrections = [
  s("N01", "Withdrawing a claim", "Submitted claim", "The student withdraws it on the report page and confirms, then reports the item again and claims it", "The claim is withdrawn, the report is open, the desk no longer lists it, and the new claim is accepted"),
  s("N02", "Closing a report", "Open report with a suggestion", "The student closes it and confirms, then tries to search and claim directly", "The page says it is closed, and the search and the claim are refused"),
  s("N03", "Taking back an approval", "Approved claim with a live pass", "Staff press Take back approval and confirm, then try the pass. The student claims again through a new report", "The item is at the desk, the pass is refused, and the new claim is accepted"),
  s("N04", "Reopening a rejected claim", "High-value claim with one check, then rejected", "Staff reopen it, and the other staff member approves straight away", "The claim is back in the queue, that approval is refused, and it needs a new first check and a second person"),
  s("N05", "Checking a code shows who collects", "Live pass", "Staff check the code without confirming. Campus B staff and the student check it directly", "Item, shelf and account email are shown, nothing is saved and the pass still works. The others are refused"),
  s("N06", "Private proof stays out of lists", "Submitted claim on an item with a hidden detail", "Staff read the claims list, the queue and the hidden-detail table directly", "No proof or hidden detail in the lists, and the table is refused"),
  s("N07", "Nobody undoes someone else's case", "A claim and an open report of one student", "Another student withdraws the claim and closes the report directly, and staff try the same", "All refused and nothing changes"),
];
const again = async (who, m) => { const r = await L.report(who, "electronics", m.text), c = (await L.search(who, r.id)).candidates; return c.length ? L.claimOn({ who, report: r.id, candidate: c[0].id }) : { status: 0, text: "no suggestion" }; };
const event = (id) => L.countOf("case_events", "entity_id", id);
export const correctionCases = {
  N01: async (t) => {
    const x = await team(), m = await L.claimed(x.s1, [x.ana]), c = m.cases[0], p = await view(x.ana);
    await p.go(`/student/reports/${c.report}`); await p.getByRole("button", { name: "Withdraw this claim" }).click(); await p.getByText("Claim withdrawn").or(p.getByRole("heading", { name: "Your report is open" })).first().waitFor();
    t.expect(p.dialogs.length === 1, "no confirmation question"); t.expect((await L.claimNow(c.claim)).status === "withdrawn", "claim not withdrawn"); t.expect((await L.reportNow(c.report)).status === "open", "report not open");
    t.expect(!(await ok(x.s1, "/api/recovery/claims/queue" + x.site.q)).some((q) => q.id === c.claim), "still in the desk's queue");
    const r = await again(x.ana, m); t.expect(r.status === 201, "claiming again: " + r.status + r.text); await p.done();
  },
  N02: async (t) => {
    const x = await team(), m = await L.matched(x.s1, [x.ana]), c = m.cases[0], p = await view(x.ana);
    await p.go(`/student/reports/${c.report}`); await p.getByRole("button", { name: "Close this report" }).click(); await p.getByRole("heading", { name: "This report is closed" }).waitFor();
    t.expect(p.dialogs.length === 1, "no confirmation question");
    const find = await api(x.ana, `/api/reports/${c.report}/matches`, { institutionId: x.site.id }), cl = await L.claimOn(c); t.expect(find.status >= 400 && cl.status >= 400, `search ${find.status}, claim ${cl.status}`); await p.done();
  },
  N03: async (t) => {
    const x = await team(), m = await L.approved(x), code = await L.pass(x.ana, m.claim), p = await view(x.s1);
    await p.go(`/staff/claims/${m.claim}`); await p.getByRole("button", { name: "Take back approval" }).click(); await p.getByText("Staff took back the approval").waitFor();
    t.expect(p.dialogs.length === 1, "no confirmation question"); t.expect((await L.itemNow(m.item.id)).status === "available", "item not available");
    const old = await redeem(x.s2, code); t.expect(old.status === 409, "pass answered " + old.status); const r = await again(x.ana, m); t.expect(r.status === 201, "claiming again: " + r.status + r.text); await p.done();
  },
  N04: async (t) => {
    const x = await team(), m = await L.claimed(x.s1, [x.ana]), c = m.cases[0], id = c.claim; await act(x.s1, id, "verify", { checks: ALL }); await act(x.s1, id, "reject", { reason: "evidence_mismatch" });
    const p = await view(x.s1); await p.go(`/staff/claims/${id}`); await p.getByRole("button", { name: "Reopen this claim" }).click(); await p.getByRole("button", { name: "Save first check" }).waitFor();
    const early = await act(x.s2, id, "approve", { checks: ALL }); t.expect(early.status === 409, "approved on the old check: " + early.status);
    const v = await act(x.s1, id, "verify", { checks: ALL }), alone = await act(x.s1, id, "approve", { checks: ALL }), two = await act(x.s2, id, "approve", { checks: ALL });
    t.expect(v.status === 200 && alone.status >= 400 && two.status === 200, `check ${v.status}, same person ${alone.status}, second person ${two.status}`); await p.done();
  },
  N05: async (t) => {
    const x = await team(), other = await team("Campus B"), m = await L.approved(x), code = await L.pass(x.ana, m.claim), before = await event(m.claim), p = await view(x.s1);
    await p.go("/staff/handover"); await p.getByLabel("Pickup code").fill(code); await p.getByRole("button", { name: "Check the code" }).click(); const card = p.getByLabel("What this pass releases"); await card.waitFor(); const text = await card.innerText();
    for (const want of [m.text, "Shelf Q7", x.ana.email]) t.expect(text.includes(want), "missing: " + want);
    t.expect(await event(m.claim) === before && (await L.itemNow(m.item.id)).status === "reserved", "checking the code changed something");
    const look = (who, site) => api(who, "/api/recovery/pickup/preview", { institutionId: site, token: code });
    for (const [who, site, name] of [[other.s1, x.site.id, "B staff on A"], [other.s1, other.site.id, "B staff on B"], [x.ana, x.site.id, "the student"]]) { const r = await look(who, site); t.expect(r.status >= 400 && !r.text.includes(x.ana.email), `${name}: ${r.status}`); }
    t.expect((await redeem(x.s1, code)).status === 200, "the pass stopped working"); await p.done();
  },
  N06: async (t) => {
    const x = await team(), hidden = `hidden star ${L.randomUUID()}`, m = await L.matched(x.s1, [x.ana], "electronics", hidden), e = L.proof(); const c = await L.claimOn(m.cases[0], e); t.expect(c.status === 201, "claim " + c.status);
    for (const path of ["/api/recovery/claims", "/api/recovery/claims/queue", "/api/inventory"]) { const r = await api(x.s1, path + x.site.q); t.expect(r.status === 200 && ![hidden, e.details, e.context, e.provenance].some((v) => r.text.includes(v)), "proof in " + path); }
    const p = await view(x.s1); for (const path of ["/staff", "/staff/claims"]) { const seen = []; p.on("response", async (r) => seen.push(await r.text().catch(() => ""))); await p.go(path); await L.delay(1200); t.expect(!seen.join().includes(e.details) && !seen.join().includes(hidden), "proof sent to " + path); }
    const table = await x.s1.db.from("found_evidence").select("*"); t.expect(!!table.error, "staff read the table: " + (table.data?.length ?? 0) + " rows"); await p.done();
  },
  N07: async (t) => {
    const x = await team(), m = await L.claimed(x.s1, [x.ana]), c = m.cases[0], r = await L.report(x.ana, "other", "brass kaleidoscope with a chipped lens");
    for (const who of [x.ben, x.s1]) { const w = await act(who, c.claim, "withdraw"), k = await api(who, `/api/reports/${r.id}/close`, { institutionId: x.site.id }); t.expect(w.status >= 400 && k.status >= 400, `withdraw ${w.status}, close ${k.status}`); }
    t.expect((await L.claimNow(c.claim)).status === "submitted" && (await L.reportNow(r.id)).status === "open", "something changed");
  },
};
