import type { z } from "zod";
import {
  CandidateList, LocationList, MatchRunResult,
  type ApiResult, type Candidate, type CurrentUser, type ErrorCode, type FoundItemInput, type InventoryRecord, type ItemImage,
  type LostReportInput, type QuickIntakeInput, type ReportSummary, type VerifyDepositInput,
} from "@/types/contracts";
import {
  ClaimList, PickupAuthorization, RecoveryAnalytics, RecoveryReceipt, StaffClaimDetail,
  type ClaimAction, type ClaimSubmission, type ClaimSummary, type VerificationCheck,
} from "@/types/recovery";

/** Where an item is on its way back. Always derived from server state, never set by the UI. */
export const STAGES = ["reported", "match", "review", "ready", "returned"] as const;
export type Stage = (typeof STAGES)[number];

export type Risk = ClaimSummary["risk"];
export type Flag = StaffClaimDetail["flags"][number];
export type Check = z.infer<typeof VerificationCheck>;
export type Evidence = ClaimSubmission["privateEvidence"];
export type RejectReason = Extract<ClaimAction, { action: "reject" }>["reason"];
export type Review = { action: "verify" | "approve"; checks: Check[] } | { action: "reject"; reason: RejectReason };

export interface Location { id: string; name: string }
/** Shown once to the student who asked for it. Never stored, logged or put in a URL. */
export interface PickupPass { code: string; expiresAt: string }
export interface CaseView {
  report: ReportSummary;
  stage: Stage;
  closed: boolean;
  notice: "rejected" | null;
  locationName: string | null;
  returnedAt: string | null;
}
/** "not_run" means nobody has looked yet, which is different from looking and finding nothing. */
export interface MatchView { state: "matched" | "no_match" | "not_run"; candidates: Candidate[]; canRun: boolean }
export type ClaimState = ClaimSummary["status"];
export interface ClaimListItem {
  id: string; reportId: string; status: ClaimState; risk: Risk; item: InventoryRecord; submittedAt: string; competing: number;
}
/** What a row in a list shows. Built without opening the claim, so no private proof is loaded for it. */
export type ClaimRow = Pick<ClaimListItem, "id" | "reportId" | "status" | "submittedAt" | "competing"> & { item: Pick<InventoryRecord, "description" | "category"> };
export interface ClaimDetail extends ClaimListItem {
  flags: Flag[];
  evidence: { details: string; context: string | null; provenance: string | null } | null;
  deskRecord: string | null;
  custodyNote: string | null;
  locationName: string | null;
  otherClaimIds: string[];
  /** The first of two checks, if it still counts for the current flags. */
  firstCheck: { at: string; mine: boolean } | null;
  rejectReason: string | null;
  timeline: { at: string; text: string }[];
}
/** An open report and the found items that may belong to it, for staff. Suggestions only. */
export interface Suggestion { report: ReportSummary; locationName: string | null; candidates: Candidate[] }
/** When an item was logged at the desk and when its owner collected it. */
export interface ReturnTime { loggedAt: string; returnedAt: string }
/** The campus system gives current totals; single return times exist only in the demo. */
export interface Analytics { returns: ReturnTime[] | null; totals: RecoveryAnalytics | null }
export interface HistoryEvent { id: string; at: string; text: string; itemId: string; itemName?: string }
export interface Handed { itemName: string; at: string }

export class RecoveryError extends Error {
  constructor(public code: ErrorCode | "NETWORK", message: string) { super(message); }
}

export interface RecoveryClient {
  readonly demo: boolean;
  readonly institutionId: string;
  locations(): Promise<Location[]>;
  /** Desks that may take in found items. */
  desks(): Promise<Location[]>;
  cases(): Promise<CaseView[]>;
  caseById(reportId: string): Promise<CaseView>;
  createReport(input: Omit<LostReportInput, "institutionId">): Promise<ReportSummary>;
  /** Reads saved matches. Never starts a search. */
  matches(reportId: string): Promise<MatchView>;
  /** Starts a search. Only call this when the student asks. The photo is compared and never stored. */
  runMatches(reportId: string, photo?: Blob): Promise<MatchView>;
  submitClaim(reportId: string, candidateId: string, evidence: Evidence): Promise<void>;
  /** The student makes the pass. A new one stops the last one working. */
  createPass(reportId: string): Promise<PickupPass>;
  inventory(): Promise<InventoryRecord[]>;
  registerFound(input: Omit<FoundItemInput, "institutionId">): Promise<InventoryRecord>;
  quickIntake(input: Omit<QuickIntakeInput, "institutionId" | "custodyConfirmed">): Promise<InventoryRecord>;
  addPhoto(itemId: string, photo: Blob): Promise<void>;
  photos(itemId: string): Promise<{ id: string; url: string }[]>;
  verifyDeposit(itemId: string, input: Omit<VerifyDepositInput, "institutionId">): Promise<void>;
  /** How many claims wait for a decision. A number only: it never loads private proof. */
  pendingClaims(): Promise<number>;
  /** Approved claims waiting for their owner. Never loads private proof. */
  pickups(): Promise<ClaimRow[]>;
  /** Claims that still need something from staff: waiting for a decision or for pickup. Opens each one, so use it only where staff review claims. */
  claims(): Promise<ClaimListItem[]>;
  claimById(id: string): Promise<ClaimDetail>;
  review(id: string, review: Review): Promise<void>;
  /** Call only after staff confirmed the person's identity. */
  handover(code: string): Promise<Handed>;
  suggestions(): Promise<Suggestion[]>;
  analytics(): Promise<Analytics>;
  history(): Promise<HistoryEvent[]>;
  /** Calls back when data may have changed. Returns the unsubscribe function. */
  subscribe(onChange: () => void): () => void;
}

/** Display label only. It identifies a tag on screen and never proves ownership. */
export function tagNumber(id: string): string {
  return String(parseInt(id.replace(/-/g, "").slice(-6), 16) % 1000).padStart(3, "0");
}

/** What a reviewer has to confirm. The database enforces the same rules. */
export function neededChecks(risk: Risk, flags: Flag[]): Check[] {
  const checks: Check[] = ["details_match"];
  if (risk !== "low") checks.push("context_match");
  if (risk === "high") checks.push("provenance_verified");
  if (flags.length) checks.push("conflict_resolved");
  return checks;
}
export const needsTwoPeople = (risk: Risk, flags: Flag[]) => risk === "high" || flags.includes("duplicate_evidence");

/** Pickup codes are 64 characters, so people may type or paste them with spaces. */
export const cleanCode = (raw: string) => raw.replace(/[\s-]/g, "").toLowerCase();
export const isCode = (code: string) => /^[0-9a-f]{64}$/.test(code);

const EVENT_TEXT: Record<string, string> = {
  lost_reported: "Student reported it lost", report_closed: "Report closed", found_registered: "Added to found items",
  deposit_received: "Dropped off at the desk", deposit_verified: "Checked by staff", claim_submitted: "Claim received",
  claim_approved: "Claim approved, item reserved", claim_rejected: "Claim rejected", claim_withdrawn: "Claim withdrawn", claim_revoked: "Approval taken back",
  pickup_issued: "Pickup pass created", pickup_revoked: "Earlier pickup pass cancelled", returned: "Returned to the owner",
};
const eventText = (kind: string) => EVENT_TEXT[kind] ?? kind.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

const stageOf = (report: ReportSummary, claim: ClaimSummary | undefined, hasMatch: boolean): Stage => {
  if (report.status === "resolved") return "returned";
  if (report.status === "claim_pending") return claim?.status === "approved" ? "ready" : "review";
  return report.status === "open" && hasMatch ? "match" : "reported";
};

const FALLBACK: Partial<Record<ErrorCode, string>> = {
  UNAUTHENTICATED: "You’ve been signed out. Sign in again to continue.",
  FORBIDDEN: "Your account can’t do this.",
  RATE_LIMITED: "You’ve reached today’s limit. Try again tomorrow.",
  NOT_CONFIGURED: "The campus system can’t do this right now. Nothing was changed.",
  INTERNAL: "The campus system couldn’t confirm this. Reload the page to see what was saved before you try again.",
};
type Messages = Partial<Record<ErrorCode | "NETWORK", string>>;

/** Gives up when no answer comes, as on a weak phone signal. A photo gets longer. */
async function call<T>(path: string, init?: RequestInit, messages?: Messages): Promise<T> {
  let body: ApiResult<T>;
  try {
    const res = await fetch(path, { cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(init?.body instanceof Blob ? 90_000 : 30_000), ...init });
    body = (await res.json()) as ApiResult<T>;
  } catch {
    throw new RecoveryError("NETWORK", messages?.NETWORK ?? (init?.method === "POST"
      ? "We couldn’t reach CampusFound. Reload the page to see if it was saved before you try again."
      : "We couldn’t reach CampusFound. Check your connection and try again."));
  }
  if (body.error) throw new RecoveryError(body.error.code, messages?.[body.error.code] ?? FALLBACK[body.error.code] ?? body.error.message);
  return body.data as T;
}
/** Success is only shown for an answer that has the agreed shape. */
function confirmed<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new RecoveryError("INTERNAL", FALLBACK.INTERNAL!);
  return parsed.data;
}

const planned = async (): Promise<never> => {
  throw new RecoveryError("NOT_IMPLEMENTED", "This isn’t connected to the campus system yet.");
};

/** Uses only endpoints in docs/API_CONTRACTS.md and docs/CORE_RECOVERY_API.md. Everything else fails honestly. */
export function liveClient(institutionId: string): RecoveryClient {
  const q = `?institutionId=${encodeURIComponent(institutionId)}`;
  const at = (id: string) => encodeURIComponent(id);
  const listeners = new Set<() => void>();
  let open: Promise<ClaimListItem[]> | null = null;
  const changed = () => { open = null; listeners.forEach((l) => l()); };

  /** Sends one change, then reloads whatever is on screen, also after a refusal: someone else may have acted first. */
  async function send<T>(path: string, payload: Record<string, unknown>, messages?: Messages): Promise<T> {
    try {
      return await call<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...payload, institutionId }) }, messages);
    } finally { changed(); }
  }

  const locations = async (): Promise<Location[]> => confirmed(LocationList, await call(`/api/locations${q}`));
  const inventory = () => call<InventoryRecord[]>(`/api/inventory${q}`);
  const claimList = async (status?: ClaimState) => confirmed(ClaimList, await call(`/api/recovery/claims${q}${status ? `&status=${status}` : ""}`));
  const candidates = async (reportId: string) => confirmed(CandidateList, await call(`/api/reports/${at(reportId)}/matches${q}`));
  const detail = async (id: string) => confirmed(StaffClaimDetail, await call(`/api/recovery/claims/${at(id)}${q}`));
  const me = () => call<CurrentUser>("/api/me");
  const nameOf = (places: Location[], id: string | null) => places.find((p) => p.id === id)?.name ?? null;

  /** Newest first, and only the claims of this report. */
  const forReport = (claims: ClaimSummary[], id: string) => claims.filter((c) => c.report_id === id).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  /** Saved matches this student hasn't already claimed. */
  const untried = (found: Candidate[], claims: ClaimSummary[]) => found.filter((m) => !claims.some((c) => c.candidate_id === m.id));

  async function view(report: ReportSummary, claims: ClaimSummary[], places: Location[]): Promise<CaseView> {
    const own = forReport(claims, report.id);
    const hasMatch = report.status === "open" && untried(await candidates(report.id).catch(() => []), own).length > 0;
    return {
      report, stage: stageOf(report, own[0], hasMatch), closed: report.status === "closed",
      notice: report.status === "open" && own[0]?.status === "rejected" ? "rejected" : null,
      locationName: nameOf(places, report.location_id),
      returnedAt: report.status === "resolved" ? own.find((c) => c.status === "returned")?.updated_at ?? null : null,
    };
  }

  /** The inventory list holds the newest 100 items, so an older one is described by its saved match instead. */
  async function itemFor(d: StaffClaimDetail, items: InventoryRecord[]): Promise<InventoryRecord> {
    const known = items.find((i) => i.id === d.itemId);
    if (known) return known;
    const [claim, saved] = await Promise.all([claimList(d.status), candidates(d.reportId)]);
    const match = saved.find((m) => m.id === claim.find((c) => c.id === d.id)?.candidate_id);
    const received = d.custody.find((e) => e.entity === "item")?.at ?? d.custody[0]?.at ?? new Date(0).toISOString();
    return {
      id: d.itemId, institution_id: institutionId, category: match?.category ?? "other", description: match?.description ?? "Found item", color: match?.color ?? null,
      location_id: null, occurred_at: received, created_at: received, received_at: received, received_location_id: null, storage_location: null, reference: "",
      status: d.status === "returned" ? "returned" : d.status === "approved" ? "reserved" : "available",
    };
  }
  const submittedAt = (d: StaffClaimDetail) => d.custody.find((e) => e.entity === "claim" && e.kind === "claim_submitted")?.at ?? d.custody.at(-1)?.at ?? new Date(0).toISOString();

  function claims(): Promise<ClaimListItem[]> {
    if (open) return open;
    const load = async () => {
      const [waiting, approved, items] = await Promise.all([claimList("submitted"), claimList("approved"), inventory()]);
      const details = await Promise.all([...waiting, ...approved].map((c) => detail(c.id)));
      const active = details.filter((d) => d.status === "submitted" || d.status === "approved");
      const list = await Promise.all(active.map(async (d): Promise<ClaimListItem> => ({
        id: d.id, reportId: d.reportId, status: d.status, risk: d.risk, item: await itemFor(d, items), submittedAt: submittedAt(d),
        competing: active.filter((o) => o.id !== d.id && o.itemId === d.itemId && o.status === "submitted").length,
      })));
      return list.sort((a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt));
    };
    // The menu and the page ask at the same moment: they share one request, and the next question asks again.
    const request = load().finally(() => { if (open === request) open = null; });
    open = request;
    return request;
  }

  const totals = async () => confirmed(RecoveryAnalytics, await call(`/api/recovery/analytics${q}`));

  return {
    demo: false,
    institutionId,
    locations,
    desks: async () => confirmed(LocationList, await call(`/api/dropoff-locations${q}`)),
    cases: async () => {
      const [reports, own, places] = await Promise.all([call<ReportSummary[]>(`/api/reports${q}`), claimList(), locations()]);
      return Promise.all(reports.map((r) => view(r, own, places)));
    },
    caseById: async (id) => {
      const [report, own, places] = await Promise.all([
        call<ReportSummary>(`/api/reports/${at(id)}${q}`, undefined, { NOT_FOUND: "We couldn’t find this report." }), claimList(), locations(),
      ]);
      return view(report, own, places);
    },
    createReport: (input) => send<ReportSummary>("/api/reports", input, { NETWORK: "We couldn’t confirm your report was saved. Look in Your reports before you send it again." }),
    matches: async (id) => {
      const [saved, own] = await Promise.all([candidates(id), claimList()]);
      const mine = forReport(own, id), left = untried(saved, mine);
      return { state: left.length ? "matched" : mine.length ? "no_match" : "not_run", candidates: left, canRun: mine.length === 0 };
    },
    runMatches: async (id, photo) => {
      const path = `/api/reports/${at(id)}/matches`, messages: Messages = {
        CONFLICT: "This report already has a claim, so its matches can’t be searched again.",
        INVALID_INPUT: photo ? "Use a JPEG, PNG or WebP photo under 4 MB, and an open report." : "Only an open report can be matched.",
        NOT_CONFIGURED: "Matching isn’t available right now. Your report is saved and stays open.",
        RATE_LIMITED: "You’ve used your photo searches for now. Try again later, or search without the photo.",
      };
      const run = confirmed(MatchRunResult, photo
        ? await call(`${path}${q}`, { method: "POST", headers: { "content-type": photo.type }, body: photo }, messages).finally(changed)
        : await send(path, {}, messages));
      return { state: run.state, candidates: [...run.candidates], canRun: true };
    },
    submitClaim: async (reportId, candidateId, privateEvidence) => {
      await send("/api/recovery/claims", { reportId, candidateId, privateEvidence }, {
        CONFLICT: "This item can’t be claimed right now. It may be reserved, or you’ve already claimed it.",
        INVALID_INPUT: "Your proof isn’t complete. Check every box and try again.",
        RATE_LIMITED: "You’ve sent 5 claims today. Try again tomorrow, or ask at the campus desk.",
      });
    },
    createPass: async (reportId) => {
      const claim = forReport(await claimList("approved"), reportId)[0];
      if (!claim) throw new RecoveryError("CONFLICT", "This item isn’t ready for pickup. Ask at the campus desk.");
      const pass = confirmed(PickupAuthorization, await send(`/api/recovery/claims/${at(claim.id)}/actions`, { action: "issue_pickup" }, {
        CONFLICT: "This item isn’t ready for pickup. Ask at the campus desk.",
      }));
      return { code: pass.token, expiresAt: pass.expires_at };
    },
    inventory,
    registerFound: (input) => send<InventoryRecord>("/api/inventory", input),
    quickIntake: (input) => send<InventoryRecord>("/api/inventory/quick-intake", { ...input, custodyConfirmed: true }),
    addPhoto: async (id, photo) => {
      try {
        await call(`/api/inventory/${at(id)}/images${q}`, { method: "POST", headers: { "content-type": photo.type }, body: photo }, {
          INVALID_INPUT: "Use a JPEG, PNG or WebP photo under 4 MB.", CONFLICT: "This item can’t take another photo.", NOT_CONFIGURED: "Photos can’t be saved right now. Try again later.",
        });
      } finally { changed(); }
    },
    photos: async (id) => (await call<ItemImage[]>(`/api/inventory/${at(id)}/images${q}`)).map(({ id: photo, url }) => ({ id: photo, url })),
    verifyDeposit: async (id, input) => {
      await send(`/api/inventory/${at(id)}/verify`, input, { CONFLICT: "Someone has already checked this item." });
    },
    pendingClaims: async () => (await totals()).pendingClaims,
    pickups: async () => {
      const approved = await claimList("approved");
      return Promise.all(approved.map(async (c): Promise<ClaimRow> => {
        const match = (await candidates(c.report_id)).find((m) => m.id === c.candidate_id);
        return { id: c.id, reportId: c.report_id, status: c.status, submittedAt: c.created_at, competing: 0, item: { description: match?.description ?? "Found item", category: match?.category ?? "other" } };
      }));
    },
    claims,
    claimById: async (id): Promise<ClaimDetail> => {
      const [d, items, list, places, user] = await Promise.all([detail(id), inventory(), claims(), locations(), me()]);
      const item = await itemFor(d, items);
      const others = list.filter((c) => c.id !== id && c.item.id === d.itemId && c.status === "submitted");
      const firstChecks = d.verification.filter((v) => v.reason === `checks_verified:${d.flags.join(",")}`);
      const first = firstChecks.find((v) => v.actorId !== user.id) ?? firstChecks[0];
      return {
        id: d.id, reportId: d.reportId, status: d.status, risk: d.risk, item, submittedAt: submittedAt(d), competing: others.length,
        flags: d.flags, evidence: d.evidence, deskRecord: d.itemEvidence?.identifyingDetail ?? null,
        custodyNote: item.storage_location ?? d.itemEvidence?.custodyNote ?? null, locationName: nameOf(places, item.location_id),
        otherClaimIds: others.map((c) => c.id),
        firstCheck: first ? { at: first.at, mine: first.actorId === user.id } : null,
        rejectReason: d.status === "rejected" ? d.verification.at(-1)?.reason ?? null : null,
        timeline: d.custody.map((e) => ({ at: e.at, text: eventText(e.kind) })),
      };
    },
    review: async (id, review) => {
      await send(`/api/recovery/claims/${at(id)}/actions`, { ...review }, {
        CONFLICT: "The campus system didn’t accept this. The claim may have changed, or it still needs a first check by another staff member.",
      });
    },
    handover: async (raw) => {
      const token = cleanCode(raw);
      if (!isCode(token)) throw new RecoveryError("INVALID_INPUT", "This code isn’t complete. It has 64 letters and numbers.");
      const receipt = confirmed(RecoveryReceipt, await send("/api/recovery/pickup/redeem", { token, identityChecked: true }, {
        CONFLICT: "This pass was already used, replaced or has expired. Don’t hand anything over. Ask the student for a new pass.",
      }));
      const item = await inventory().then((all) => all.find((i) => i.id === receipt.item_id), () => undefined);
      return { itemName: item?.description ?? "The item", at: receipt.returned_at };
    },
    suggestions: planned,
    analytics: async () => ({ returns: null, totals: await totals() }),
    history: planned,
    subscribe: (onChange) => {
      listeners.add(onChange);
      window.addEventListener("focus", onChange);
      return () => { listeners.delete(onChange); window.removeEventListener("focus", onChange); };
    },
  };
}
