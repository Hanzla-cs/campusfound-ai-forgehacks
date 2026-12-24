import assert from "node:assert/strict";
import { test } from "node:test";
import { readItemFields, REPORT_DAYS } from "../src/features/ui/parts";
import { FoundItemInput, LostReportInput, QuickIntakeInput } from "../src/types/contracts";

const DAY = 86_400_000, ID = "11111111-1111-4111-8111-111111111111";
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
/** What a datetime-local box holds: the wall-clock time on this device, without a zone. */
const local = (ms: number) => { const d = new Date(Date.now() - ms); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };
const form = (occurredAt: string) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ description: "Black backpack", category: "bags", color: "", locationId: "", occurredAt })) f.set(k, v);
  return f;
};
const lost = { institutionId: ID, category: "bags", description: "Black backpack" };
const found = { ...lost, privateEvidence: "Initials inside the pocket" };
const deposit = { institutionId: ID, category: "bags", receivedLocationId: ID, custodyConfirmed: true };

test("CF-001: the form refuses years that aren't four digits, with a clear message", () => {
  for (const bad of ["", "202622-12-20T10:00", "+202622-12-20T10:00", "26-12-20T10:00", "2026-13-20T10:00", "2026-12-20", "yesterday"])
    assert.throws(() => readItemFields(form(bad), REPORT_DAYS), /four-digit year/, bad);
});
test("CF-001: the form never turns an impossible date into a different one", () => {
  const before = process.env.TZ;
  try {
    // 2:30 on March 8, 2026 is skipped when Denver changes to summer time.
    process.env.TZ = "America/Denver";
    for (const bad of ["2026-02-30T10:00", "2026-02-31T10:00", "2025-02-29T10:00", "2026-04-31T10:00", "2026-12-20T24:00", "2026-03-08T02:30"])
      assert.throws(() => readItemFields(form(bad)), /doesn’t exist/, bad);
    assert.equal(readItemFields(form("2024-02-29T10:00")).occurredAt, "2024-02-29T17:00:00.000Z");
  } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
});
test("CF-001: the form refuses future and impossible past times", () => {
  for (const days of [REPORT_DAYS, undefined]) {
    assert.throws(() => readItemFields(form(local(-DAY)), days), /future/);
    assert.throws(() => readItemFields(form(local(-10 * 60_000)), days), /future/);
    assert.throws(() => readItemFields(form("9999-12-31T23:59"), days), /future/);
  }
  assert.throws(() => readItemFields(form("0202-12-20T10:00")), /four-digit year/);
  assert.throws(() => readItemFields(form(local(61 * DAY)), REPORT_DAYS), /last 60 days/);
});
test("CF-001: the form accepts now and recent times", () => {
  for (const ms of [0, DAY, 59 * DAY]) assert.equal(readItemFields(form(local(ms)), REPORT_DAYS).occurredAt, new Date(local(ms)).toISOString());
});
test("CF-001: the server refuses invalid and future times without trusting the form", () => {
  const bad = [ago(-DAY / 2), ago(-10 * 60_000), "9999-12-31T23:59:00Z", "+202622-12-20T10:00:00Z", "202622-12-20T10:00:00Z", "0202-12-20T10:00:00Z", "2026-02-30T10:00:00Z", "2026-12-20T10:00"];
  for (const at of bad) {
    assert.equal(LostReportInput.safeParse({ ...lost, occurredAt: at }).success, false, `lost ${at}`);
    assert.equal(FoundItemInput.safeParse({ ...found, occurredAt: at }).success, false, `found ${at}`);
    assert.equal(QuickIntakeInput.safeParse({ ...deposit, foundAt: at }).success, false, `deposit ${at}`);
  }
});
test("CF-001: the server allows a phone clock that runs slightly ahead", () => {
  for (const at of [ago(0), ago(-60_000), ago(DAY)]) {
    assert.equal(LostReportInput.safeParse({ ...lost, occurredAt: at }).success, true);
    assert.equal(FoundItemInput.safeParse({ ...found, occurredAt: at }).success, true);
    assert.equal(QuickIntakeInput.safeParse({ ...deposit, foundAt: at }).success, true);
  }
});
test("a time typed on campus is saved as that campus moment, in winter and summer time", () => {
  const before = process.env.TZ;
  try {
    process.env.TZ = "America/Denver";
    assert.equal(readItemFields(form("2026-01-15T14:30")).occurredAt, "2026-01-15T21:30:00.000Z");
    assert.equal(readItemFields(form("2026-07-15T14:30")).occurredAt, "2026-07-15T20:30:00.000Z");
  } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
});
