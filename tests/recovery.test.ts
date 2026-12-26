import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { neededChecks, needsTwoPeople, tagNumber } from "../src/features/recovery/client";
import { demoClient, rank, resetDemo, seed, switchDemoStaff } from "../src/features/recovery/demo";
import { Candidate } from "../src/types/contracts";

const c = demoClient();
const now = () => new Date(Date.now() - 3_600_000).toISOString();
beforeEach(() => resetDemo());

test("student and staff see the same tag number", async () => {
  const mine = (await c.cases())[0];
  assert.equal(tagNumber(mine.report.id), "018");
  assert.ok((await c.claims()).some((x) => tagNumber(x.reportId) === "018"));
});
test("demo ranking follows the candidate contract and stays rules_only", () => {
  const s = seed();
  const found = rank(s.reports[0], s.items);
  assert.ok(found.length > 0 && found.length <= 3);
  for (const m of found) { assert.equal(Candidate.safeParse(m).success, true); assert.equal(m.method, "rules_only"); }
});
test("nothing similar gives an honest no-match", async () => {
  const r = await c.createReport({ category: "wallets", description: "Brown wallet", occurredAt: now() }, crypto.randomUUID());
  assert.equal((await c.matches(r.id)).state, "not_run");
  assert.equal((await c.runMatches(r.id)).state, "no_match");
  assert.equal((await c.caseById(r.id)).stage, "reported");
});
test("student views never contain the desk's hidden detail", async () => {
  const hidden = seed().items.map((i) => i.deskRecord).filter(Boolean);
  const mine = await c.cases();
  const text = JSON.stringify([mine, await c.inventory(), await Promise.all(mine.map((m) => c.matches(m.report.id)))]);
  for (const h of hidden) assert.equal(text.includes(h), false);
});
const bag = ["details_match", "context_match"] as const;
const approveMine = async () => {
  const id = (await c.cases())[0].report.id, claim = (await c.claims()).find((x) => x.reportId === id)!;
  await c.review(claim.id, { action: "verify", checks: [...bag, "conflict_resolved"] });
  switchDemoStaff(); // Two students claim this bag, so it takes two people.
  await c.review(claim.id, { action: "approve", checks: [...bag, "conflict_resolved"] });
  return { id, claim };
};
test("one approval reserves the item and closes the other claim", async () => {
  const [a, b] = (await c.claims()).filter((x) => x.item.description.startsWith("Black backpack"));
  await assert.rejects(c.createPass(a.reportId));
  await assert.rejects(c.review(a.id, { action: "approve", checks: [...bag] }), "two claims need the extra check");
  const checks = [...bag, "conflict_resolved"] as const;
  await assert.rejects(c.review(a.id, { action: "approve", checks: [...checks] }), "a contested bag needs two people");
  await c.review(a.id, { action: "verify", checks: [...checks] });
  switchDemoStaff();
  await c.review(a.id, { action: "approve", checks: [...checks] });
  assert.equal((await c.claimById(b.id)).status, "rejected");
  await assert.rejects(c.review(b.id, { action: "approve", checks: [...checks] }));
  // Taking it back returns the other claim to the queue. It still needs two people.
  await c.revoke(a.id);
  assert.deepEqual([(await c.claimById(a.id)).status, (await c.claimById(b.id)).status, (await c.claimById(b.id)).firstCheck], ["rejected", "submitted", null]);
  await assert.rejects(c.review(b.id, { action: "approve", checks: [...checks] }), "a rejected rival still counts");
});
test("who has to check a claim", () => {
  assert.deepEqual([needsTwoPeople("low", [], true), needsTwoPeople("medium", [], false), needsTwoPeople("medium", [], true), needsTwoPeople("high", [], false),
    needsTwoPeople("low", ["competing_claim"], false), needsTwoPeople("medium", ["competing_claim"], false)], [false, false, true, true, true, true]);
});
test("a valuable item needs two different staff members", async () => {
  const claim = (await c.claims()).find((x) => x.item.category === "electronics")!;
  const checks = neededChecks(claim.risk, []);
  await assert.rejects(c.review(claim.id, { action: "approve", checks }));
  await c.review(claim.id, { action: "verify", checks });
  await assert.rejects(c.review(claim.id, { action: "approve", checks }));
  switchDemoStaff();
  await c.review(claim.id, { action: "approve", checks });
  assert.equal((await c.claimById(claim.id)).status, "approved");
});
test("whoever recorded a bag can't approve its claim alone, and a colleague can", async () => {
  const claimed = async () => {
    const item = await c.registerFound({ category: "bags", description: "Canvas satchel with whale charm", color: "Green", occurredAt: now(), privateEvidence: "Initials inside the flap" }, crypto.randomUUID());
    const r = await c.createReport({ category: "bags", description: "Canvas satchel, whale charm", color: "Green", occurredAt: now() }, crypto.randomUUID());
    await c.runMatches(r.id);
    await c.submitClaim(r.id, item.id, { details: "Initials inside the flap", context: "Left near the lockers" }, crypto.randomUUID());
    return (await c.claims()).find((x) => x.reportId === r.id)!.id;
  };
  const first = await claimed();
  assert.equal((await c.claimById(first)).recordedByMe, true);
  await assert.rejects(c.review(first, { action: "approve", checks: [...bag] }));
  await c.review(first, { action: "verify", checks: [...bag] });
  await assert.rejects(c.review(first, { action: "approve", checks: [...bag] }), "their own first check doesn't count");
  switchDemoStaff();
  assert.equal((await c.claimById(first)).recordedByMe, false);
  await c.review(first, { action: "approve", checks: [...bag] });
  const second = await claimed(); // Recorded by the other staff member.
  switchDemoStaff();
  await c.review(second, { action: "verify", checks: [...bag] });
  switchDemoStaff();
  await c.review(second, { action: "approve", checks: [...bag] });
  assert.equal((await c.claimById(second)).status, "approved");
});
test("the owner's pass works exactly once, and staff never see its code", async () => {
  const { id, claim } = await approveMine();
  const old = await c.createPass(id), pass = await c.createPass(id);
  assert.equal(JSON.stringify([await c.claimById(claim.id), await c.claims(), await c.history()]).includes(pass.code), false);
  await assert.rejects(c.handover(old.code));
  await c.handover(pass.code);
  assert.equal((await c.caseById(id)).stage, "returned");
  await assert.rejects(c.handover(pass.code));
});
test("a rejected claim reopens the report without telling why", async () => {
  const id = (await c.cases())[0].report.id;
  const claim = (await c.claims()).find((x) => x.reportId === id)!;
  await c.review(claim.id, { action: "reject", reason: "evidence_mismatch" });
  const view = await c.caseById(id);
  assert.equal(view.notice, "rejected");
  assert.equal(view.report.status, "open");
  assert.equal(JSON.stringify(view).includes("evidence_mismatch"), false);
});
test("a drop-off can't be matched until staff check it", async () => {
  const item = await c.quickIntake({ category: "wallets", receivedLocationId: (await c.desks())[0].id, color: "Brown" }, crypto.randomUUID());
  const r = await c.createReport({ category: "wallets", description: "Brown leather wallet", color: "Brown", occurredAt: now() }, crypto.randomUUID());
  assert.equal((await c.runMatches(r.id)).state, "no_match");
  await c.verifyDeposit(item.id, { description: "Leather wallet", privateEvidence: "Coffee stain", storageLocation: "Safe" });
  assert.equal((await c.runMatches(r.id)).state, "matched");
  await assert.rejects(c.verifyDeposit(item.id, { description: "Leather wallet", privateEvidence: "Coffee stain", storageLocation: "Safe" }));
});
test("staff suggestions leave out the student's identity and reports that already have a claim", async () => {
  const list = await c.suggestions();
  assert.ok(list.some((s) => s.candidates.length > 0));
  assert.equal(JSON.stringify(list).includes("owner"), false);
  const claimed = new Set((await c.claims()).map((x) => x.reportId));
  for (const s of list) assert.equal(claimed.has(s.report.id), false);
});
test("return times come from real handovers", async () => {
  const before = await c.period(null), today = new Date(Date.now() - 60_000).toISOString();
  assert.equal(before.returned, (await c.inventory()).filter((i) => i.status === "returned").length);
  assert.ok(before.medianHours! > 0); assert.equal((await c.period(today)).returned, 0);
  const { id } = await approveMine();
  await c.handover((await c.createPass(id)).code);
  assert.equal((await c.period(null)).returned, before.returned + 1);
  // It came in before this minute and went back in it, so it counts as returned and not as handed in.
  assert.deepEqual([(await c.period(today)).logged, (await c.period(today)).returned], [0, 1]);
});
test("the demo keeps a dismissal, explains an earlier claim and lists decided claims", async () => {
  const mine = (await c.cases())[0].report, claim = (await c.claims()).find((x) => x.reportId === mine.id)!;
  await c.review(claim.id, { action: "reject", reason: "evidence_mismatch" });
  const again = await c.createReport({ category: mine.category, description: mine.description, color: mine.color, occurredAt: mine.occurred_at }, crypto.randomUUID());
  const view = await c.runMatches(again.id);
  assert.deepEqual(view.claimedBefore, [{ reportId: mine.id, status: "rejected" }]);
  assert.equal(view.candidates.some((x) => x.id === claim.item.id), false);
  const past = (await c.pastClaims({ statuses: ["rejected"], search: claim.item.reference })).claims;
  assert.deepEqual(past.map((x) => [x.id, x.reason]), [[claim.id, "evidence_mismatch"]]);
  await c.reopen(claim.id);
  assert.deepEqual((await c.claimById(claim.id)).timeline.slice(-2).map((e) => [e.text, e.by, e.reason]), [["Claim rejected", "You", "evidence_mismatch"], ["Claim reopened", "You", null]]);
  if (view.candidates.length) {
    await c.dismiss(again.id, view.candidates.map((x) => x.id));
    assert.deepEqual([(await c.runMatches(again.id)).state, (await c.matches(again.id)).dismissed], ["no_match", view.candidates.length]);
    await c.restoreDismissed(again.id);
    assert.equal((await c.matches(again.id)).candidates.length, view.candidates.length);
  }
});
test("mistakes can be undone, and the handover shows who collects what", async () => {
  const { id, claim } = await approveMine();
  const pass = await c.createPass(id), shown = await c.previewHandover(pass.code);
  assert.equal(shown.item.description, claim.item.description); assert.ok(shown.email);
  await c.revoke(claim.id);
  await assert.rejects(c.handover(pass.code));
  assert.deepEqual([(await c.caseById(id)).stage, (await c.caseById(id)).canSearch], ["match", false]);
  await c.reopen(claim.id);
  assert.equal((await c.caseById(id)).stage, "review");
  await c.withdraw(id);
  await assert.rejects(c.withdraw(id));
  assert.equal((await c.caseById(id)).notice, "withdrawn");
  await c.closeReport(id);
  assert.equal((await c.caseById(id)).closed, true);
  await assert.rejects(c.closeReport(id));
});
