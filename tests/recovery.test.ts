import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { tagNumber } from "../src/features/recovery/client";
import { demoClient, rank, resetDemo, seed } from "../src/features/recovery/demo";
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
  const r = await c.createReport({ category: "wallets", description: "Brown wallet", occurredAt: now() });
  assert.equal((await c.matches(r.id)).state, "no_match");
  assert.equal((await c.caseById(r.id)).stage, "reported");
});
test("student views never contain the desk's hidden detail", async () => {
  const hidden = seed().items.map((i) => i.deskRecord);
  const mine = await c.cases();
  const text = JSON.stringify([mine, await c.inventory(), await Promise.all(mine.map((m) => c.matches(m.report.id)))]);
  for (const h of hidden) assert.equal(text.includes(h), false);
});
test("a pass releases an item once, and a second approval is refused", async () => {
  const [a, b] = (await c.claims()).filter((x) => x.item.description.startsWith("Black backpack"));
  await assert.rejects(c.issuePickup(a.id));
  await c.decide(a.id, "approve", "Details match");
  await assert.rejects(c.decide(b.id, "approve", "Also matches"));
  await c.issuePickup(a.id);
  const passes = JSON.stringify(await c.claimById(a.id));
  assert.equal(passes.includes("DEMO-"), false, "staff screens must not show the student's code");
  await assert.rejects(c.handover("WRONG"));
});
test("the owner's pass works exactly once", async () => {
  const id = (await c.cases())[0].report.id;
  const claim = (await c.claims()).find((x) => x.reportId === id)!;
  await c.decide(claim.id, "approve", "Details match");
  await c.issuePickup(claim.id);
  const code = (await c.caseById(id)).pickup!.code;
  await c.handover(code);
  assert.equal((await c.caseById(id)).stage, "returned");
  assert.equal((await c.caseById(id)).pickup, null);
  await assert.rejects(c.handover(code));
});
test("a rejected claim reopens the report without telling why", async () => {
  const id = (await c.cases())[0].report.id;
  const claim = (await c.claims()).find((x) => x.reportId === id)!;
  await c.decide(claim.id, "reject", "Secret reason text");
  const view = await c.caseById(id);
  assert.equal(view.notice, "rejected");
  assert.equal(view.report.status, "open");
  assert.equal(JSON.stringify(view).includes("Secret reason text"), false);
});
test("staff suggestions leave out the student's identity and reports that already have a claim", async () => {
  const list = await c.suggestions();
  assert.ok(list.some((s) => s.candidates.length > 0));
  assert.equal(JSON.stringify(list).includes("owner"), false);
  const claimed = new Set((await c.claims()).map((x) => x.reportId));
  for (const s of list) assert.equal(claimed.has(s.report.id), false);
});
test("return times come from real handovers", async () => {
  const before = (await c.analytics()).returns!;
  assert.equal(before.length, (await c.inventory()).filter((i) => i.status === "returned").length);
  for (const r of before) assert.ok(Date.parse(r.returnedAt) > Date.parse(r.loggedAt));
  const id = (await c.cases())[0].report.id;
  const claim = (await c.claims()).find((x) => x.reportId === id)!;
  await c.decide(claim.id, "approve", "Details match");
  await c.issuePickup(claim.id);
  await c.handover((await c.caseById(id)).pickup!.code);
  assert.equal((await c.analytics()).returns!.length, before.length + 1);
});
