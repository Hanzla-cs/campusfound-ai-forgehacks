import type { Candidate, InventorySummary, ReportSummary } from "@/types/contracts";
import {
  RecoveryError, type CaseView, type ClaimDetail, type ClaimListItem, type ClaimState, type HistoryEvent,
  type Location, type RecoveryClient, type Stage, type Suggestion,
} from "./client";

/**
 * Synthetic data for the steps whose endpoints are still planned. Active only when
 * NEXT_PUBLIC_CF_DEMO=1, always labeled "Demo data" on screen, and kept in this browser only.
 */
export const DEMO_INSTITUTION = "11111111-1111-4111-8111-111111111111";
const KEY = "cf-demo-v2";
const PASS_HOURS = 4;

type Owner = "me" | "other";
interface DemoReport extends ReportSummary { owner: Owner }
interface DemoItem extends InventorySummary { deskRecord: string; custodyNote: string | null }
interface DemoClaim {
  id: string; reportId: string; itemId: string; evidence: string; status: ClaimState;
  createdAt: string; decisionReason: string | null;
}
interface DemoPass { claimId: string; code: string; expiresAt: string; usedAt: string | null }
export interface DemoState {
  reports: DemoReport[]; items: DemoItem[]; claims: DemoClaim[]; passes: DemoPass[]; events: HistoryEvent[];
}

const LOCATIONS: Location[] = ["Library", "Student union", "Gym", "Cafeteria", "Lecture hall"].map((name, i) => ({
  id: `22222222-2222-4222-8222-00000000000${i + 1}`, name,
}));
const placeName = (id: string | null) => LOCATIONS.find((l) => l.id === id)?.name ?? null;
const uid = (kind: string, n: number) => `${kind.repeat(8)}-${kind.repeat(4)}-4${kind.repeat(3)}-8${kind.repeat(3)}-${n.toString(16).padStart(12, "0")}`;

export function seed(now = Date.now()): DemoState {
  const ago = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
  const base = { institution_id: DEMO_INSTITUTION };
  const report = (n: number, owner: Owner, category: ReportSummary["category"], description: string, color: string, loc: number, h: number, status: ReportSummary["status"] = "claim_pending"): DemoReport =>
    ({ ...base, id: uid("a", n), owner, category, description, color, location_id: LOCATIONS[loc].id, occurred_at: ago(h), created_at: ago(h - 0.3), status });
  const item = (n: number, category: InventorySummary["category"], description: string, color: string, loc: number, h: number, deskRecord: string, custodyNote: string | null = null, status: InventorySummary["status"] = "available"): DemoItem =>
    ({ ...base, id: uid("b", n), category, description, color, location_id: LOCATIONS[loc].id, occurred_at: ago(h), created_at: ago(h), status, deskRecord, custodyNote });
  const claim = (n: number, r: DemoReport, i: DemoItem, h: number, evidence: string, status: ClaimState = "submitted", decisionReason: string | null = null): DemoClaim =>
    ({ id: uid("c", n), reportId: r.id, itemId: i.id, evidence, status, createdAt: ago(h), decisionReason });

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
  ];
  const claims = [
    claim(18, reports[0], items[0], 1, "There’s a blue ink stain inside the front pocket, and a small green patch under the left strap."),
    claim(31, reports[1], items[0], 2, "It’s black and has my school books in it."),
    claim(19, reports[2], items[1], 0.7, "There’s an M scratched inside the left ear cushion."),
    claim(20, reports[3], items[2], 0.3, "It has a sticker of a mountain on the bottom."),
    claim(24, reports[4], items[6], 6, "There’s a small tag with RK on the handle.", "approved", "Initials match the desk record"),
    claim(25, reports[5], items[7], 40, "I drew a cat on the last page.", "returned", "Drawing matches"),
    claim(26, reports[6], items[8], 30, "My bus ticket is in the inner pocket.", "returned", "Ticket matches"),
  ];
  const pass = (c: DemoClaim, usedHours: number | null): DemoPass => ({
    claimId: c.id, code: `DEMO-${crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`,
    expiresAt: usedHours === null ? ago(-PASS_HOURS) : ago(usedHours - 1), usedAt: usedHours === null ? null : ago(usedHours),
  });
  const passes = [pass(claims[4], null), pass(claims[5], 33), pass(claims[6], 22)];
  const events = items.map((i) => ({ id: `seed-${i.id}`, at: i.created_at, itemId: i.id, text: "Added to found items" }))
    .concat(claims.map((c) => ({ id: `seed-${c.id}`, at: c.createdAt, itemId: c.itemId, text: "Claim received" })))
    .concat(passes.filter((p) => p.usedAt).map((p) => ({ id: `seed-${p.claimId}-back`, at: p.usedAt!, itemId: claims.find((c) => c.id === p.claimId)!.itemId, text: "Returned to the owner" })));
  return { reports, items, claims, passes, events };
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

const fail = (code: "NOT_FOUND" | "CONFLICT" | "INVALID_INPUT", message: string): never => { throw new RecoveryError(code, message); };
function safe(i: DemoItem): InventorySummary {
  const { id, institution_id, category, description, color, location_id, occurred_at, created_at, status } = i;
  return { id, institution_id, category, description, color, location_id, occurred_at, created_at, status };
}

export function caseOf(s: DemoState, r: DemoReport, now = Date.now()): CaseView {
  const mine = s.claims.filter((c) => c.reportId === r.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const claim = mine[0];
  const pass = claim ? s.passes.filter((p) => p.claimId === claim.id).at(-1) : undefined;
  const expired = !!pass && !pass.usedAt && Date.parse(pass.expiresAt) <= now;
  let stage: Stage = rank(r, s.items).length ? "match" : "reported";
  if (claim?.status === "submitted") stage = "review";
  if (claim?.status === "approved") stage = "ready";
  if (claim?.status === "returned") stage = "returned";
  return {
    report: r, stage, closed: r.status === "closed", locationName: placeName(r.location_id),
    notice: claim?.status === "rejected" ? "rejected" : expired ? "expired" : null,
    pickup: claim?.status === "approved" && pass && !expired ? { code: pass.code, expiresAt: pass.expiresAt } : null,
    returnedAt: pass?.usedAt ?? null,
  };
}

export function demoClient(): RecoveryClient {
  const list = (s: DemoState, c: DemoClaim): ClaimListItem => {
    const item = s.items.find((i) => i.id === c.itemId)!;
    return {
      id: c.id, reportId: c.reportId, status: c.status, item: safe(item), submittedAt: c.createdAt,
      competing: s.claims.filter((o) => o.itemId === c.itemId && o.id !== c.id && o.status === "submitted").length,
    };
  };
  const claimIn = (s: DemoState, id: string) => s.claims.find((c) => c.id === id) ?? fail("NOT_FOUND", "We couldn’t find this claim.");
  const event = (itemId: string, text: string): HistoryEvent => ({ id: crypto.randomUUID(), at: new Date().toISOString(), itemId, text });
  const myReport = (s: DemoState, id: string) => s.reports.find((r) => r.id === id && r.owner === "me") ?? fail("NOT_FOUND", "We couldn’t find this report.");

  return {
    demo: true,
    institutionId: DEMO_INSTITUTION,
    locations: async () => LOCATIONS,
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
      const s = read(); const r = myReport(s, id);
      const tried = new Set(s.claims.filter((c) => c.reportId === id).map((c) => c.itemId));
      const candidates = rank(r, s.items.filter((i) => !tried.has(i.id)));
      return { state: candidates.length ? "matched" : "no_match", candidates };
    },
    submitClaim: async (reportId, itemId, evidence) => {
      const s = read(); myReport(s, reportId);
      if (s.claims.some((c) => c.reportId === reportId && ["submitted", "approved", "returned"].includes(c.status))) fail("CONFLICT", "You already have an open claim for this report.");
      const item = s.items.find((i) => i.id === itemId);
      if (item?.status !== "available") fail("CONFLICT", "This item isn’t available anymore.");
      const c: DemoClaim = { id: crypto.randomUUID(), reportId, itemId, evidence, status: "submitted", createdAt: new Date().toISOString(), decisionReason: null };
      write({ ...s, claims: [...s.claims, c], events: [...s.events, event(itemId, "Claim received")], reports: s.reports.map((r) => r.id === reportId ? { ...r, status: "claim_pending" } : r) });
    },
    inventory: async () => read().items.map(safe).sort((a, b) => b.created_at.localeCompare(a.created_at)),
    registerFound: async (input) => {
      const s = read();
      const i: DemoItem = {
        id: crypto.randomUUID(), institution_id: DEMO_INSTITUTION, category: input.category, description: input.description, color: input.color ?? null,
        location_id: input.locationId ?? null, occurred_at: input.occurredAt, created_at: new Date().toISOString(), status: "available",
        deskRecord: input.privateEvidence, custodyNote: input.custodyNote ?? null,
      };
      write({ ...s, items: [...s.items, i], events: [...s.events, event(i.id, "Added to found items")] });
      return safe(i);
    },
    claims: async () => { const s = read(); return s.claims.map((c) => list(s, c)).sort((a, b) => a.submittedAt.localeCompare(b.submittedAt)); },
    claimById: async (id): Promise<ClaimDetail> => {
      const s = read(); const c = claimIn(s, id); const item = s.items.find((i) => i.id === c.itemId)!;
      const report = s.reports.find((r) => r.id === c.reportId)!;
      const pass = s.passes.filter((p) => p.claimId === id).at(-1);
      return {
        ...list(s, c), evidence: c.evidence, deskRecord: item.deskRecord, custodyNote: item.custodyNote, locationName: placeName(item.location_id),
        reasons: rank(report, [{ ...safe(item), status: "available" }])[0]?.reasons ?? [],
        otherClaimIds: s.claims.filter((o) => o.itemId === c.itemId && o.id !== id && o.status === "submitted").map((o) => o.id),
        decisionReason: c.decisionReason,
        pickup: pass ? { expiresAt: pass.expiresAt, used: !!pass.usedAt } : null,
      };
    },
    decide: async (id, decision, reason) => {
      const s = read(); const c = claimIn(s, id); const item = s.items.find((i) => i.id === c.itemId)!;
      if (c.status !== "submitted") fail("CONFLICT", "Someone already decided this claim.");
      const approve = decision === "approve";
      if (approve && item.status !== "available") fail("CONFLICT", "This item is already reserved for another claim.");
      write({
        ...s,
        claims: s.claims.map((o) => o.id === id ? { ...o, status: approve ? "approved" : "rejected", decisionReason: reason } : o),
        items: s.items.map((i) => approve && i.id === item.id ? { ...i, status: "reserved" } : i),
        reports: s.reports.map((r) => !approve && r.id === c.reportId ? { ...r, status: "open" } : r),
        events: [...s.events, event(item.id, approve ? "Claim approved, item reserved" : "Claim rejected")],
      });
    },
    issuePickup: async (id) => {
      const s = read(); const c = claimIn(s, id);
      if (c.status !== "approved") fail("CONFLICT", "Approve the claim first.");
      const code = `DEMO-${crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`;
      const pass: DemoPass = { claimId: id, code, expiresAt: new Date(Date.now() + PASS_HOURS * 3_600_000).toISOString(), usedAt: null };
      write({ ...s, passes: [...s.passes.filter((p) => p.claimId !== id), pass], events: [...s.events, event(c.itemId, "Pickup pass created")] });
    },
    handover: async (raw) => {
      const s = read(); const code = raw.trim().toUpperCase();
      const pass = s.passes.find((p) => p.code === code) ?? fail("NOT_FOUND", "This pass isn’t valid. Check the code and try again.");
      if (pass.usedAt) fail("CONFLICT", "This pass was already used. Don’t hand anything over.");
      if (Date.parse(pass.expiresAt) <= Date.now()) fail("CONFLICT", "This pass has expired. Create a new one from the claim.");
      const c = claimIn(s, pass.claimId); const at = new Date().toISOString();
      const next: DemoState = {
        ...s,
        passes: s.passes.map((p) => p.code === code ? { ...p, usedAt: at } : p),
        claims: s.claims.map((o) => o.id === c.id ? { ...o, status: "returned" } : o),
        items: s.items.map((i) => i.id === c.itemId ? { ...i, status: "returned" } : i),
        reports: s.reports.map((r) => r.id === c.reportId ? { ...r, status: "resolved" } : r),
        events: [...s.events, event(c.itemId, "Returned to the owner")],
      };
      write(next);
      return list(next, next.claims.find((o) => o.id === c.id)!);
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
    analytics: async () => {
      const s = read();
      const hours = s.passes.filter((p) => p.usedAt).map((p) => {
        const item = s.items.find((i) => i.id === s.claims.find((c) => c.id === p.claimId)!.itemId)!;
        return (Date.parse(p.usedAt!) - Date.parse(item.created_at)) / 3_600_000;
      });
      return {
        handedIn: s.items.length, returned: s.items.filter((i) => i.status === "returned").length,
        averageHours: hours.length ? hours.reduce((a, b) => a + b, 0) / hours.length : null,
        rejected: s.claims.filter((c) => c.status === "rejected").length,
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
