import type { Candidate, InventoryRecord, InventorySummary, ReportSummary } from "@/types/contracts";
import { RecoveryRiskByCategory } from "@/types/recovery";
import {
  checkText, cleanCode, needsTwoPeople, neededChecks, RecoveryError, tagNumber, type CaseView, type ClaimDetail, type ClaimListItem, type ClaimState, type Evidence, type Flag,
  type HistoryEvent, type Location, type MatchView, type RecoveryClient, type Stage, type Suggestion,
} from "./client";

/**
 * Synthetic data for trying the screens without the campus system. Active only when
 * NEXT_PUBLIC_CF_DEMO=1, always labeled "Demo data" on screen, and kept in this browser only.
 * It follows the same review and pickup rules as the database.
 */
export const DEMO_INSTITUTION = "11111111-1111-4111-8111-111111111111";
const KEY = "cf-demo-v5";
const PASS_MINUTES = 10;

type Owner = "me" | "other";
interface DemoReport extends ReportSummary { owner: Owner }
/** `recordedBy`: who wrote the hidden detail. A drop-off has nobody until it is checked. */
interface DemoItem extends InventoryRecord { deskRecord: string; custodyNote: string | null; recordedBy: 1 | 2 | null }
interface DemoClaim {
  id: string; reportId: string; itemId: string; evidence: Evidence; status: ClaimState;
  createdAt: string; updatedAt: string; rejectReason: string | null; firstCheck: { by: number; at: string; flags: string } | null;
}
/** `claimId` keeps another student's steps out of a claim's own timeline. Without one, the event is about the item. */
interface DemoEvent extends HistoryEvent { claimId?: string; by?: 1 | 2 | "student"; reason?: string }
interface DemoPass { claimId: string; code: string; expiresAt: string; usedAt: string | null }
export interface DemoState {
  reports: DemoReport[]; items: DemoItem[]; claims: DemoClaim[]; passes: DemoPass[]; events: DemoEvent[];
  /** Reports whose owner has asked for matches. */
  searched: string[];
  /** "Not mine", as report id and item id. */
  dismissed: [report: string, item: string][];
  tipsSeen: boolean;
  /** Which of the two made-up staff members is using this browser. */
  staff: 1 | 2;
}

const LOCATIONS: Location[] = ["Library", "Student union", "Gym", "Cafeteria", "Lecture hall"].map((name, i) => ({
  id: `22222222-2222-4222-8222-00000000000${i + 1}`, name,
}));
const placeName = (id: string | null) => LOCATIONS.find((l) => l.id === id)?.name ?? null;
const uid = (kind: string, n: number) => `${kind.repeat(8)}-${kind.repeat(4)}-4${kind.repeat(3)}-8${kind.repeat(3)}-${n.toString(16).padStart(12, "0")}`;

const newCode = () => `${crypto.randomUUID()}${crypto.randomUUID()}`.replace(/-/g, "");
const reference = (id: string) => `CF-${id.replace(/-/g, "").slice(-10).toUpperCase()}`;

export function seed(now = Date.now()): DemoState {
  const ago = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
  const base = { institution_id: DEMO_INSTITUTION };
  const report = (n: number, owner: Owner, category: ReportSummary["category"], description: string, color: string, loc: number, h: number, status: ReportSummary["status"] = "claim_pending"): DemoReport =>
    ({ ...base, id: uid("a", n), owner, category, description, color, location_id: LOCATIONS[loc].id, occurred_at: ago(h), created_at: ago(h - 0.3), status });
  const item = (n: number, category: InventorySummary["category"], description: string, color: string, loc: number, h: number, deskRecord: string, custodyNote: string | null = null, status: InventorySummary["status"] = "available"): DemoItem =>
    ({ ...base, id: uid("b", n), category, description, color, location_id: LOCATIONS[loc].id, occurred_at: ago(h), created_at: ago(h), status, deskRecord, custodyNote, recordedBy: status === "unverified" ? null : 2, reference: reference(uid("b", n)), received_at: ago(h), received_location_id: LOCATIONS[1].id, storage_location: custodyNote });
  const claim = (n: number, r: DemoReport, i: DemoItem, h: number, evidence: Evidence, status: ClaimState = "submitted"): DemoClaim =>
    ({ id: uid("c", n), reportId: r.id, itemId: i.id, evidence, status, createdAt: ago(h), updatedAt: ago(h), rejectReason: null, firstCheck: null });

  const reports = [
    report(18, "me", "bags", "Black backpack", "Black", 0, 26),
    report(31, "other", "bags", "Dark school bag", "Black", 0, 30),
    report(19, "other", "electronics", "Silver over-ear headphones", "Silver", 1, 22),
    report(20, "other", "electronics", "13 inch laptop", "Gray", 4, 9),
    report(24, "other", "other", "Black folding umbrella", "Black", 3, 34),
    report(25, "other", "stationery", "Green notebook", "Green", 4, 60, "resolved"),
    report(26, "other", "clothing", "Blue rain jacket", "Blue", 1, 52, "resolved"),
    report(27, "other", "keys", "Keys on a red ring", "Red", 3, 7, "open"),
    report(28, "other", "bottles", "Blue water bottle", "Blue", 2, 4, "open"),
  ];
  const items = [
    item(18, "bags", "Black backpack with a front pocket", "Black", 0, 24, "Blue ink stain inside the front pocket. Small green patch under the left strap.", "Shelf B4"),
    item(19, "electronics", "Over-ear headphones", "Silver", 1, 20, "Letter M scratched inside the left cushion.", "Drawer 2"),
    item(20, "electronics", "13 inch laptop, no case", "Gray", 4, 8, "Mountain sticker on the underside.", "Safe"),
    item(21, "bags", "Gray backpack with two straps", "Gray", 2, 12, "Broken zip on the side pocket.", "Shelf B5"),
    item(22, "keys", "Two keys on a red ring", "Red", 3, 5, "Small dent on the ring.", "Key box"),
    item(23, "bottles", "Blue metal water bottle", "Blue", 2, 3, "Dent near the base.", "Shelf A1"),
    item(24, "other", "Black umbrella", "Black", 3, 32, "Name tag with the letters RK on the handle.", "Umbrella stand", "reserved"),
    item(25, "stationery", "Green notebook, A5", "Green", 4, 57, "Drawing of a cat on the last page.", null, "returned"),
    item(26, "clothing", "Blue rain jacket", "Blue", 1, 50, "Bus ticket in the inner pocket.", null, "returned"),
    item(28, "clothing", "Drop-off awaiting description", "Gray", 1, 0.4, "", null, "unverified"),
  ];
  const claims = [
    claim(18, reports[0], items[0], 1, { details: "There’s a blue ink stain inside the front pocket, and a small green patch under the left strap.", context: "I left it under a table on the second floor of the library." }),
    claim(31, reports[1], items[0], 2, { details: "It’s black and has my school books in it.", context: "Somewhere in the library, I think." }),
    claim(19, reports[2], items[1], 0.7, { details: "There’s an M scratched inside the left ear cushion.", context: "I took them off at lunch in the student union.", provenance: "I have the shop receipt with the model name." }),
    claim(20, reports[3], items[2], 0.3, { details: "It has a sticker of a mountain on the bottom.", context: "I left it on a seat after my morning lecture.", provenance: "The serial number is on my warranty email." }),
    claim(24, reports[4], items[6], 6, { details: "There’s a small tag with RK on the handle.", context: "I left it by the cafeteria door.", provenance: "RK are my initials, they’re on my student card." }, "approved"),
    claim(25, reports[5], items[7], 40, { details: "I drew a cat on the last page." }, "returned"),
    claim(26, reports[6], items[8], 30, { details: "My bus ticket is in the inner pocket.", context: "I hung it up in the student union." }, "returned"),
  ];
  const pass = (c: DemoClaim, usedHours: number): DemoPass => ({ claimId: c.id, code: newCode(), expiresAt: ago(usedHours - 0.1), usedAt: ago(usedHours) });
  const passes = [pass(claims[5], 33), pass(claims[6], 22)];
  for (const p of passes) claims.find((c) => c.id === p.claimId)!.updatedAt = p.usedAt!;
  const events: DemoEvent[] = [
    ...items.map((i) => ({ id: `seed-${i.id}`, at: i.created_at, itemId: i.id, by: 2 as const, text: i.status === "unverified" ? "Dropped off at the desk" : "Added to found items" })),
    ...claims.map((c) => ({ id: `seed-${c.id}`, at: c.createdAt, itemId: c.itemId, claimId: c.id, by: "student" as const, text: "Claim received" })),
    ...passes.map((p) => ({ id: `seed-${p.claimId}-back`, at: p.usedAt!, itemId: claims.find((c) => c.id === p.claimId)!.itemId, claimId: p.claimId, by: 2 as const, text: "Returned to the owner" })),
  ];
  return { reports, items, claims, passes, events, searched: reports.map((r) => r.id), dismissed: [], tipsSeen: false, staff: 1 };
}

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z]{3,}/g) ?? []);

/** Plain rules, labeled rules_only. This stands in for the AI service and never claims to be it. */
export function rank(report: ReportSummary, items: InventorySummary[]): Candidate[] {
  const wanted = words(report.description);
  return items
    .filter((i) => i.status === "available" && i.category === report.category)
    .map((i) => {
      const reasons = ["Same type of item"];
      let score = 0.3;
      const shared = [...words(i.description)].filter((w) => wanted.has(w)).length;
      if (shared) { score += Math.min(0.25, shared * 0.1); reasons.push("Similar description"); }
      if (report.color && i.color?.toLowerCase() === report.color.trim().toLowerCase()) { score += 0.2; reasons.push("Same color"); }
      if (report.location_id && i.location_id === report.location_id) { score += 0.15; reasons.push("Same part of campus"); }
      const hours = (Date.parse(i.occurred_at) - Date.parse(report.occurred_at)) / 3_600_000;
      if (hours >= 0 && hours <= 48) { score += 0.1; reasons.push("Handed in soon after"); }
      return { i, score, reasons };
    })
    .filter((m) => m.reasons.length > 1)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ i, score, reasons }, n) => ({
      id: i.id, rank: n + 1, score, description: i.description, category: i.category, color: i.color,
      locationLabel: placeName(i.location_id), reasons, method: "rules_only" as const, version: "demo-rules-1",
    }));
}

let memory: DemoState | null = null;
const listeners = new Set<() => void>();
function read(): DemoState {
  if (memory) return memory;
  try { memory = JSON.parse(localStorage.getItem(KEY) ?? "null") as DemoState | null; } catch { memory = null; }
  if (!memory) write(seed());
  return memory!;
}
function write(next: DemoState) {
  memory = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* Private mode: keep the copy in memory. */ }
  listeners.forEach((l) => l());
}
export function resetDemo() { write(seed()); }

/** Lets one person try the two-person review. Demo only: real staff each sign in themselves. */
export function switchDemoStaff() { const s = read(); write({ ...s, staff: s.staff === 1 ? 2 : 1 }); }

const fail = (code: "NOT_FOUND" | "CONFLICT" | "INVALID_INPUT", message: string): never => { throw new RecoveryError(code, message); };
function safe(i: DemoItem): InventoryRecord {
  const { deskRecord, custodyNote, recordedBy, ...record } = i;
  void deskRecord; void custodyNote; void recordedBy;
  return record;
}
const plain = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
function flagsOf(s: DemoState, c: DemoClaim): Flag[] {
  const others = s.claims.filter((o) => o.itemId === c.itemId && o.id !== c.id);
  const mine = (o: DemoClaim) => s.reports.find((r) => r.id === o.reportId)?.owner === "me";
  const flags: Flag[] = [];
  // A rejected rival still counts. Only a claim its own student took back doesn't.
  if (others.some((o) => o.status !== "withdrawn" && !(mine(o) && mine(c)))) flags.push("competing_claim");
  if (c.evidence.details.trim().length >= 15 && others.some((o) => plain(o.evidence.details) === plain(c.evidence.details))) flags.push("duplicate_evidence");
  return flags;
}
const newest = (s: DemoState, reportId: string) => s.claims.filter((c) => c.reportId === reportId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
/** Not a judgment on the proof: the student took it back, or the desk freed the item again. */
const mayClaimAgain = (c: DemoClaim) => c.status === "withdrawn" || (c.status === "rejected" && ["item_reserved_elsewhere", "approval_revoked"].includes(c.rejectReason ?? ""));
function matchView(s: DemoState, r: DemoReport): MatchView {
  const own = s.reports.filter((o) => o.owner === r.owner).map((o) => o.id), looked = s.searched.includes(r.id), canRun = !newest(s, r.id).length;
  const ruledOut = new Set(s.dismissed.filter(([report]) => report === r.id).map(([, item]) => item));
  const dismissed = s.items.filter((i) => ruledOut.has(i.id) && i.status === "available").length;
  const found = looked ? rank(r, s.items.filter((i) => !ruledOut.has(i.id))) : [];
  // One claim per person and item, whichever report it came from.
  const spent = found.flatMap((m) => s.claims.filter((c) => c.itemId === m.id && own.includes(c.reportId) && !mayClaimAgain(c)).slice(-1));
  const candidates = found.filter((m) => !spent.some((c) => c.itemId === m.id));
  return { state: candidates.length ? "matched" : looked ? "no_match" : "not_run", candidates, canRun, dismissed, claimedBefore: spent.map((c) => ({ reportId: c.reportId, status: c.status })) };
}
const savedMatches = (s: DemoState, r: DemoReport): Candidate[] => matchView(s, r).candidates;

export function caseOf(s: DemoState, r: DemoReport): CaseView {
  const claim = newest(s, r.id)[0];
  let stage: Stage = r.status === "open" && savedMatches(s, r).length ? "match" : "reported";
  if (claim?.status === "submitted") stage = "review";
  if (claim?.status === "approved") stage = "ready";
  if (claim?.status === "returned") stage = "returned";
  return {
    report: r, stage, closed: r.status === "closed", canSearch: !claim, locationName: placeName(r.location_id),
    notice: r.status === "open" && (claim?.status === "rejected" || claim?.status === "withdrawn") ? claim.status : null,
    returnedAt: s.passes.find((p) => p.claimId === claim?.id && p.usedAt)?.usedAt ?? null,
  };
}

const pictures = new Map<string, { id: string; url: string }[]>();

export function demoClient(): RecoveryClient {
  const list = (s: DemoState, c: DemoClaim): ClaimListItem => {
    const item = s.items.find((i) => i.id === c.itemId)!;
    return {
      id: c.id, reportId: c.reportId, status: c.status, risk: RecoveryRiskByCategory[item.category], item: safe(item), submittedAt: c.createdAt,
      competing: s.claims.filter((o) => o.itemId === c.itemId && o.id !== c.id && o.status === "submitted").length,
    };
  };
  const claimIn = (s: DemoState, id: string) => s.claims.find((c) => c.id === id) ?? fail("NOT_FOUND", "We couldn’t find this claim.");
  const event = (itemId: string, text: string, by: DemoEvent["by"], claimId?: string, reason?: string): DemoEvent => ({ id: crypto.randomUUID(), at: new Date().toISOString(), itemId, text, by, claimId, reason });
  const change = (c: DemoClaim, fields: Partial<DemoClaim>): DemoClaim => ({ ...c, ...fields, updatedAt: new Date().toISOString() });
  const myReport = (s: DemoState, id: string) => s.reports.find((r) => r.id === id && r.owner === "me") ?? fail("NOT_FOUND", "We couldn’t find this report.");
  const reportsWith = (s: DemoState, ids: string[], status: ReportSummary["status"]) => s.reports.map((r) => ids.includes(r.id) ? { ...r, status } : r);
  const passFor = (s: DemoState, raw: string): DemoPass => {
    const code = cleanCode(raw);
    const pass = s.passes.find((p) => p.code === code) ?? fail("CONFLICT", "This pass isn’t valid. Don’t hand anything over. Ask the student for a new pass.");
    if (pass.usedAt) fail("CONFLICT", "This pass was already used. Don’t hand anything over.");
    if (Date.parse(pass.expiresAt) <= Date.now()) fail("CONFLICT", "This pass has expired. Ask the student for a new one.");
    return pass;
  };
  const add = (fields: Pick<DemoItem, "category" | "description" | "color" | "location_id" | "occurred_at" | "status" | "deskRecord" | "custodyNote" | "received_location_id" | "storage_location">, text: string) => {
    const s = read(), id = crypto.randomUUID(), now = new Date().toISOString();
    const i: DemoItem = { ...fields, recordedBy: fields.status === "unverified" ? null : s.staff, id, institution_id: DEMO_INSTITUTION, created_at: now, received_at: now, reference: reference(id) };
    write({ ...s, items: [...s.items, i], events: [...s.events, event(id, text, s.staff)] });
    return safe(i);
  };

  return {
    demo: true,
    institutionId: DEMO_INSTITUTION,
    locations: async () => LOCATIONS,
    tipsSeen: async () => read().tipsSeen,
    markTipsSeen: async () => { write({ ...read(), tipsSeen: true }); },
    desks: async () => [LOCATIONS[0], LOCATIONS[1]],
    cases: async () => { const s = read(); return s.reports.filter((r) => r.owner === "me").map((r) => caseOf(s, r)).sort((a, b) => b.report.created_at.localeCompare(a.report.created_at)); },
    caseById: async (id) => { const s = read(); return caseOf(s, myReport(s, id)); },
    createReport: async (input) => {
      const s = read();
      const r: DemoReport = {
        id: crypto.randomUUID(), institution_id: DEMO_INSTITUTION, owner: "me", category: input.category, description: input.description,
        color: input.color ?? null, location_id: input.locationId ?? null, occurred_at: input.occurredAt, status: "open", created_at: new Date().toISOString(),
      };
      write({ ...s, reports: [...s.reports, r] });
      return r;
    },
    matches: async (id) => {
      const s = read();
      return matchView(s, myReport(s, id));
    },
    runMatches: async (id) => {
      const s = read(), r = myReport(s, id);
      if (newest(s, id).length) fail("CONFLICT", "This report already has a claim, so its matches can’t be searched again.");
      const next = { ...s, searched: [...new Set([...s.searched, id])] };
      write(next);
      return matchView(next, r);
    },
    dismiss: async (id, items) => {
      const s = read();
      if (myReport(s, id).status !== "open") fail("CONFLICT", "These suggestions have changed since you opened them. Look at the list again.");
      write({ ...s, dismissed: [...s.dismissed.filter(([report, item]) => report !== id || !items.includes(item)), ...items.map((item): [string, string] => [id, item])] });
    },
    restoreDismissed: async (id) => {
      const s = read(); myReport(s, id);
      write({ ...s, dismissed: s.dismissed.filter(([report]) => report !== id) });
    },
    submitClaim: async (reportId, itemId, evidence) => {
      const s = read(); myReport(s, reportId);
      if (newest(s, reportId).some((c) => ["submitted", "approved", "returned"].includes(c.status))) fail("CONFLICT", "You already have an open claim for this report.");
      const item = s.items.find((i) => i.id === itemId);
      if (item?.status !== "available") return fail("CONFLICT", "This item isn’t available anymore.");
      if (s.claims.some((c) => c.itemId === itemId && s.reports.find((r) => r.id === c.reportId)?.owner === "me" && !mayClaimAgain(c))) fail("CONFLICT", "You’ve already claimed this item.");
      const risk = RecoveryRiskByCategory[item.category];
      if (evidence.details.trim().length < 8 || (risk !== "low" && !evidence.context) || (risk === "high" && !evidence.provenance)) fail("INVALID_INPUT", "Your proof isn’t complete. Check every box and try again.");
      const c: DemoClaim = { id: crypto.randomUUID(), reportId, itemId, evidence, status: "submitted", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), rejectReason: null, firstCheck: null };
      write({ ...s, claims: [...s.claims, c], events: [...s.events, event(itemId, "Claim received", "student", c.id)], reports: s.reports.map((r) => r.id === reportId ? { ...r, status: "claim_pending" } : r) });
    },
    withdraw: async (reportId) => {
      const s = read(); myReport(s, reportId);
      const c = newest(s, reportId).find((x) => x.status === "submitted") ?? fail("CONFLICT", "The desk has already decided this claim, so it can’t be withdrawn.");
      write({ ...s, claims: s.claims.map((o) => o.id === c.id ? change(o, { status: "withdrawn" }) : o), reports: reportsWith(s, [reportId], "open"), events: [...s.events, event(c.itemId, "Claim withdrawn", "student", c.id)] });
    },
    closeReport: async (id) => {
      const s = read();
      if (myReport(s, id).status !== "open") fail("CONFLICT", "Only an open report can be closed.");
      write({ ...s, reports: reportsWith(s, [id], "closed") });
    },
    createPass: async (reportId) => {
      const s = read(); myReport(s, reportId);
      const c = newest(s, reportId).find((x) => x.status === "approved") ?? fail("CONFLICT", "This item isn’t ready for pickup. Ask at the campus desk.");
      const pass: DemoPass = { claimId: c.id, code: newCode(), expiresAt: new Date(Date.now() + PASS_MINUTES * 60_000).toISOString(), usedAt: null };
      write({ ...s, passes: [...s.passes.filter((p) => p.claimId !== c.id), pass], events: [...s.events, event(c.itemId, "Pickup pass created", "student", c.id)] });
      return { code: pass.code, expiresAt: pass.expiresAt };
    },
    inventory: async () => read().items.map(safe).sort((a, b) => b.created_at.localeCompare(a.created_at)),
    deposits: async () => read().items.filter((i) => i.status === "unverified").map(safe).sort((a, b) => a.created_at.localeCompare(b.created_at)),
    item: async (id) => safe(read().items.find((i) => i.id === id) ?? fail("NOT_FOUND", "We couldn’t find this item.")),
    registerFound: async (input) => add({
      category: input.category, description: input.description, color: input.color ?? null, location_id: input.locationId ?? null, occurred_at: input.occurredAt,
      status: "available", deskRecord: input.privateEvidence, custodyNote: input.custodyNote ?? null, received_location_id: null, storage_location: null,
    }, "Added to found items"),
    quickIntake: async (input) => add({
      category: input.category, description: input.description || "Drop-off awaiting description", color: input.color ?? null, location_id: input.foundLocationId ?? null,
      occurred_at: input.foundAt ?? new Date().toISOString(), status: "unverified", deskRecord: "", custodyNote: null,
      received_location_id: input.receivedLocationId, storage_location: input.storageLocation ?? null,
    }, "Dropped off at the desk"),
    addPhoto: async (id, photo) => { pictures.set(id, [...(pictures.get(id) ?? []), { id: crypto.randomUUID(), url: URL.createObjectURL(photo) }]); },
    photos: async (id) => pictures.get(id) ?? [],
    verifyDeposit: async (id, input) => {
      const s = read();
      if (s.items.find((i) => i.id === id)?.status !== "unverified") fail("CONFLICT", "Someone has already checked this item.");
      write({
        ...s, events: [...s.events, event(id, "Checked by staff", s.staff)],
        items: s.items.map((i) => i.id === id ? {
          ...i, status: "available", recordedBy: s.staff, description: input.description, deskRecord: input.privateEvidence, storage_location: input.storageLocation,
          category: input.category ?? i.category, color: input.color || i.color, location_id: input.foundLocationId ?? i.location_id,
        } : i),
      });
    },
    pendingClaims: async () => read().claims.filter((c) => c.status === "submitted").length,
    pickups: async () => { const s = read(); return s.claims.filter((c) => c.status === "approved").map((c) => list(s, c)); },
    claims: async () => { const s = read(); return s.claims.filter((c) => c.status === "submitted" || c.status === "approved").map((c) => list(s, c)).sort((a, b) => a.submittedAt.localeCompare(b.submittedAt)); },
    pastClaims: async ({ statuses, search, after }) => {
      const s = read(), wanted = search.trim().toLowerCase();
      const rows = s.claims.map((c) => { const i = s.items.find((x) => x.id === c.itemId)!; return {
        id: c.id, reportId: c.reportId, tag: tagNumber(c.reportId), status: c.status, submittedAt: c.createdAt, updatedAt: c.updatedAt, reason: c.rejectReason,
        item: { description: i.description, category: i.category, reference: i.reference },
      }; }).filter((c) => (!statuses.length || statuses.includes(c.status))
        && (!wanted || c.tag === wanted.replace(/^#/, "") || `${c.item.reference}\n${c.item.description}`.toLowerCase().includes(wanted)))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
      const start = after ? rows.findIndex((c) => c.id === after.id) + 1 : 0;
      return { claims: rows.slice(start, start + 25), more: rows.length > start + 25 };
    },
    claimById: async (id): Promise<ClaimDetail> => {
      const s = read(), c = claimIn(s, id), item = s.items.find((i) => i.id === c.itemId)!, flags = flagsOf(s, c);
      const checked = c.firstCheck?.flags === flags.join(",") ? c.firstCheck : null;
      return {
        ...list(s, c), flags, evidence: { details: c.evidence.details, context: c.evidence.context ?? null, provenance: c.evidence.provenance ?? null },
        deskRecord: item.deskRecord, custodyNote: item.storage_location ?? item.custodyNote, locationName: placeName(item.location_id),
        otherClaimIds: s.claims.filter((o) => o.itemId === c.itemId && o.id !== id && o.status === "submitted").map((o) => o.id),
        recordedByMe: item.recordedBy === s.staff, firstCheck: checked && { at: checked.at, mine: checked.by === s.staff }, rejectReason: c.rejectReason,
        timeline: s.events.filter((e) => e.itemId === c.itemId && (!e.claimId || e.claimId === c.id)).sort((a, b) => a.at.localeCompare(b.at))
          .map(({ at, text, by, reason }) => ({ at, text, reason: reason ?? null, by: by === "student" ? "The student" : by === s.staff ? "You" : `staff${by}@campus.example` })),
      };
    },
    review: async (id, review) => {
      const s = read(), c = claimIn(s, id), item = s.items.find((i) => i.id === c.itemId)!, flags = flagsOf(s, c), risk = RecoveryRiskByCategory[item.category];
      if (c.status !== "submitted") fail("CONFLICT", "Someone already decided this claim.");
      const reopen = (ids: string[]) => reportsWith(s, ids, "open");
      if (review.action === "reject") {
        return write({
          ...s, claims: s.claims.map((o) => o.id === id ? change(o, { status: "rejected", rejectReason: review.reason }) : o),
          reports: reopen([c.reportId]), events: [...s.events, event(item.id, "Claim rejected", s.staff, id, review.reason)],
        });
      }
      if (!neededChecks(risk, flags).every((x) => review.checks.includes(x))) fail("CONFLICT", "Confirm every check first.");
      const others = c.firstCheck && c.firstCheck.by !== s.staff ? 2 : 1;
      if (review.action === "verify") {
        return write({ ...s, events: [...s.events, event(item.id, checkText("checks_verified", others), s.staff, id)], claims: s.claims.map((o) => o.id === id ? { ...o, firstCheck: { by: s.staff, at: new Date().toISOString(), flags: flags.join(",") } } : o) });
      }
      if (needsTwoPeople(risk, flags, item.recordedBy === s.staff) && (c.firstCheck?.flags !== flags.join(",") || c.firstCheck.by === s.staff)) fail("CONFLICT", "Another staff member has to do the first check.");
      if (item.status !== "available") fail("CONFLICT", "This item is already reserved for another claim.");
      const rivals = s.claims.filter((o) => o.itemId === item.id && o.id !== id && o.status === "submitted");
      write({
        ...s,
        claims: s.claims.map((o) => o.id === id ? change(o, { status: "approved" }) : rivals.includes(o) ? change(o, { status: "rejected", rejectReason: "item_reserved_elsewhere" }) : o),
        items: s.items.map((i) => i.id === item.id ? { ...i, status: "reserved" } : i),
        reports: reopen(rivals.map((o) => o.reportId)),
        events: [...s.events, event(item.id, checkText("claim_approved", others), s.staff, id), ...rivals.map((o) => event(item.id, "Claim rejected", s.staff, o.id, "item_reserved_elsewhere"))],
      });
    },
    revoke: async (id) => {
      const s = read(), c = claimIn(s, id);
      if (c.status !== "approved") fail("CONFLICT", "This approval can’t be taken back. The item may already be with its owner.");
      // Claims closed only because of this approval return to the queue. Nobody is approved in their place.
      const back = s.claims.filter((o) => o.itemId === c.itemId && o.id !== id && o.status === "rejected" && o.rejectReason === "item_reserved_elsewhere"
        && s.reports.find((r) => r.id === o.reportId)?.status === "open");
      write({
        ...s, claims: s.claims.map((o) => o.id === id ? change(o, { status: "rejected", rejectReason: "approval_revoked", firstCheck: null })
          : back.includes(o) ? change(o, { status: "submitted", rejectReason: null, firstCheck: null }) : o),
        items: s.items.map((i) => i.id === c.itemId ? { ...i, status: "available" } : i),
        reports: reportsWith({ ...s, reports: reportsWith(s, [c.reportId], "open") }, back.map((o) => o.reportId), "claim_pending"),
        passes: s.passes.filter((p) => p.claimId !== id),
        events: [...s.events, event(c.itemId, "Approval taken back", s.staff, id), ...back.map((o) => event(c.itemId, "Claim reopened", s.staff, o.id))],
      });
    },
    reopen: async (id) => {
      const s = read(), c = claimIn(s, id);
      if (c.status !== "rejected" || s.items.find((i) => i.id === c.itemId)?.status !== "available" || s.reports.find((r) => r.id === c.reportId)?.status !== "open") {
        fail("CONFLICT", "This claim can’t be reopened. The item may be reserved or returned, or the student closed the report or sent a newer claim.");
      }
      write({
        ...s, claims: s.claims.map((o) => o.itemId !== c.itemId ? o : o.id === id ? change(o, { status: "submitted", rejectReason: null, firstCheck: null }) : { ...o, firstCheck: null }),
        reports: reportsWith(s, [c.reportId], "claim_pending"), events: [...s.events, event(c.itemId, "Claim reopened", s.staff, id)],
      });
    },
    previewHandover: async (raw) => {
      const s = read(), pass = passFor(s, raw), item = s.items.find((i) => i.id === claimIn(s, pass.claimId).itemId)!;
      return { item: safe(item), keptAt: item.storage_location ?? item.custodyNote, email: s.reports.find((r) => r.id === claimIn(s, pass.claimId).reportId)?.owner === "me" ? "you@campus.example" : "student@campus.example", expiresAt: pass.expiresAt };
    },
    handover: async (raw) => {
      const s = read(), pass = passFor(s, raw);
      const c = claimIn(s, pass.claimId), at = new Date().toISOString();
      write({
        ...s,
        passes: s.passes.map((p) => p === pass ? { ...p, usedAt: at } : p),
        claims: s.claims.map((o) => o.id === c.id ? change(o, { status: "returned" }) : o),
        items: s.items.map((i) => i.id === c.itemId ? { ...i, status: "returned" } : i),
        reports: s.reports.map((r) => r.id === c.reportId ? { ...r, status: "resolved" } : r),
        events: [...s.events, event(c.itemId, "Returned to the owner", s.staff, c.id)],
      });
      return { itemName: s.items.find((i) => i.id === c.itemId)!.description, at };
    },
    suggestions: async (): Promise<Suggestion[]> => {
      const s = read();
      const busy = new Set(s.claims.filter((c) => c.status !== "rejected" && c.status !== "withdrawn").map((c) => c.reportId));
      return s.reports.filter((r) => r.status === "open" && !busy.has(r.id)).map((r) => {
        const { id, institution_id, category, description, color, location_id, occurred_at, status, created_at } = r;
        return {
          report: { id, institution_id, category, description, color, location_id, occurred_at, status, created_at },
          locationName: placeName(r.location_id), candidates: rank(r, s.items),
        };
      }).sort((a, b) => b.candidates.length - a.candidates.length || b.report.created_at.localeCompare(a.report.created_at));
    },
    totals: async () => null,
    period: async (from) => {
      const s = read(), since = (iso: string) => !from || Date.parse(iso) >= Date.parse(from), itemOf = (p: DemoPass) => s.items.find((i) => i.id === claimIn(s, p.claimId).itemId)!;
      const logged = s.items.filter((i) => since(i.received_at)), back = s.passes.filter((p) => p.usedAt && since(p.usedAt));
      const hours = back.map((p) => (Date.parse(p.usedAt!) - Date.parse(itemOf(p).received_at)) / 3_600_000).sort((x, y) => x - y), mid = hours.length >> 1;
      return {
        logged: logged.length, returned: back.length, medianHours: hours.length ? (hours.length % 2 ? hours[mid] : (hours[mid - 1] + hours[mid]) / 2) : null,
        places: LOCATIONS.map((l) => ({ name: l.name, n: logged.filter((i) => i.location_id === l.id).length })).filter((x) => x.n).sort((x, y) => y.n - x.n), placeUnknown: logged.filter((i) => !i.location_id).length,
      };
    },
    history: async () => {
      const s = read();
      return s.events.map((e) => ({ ...e, itemName: s.items.find((i) => i.id === e.itemId)?.description })).sort((a, b) => b.at.localeCompare(a.at));
    },
    subscribe: (onChange) => {
      const other = (e: StorageEvent) => { if (e.key === KEY) { memory = null; onChange(); } };
      listeners.add(onChange); window.addEventListener("storage", other);
      return () => { listeners.delete(onChange); window.removeEventListener("storage", other); };
    },
  };
}
