import type { z } from "zod";
import {
  CandidateList, LocationList, MatchRunResult,
  type ApiResult, type Candidate, type CurrentUser, type ErrorCode, type FoundItemInput, type InventoryRecord, type ItemImage,
  type LostReportInput, type QuickIntakeInput, type ReportSummary, type VerifyDepositInput,
} from "@/types/contracts";
import {
  ClaimHistoryPage, ClaimList, ClaimTimeline, DismissedCount, MatchNotes, PeriodAnalytics, PickupAuthorization, PickupPreview, RecoveryAnalytics,
  RecoveryReceipt, StaffClaimDetail, TipsSeen,
  type ClaimAction, type ClaimHistoryRow, type ClaimSubmission, type ClaimSummary, type VerificationCheck,
} from "@/types/recovery";
import { submittedAt, type QueuedClaim } from "@/lib/recovery-queue";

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
  /** How the last claim ended, while the report is still open. */
  notice: "rejected" | "withdrawn" | null;
  /** False once a claim was made: the matches it was based on are kept for the record. */
  canSearch: boolean;
  locationName: string | null;
  returnedAt: string | null;
}
/** "not_run" means nobody has looked yet, which is different from looking and finding nothing. */
export interface MatchView {
  state: "matched" | "no_match" | "not_run"; candidates: Candidate[]; canRun: boolean;
  /** Suggestions the student ruled out on this report. They stay away until the student brings them back. */
  dismissed: number;
  /** Items this report matches that the student already claimed from another report. */
  claimedBefore: MatchNotes["claimed"];
}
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
  /** This staff member wrote down the hidden detail the proof is compared with. */
  recordedByMe: boolean;
  rejectReason: string | null;
  timeline: TimelineEntry[];
}
/** `by` is a staff member's sign-in address, "You" or "The student". */
export interface TimelineEntry { at: string; text: string; by: string; reason: string | null }
/** One claim in the staff history. It has no field for private proof. */
export interface PastClaim {
  id: string; reportId: string; tag: string; status: ClaimState; submittedAt: string; updatedAt: string; reason: string | null;
  item: Pick<InventoryRecord, "description" | "category" | "reference">;
}
export interface PastClaims { claims: PastClaim[]; more: boolean }
export interface PastClaimsQuery { statuses: ClaimState[]; search: string; after?: Pick<PastClaim, "id" | "updatedAt"> }
/** An open report and the found items that may belong to it, for staff. Suggestions only. */
export interface Suggestion { report: ReportSummary; locationName: string | null; candidates: Candidate[] }
/** Items that came in, and items that went back, since a moment. An item returned in the period counts whenever it came in. */
export interface PeriodNumbers { logged: number; returned: number; medianHours: number | null; places: { name: string; n: number }[]; placeUnknown: number }
export interface HistoryEvent { id: string; at: string; text: string; itemId: string; itemName?: string }
/** What a working pass releases. Nothing has changed yet. */
export interface HandoverPreview {
  item: Pick<InventoryRecord, "description" | "category" | "color" | "reference">; keptAt: string | null; email: string | null; expiresAt: string;
}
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
  createReport(input: Omit<LostReportInput, "institutionId">, key: string): Promise<ReportSummary>;
  /** Reads saved matches. Never starts a search. */
  matches(reportId: string): Promise<MatchView>;
  /** Starts a search. Only call this when the student asks. The photo is compared and never stored. */
  runMatches(reportId: string, photo?: Blob): Promise<MatchView>;
  /** "Not mine". Stays that way for this report, also after a new search. */
  dismiss(reportId: string, candidateIds: string[]): Promise<void>;
  /** Brings back everything dismissed on this report. The next search looks at it again. */
  restoreDismissed(reportId: string): Promise<void>;
  submitClaim(reportId: string, candidateId: string, evidence: Evidence, key: string): Promise<void>;
  /** The student takes back a claim nobody has decided yet. */
  withdraw(reportId: string): Promise<void>;
  closeReport(reportId: string): Promise<void>;
  /** The student makes the pass. A new one stops the last one working. */
  createPass(reportId: string): Promise<PickupPass>;
  /** The newest 100 items. */
  inventory(): Promise<InventoryRecord[]>;
  /** Drop-offs nobody has checked yet, longest wait first. */
  deposits(): Promise<InventoryRecord[]>;
  item(id: string): Promise<InventoryRecord>;
  registerFound(input: Omit<FoundItemInput, "institutionId">, key: string): Promise<InventoryRecord>;
  quickIntake(input: Omit<QuickIntakeInput, "institutionId" | "custodyConfirmed">, key: string): Promise<InventoryRecord>;
  addPhoto(itemId: string, photo: Blob): Promise<void>;
  photos(itemId: string): Promise<{ id: string; url: string }[]>;
  verifyDeposit(itemId: string, input: Omit<VerifyDepositInput, "institutionId">): Promise<void>;
  /** How many claims wait for a decision. A number only: it never loads private proof. */
  pendingClaims(): Promise<number>;
  /** Approved claims waiting for their owner. Never loads private proof. */
  pickups(): Promise<ClaimRow[]>;
  /** Claims that still need something from staff: waiting for a decision or for pickup. Never loads private proof. */
  claims(): Promise<ClaimListItem[]>;
  /** Every claim, decided ones included, the last change first. Never loads private proof. */
  pastClaims(query: PastClaimsQuery): Promise<PastClaims>;
  claimById(id: string): Promise<ClaimDetail>;
  review(id: string, review: Review): Promise<void>;
  /** Takes back an approval. The item can be claimed again and the pickup pass stops working. */
  revoke(id: string): Promise<void>;
  /** Puts a rejected claim back in the queue. Every check starts again. */
  reopen(id: string): Promise<void>;
  /** Shows what a pass releases and to whom. Doesn't use the pass. */
  previewHandover(code: string): Promise<HandoverPreview>;
  /** Call only after staff confirmed the person's identity. */
  handover(code: string): Promise<Handed>;
  suggestions(): Promise<Suggestion[]>;
  /** Current totals for the whole campus, independent of any period. Null in the demo. */
  totals(): Promise<RecoveryAnalytics | null>;
  /** `from` is an exact moment. Null means since the beginning. */
  period(from: string | null): Promise<PeriodNumbers>;
  history(): Promise<HistoryEvent[]>;
  /** Calls back when data may have changed. Returns the unsubscribe function. */
  subscribe(onChange: () => void): () => void;
  /** Whether this student has closed the safety tips, on any device. */
  tipsSeen(): Promise<boolean>;
  markTipsSeen(): Promise<void>;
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
export const needsTwoPeople = (risk: Risk, flags: Flag[], recordedByMe: boolean) =>
  risk === "high" || flags.includes("duplicate_evidence") || (risk === "medium" && recordedByMe);

/** Pickup codes are 64 characters, so people may type or paste them with spaces. */
export const cleanCode = (raw: string) => raw.replace(/[\s-]/g, "").toLowerCase();
export const isCode = (code: string) => /^[0-9a-f]{64}$/.test(code);

const EVENT_TEXT: Record<string, string> = {
  lost_reported: "Student reported it lost", report_closed: "Report closed", found_registered: "Added to found items",
  deposit_received: "Dropped off at the desk", deposit_verified: "Checked by staff", claim_submitted: "Claim received",
  claim_approved: "Claim approved, item reserved", claim_rejected: "Claim rejected", claim_withdrawn: "Claim withdrawn", approval_revoked: "Approval taken back", claim_reopened: "Claim reopened",
  pickup_issued: "Pickup pass created", pickup_revoked: "Earlier pickup pass cancelled", returned: "Returned to the owner",
};
const eventText = (kind: string) => EVENT_TEXT[kind] ?? kind.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
/** `stage` counts the different people who checked the claim since it last entered the queue, this one included. */
export const checkText = (kind: "checks_verified" | "claim_approved", stage: number) =>
  kind === "checks_verified" ? (stage > 1 ? "Second check completed" : "First check completed")
    : stage > 1 ? "Second check completed, claim approved and item reserved" : "Claim approved after one check, item reserved";

const stageOf = (report: ReportSummary, claim: ClaimSummary | undefined, hasMatch: boolean): Stage => {
  if (report.status === "resolved") return "returned";
  if (report.status === "claim_pending") return claim?.status === "approved" ? "ready" : "review";
  return report.status === "open" && hasMatch ? "match" : "reported";
};

const FALLBACK: Partial<Record<ErrorCode, string>> = {
  UNAUTHENTICATED: "You’ve been signed out. Sign in again to continue.",
  FORBIDDEN: "Your account can’t do this.",
  RATE_LIMITED: "You’ve reached today’s limit. Try again tomorrow.",
  UNAVAILABLE: "CampusFound is temporarily unavailable. Nothing was changed. Try again in a moment.",
  NOT_CONFIGURED: "The campus system can’t do this right now. Nothing was changed.",
  INTERNAL: "The campus system couldn’t confirm this. Reload the page to see what was saved before you try again.",
};
const pastClaim = (r: ClaimHistoryRow): PastClaim => ({
  id: r.id, reportId: r.report_id, tag: r.tag, status: r.status, submittedAt: r.submitted_at, updatedAt: r.updated_at, reason: r.reason,
  item: { description: r.item_description, category: r.item_category, reference: r.item_reference },
});
type Messages = Partial<Record<ErrorCode | "NETWORK", string>>;
/** The server saves a form once per key, so sending it again is safe, and safer than starting over. */
const once = (where: string): Messages => {
  const again = "We couldn’t confirm this was saved. Send it again from this page. It won’t be saved twice.";
  return { NETWORK: again, INTERNAL: again, ALREADY_SAVED: `Your first try was saved, without your latest changes. Look for it under ${where}.` };
};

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

const BAD_PASS = "This pass was already used, replaced or has expired. Don’t hand anything over. Ask the student for a new pass.";
function wholeCode(raw: string): string {
  const code = cleanCode(raw);
  if (!isCode(code)) throw new RecoveryError("INVALID_INPUT", "This code isn’t complete. It has 64 letters and numbers.");
  return code;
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
  async function send<T>(path: string, payload: Record<string, unknown>, messages?: Messages, key?: string): Promise<T> {
    try {
      return await call<T>(path, { method: "POST", headers: { "content-type": "application/json", ...(key && { "idempotency-key": key }) }, body: JSON.stringify({ ...payload, institutionId }) }, messages);
    } finally { changed(); }
  }

  const locations = async (): Promise<Location[]> => confirmed(LocationList, await call(`/api/locations${q}`));
  const inventory = () => call<InventoryRecord[]>(`/api/inventory${q}`);
  const item = (id: string) => call<InventoryRecord>(`/api/inventory/${at(id)}${q}`, undefined, { NOT_FOUND: "We couldn’t find this item." });
  const claimList = async (status?: ClaimState) => confirmed(ClaimList, await call(`/api/recovery/claims${q}${status ? `&status=${status}` : ""}`));
  const candidates = async (reportId: string) => confirmed(CandidateList, await call(`/api/reports/${at(reportId)}/matches${q}`));
  const detail = async (id: string) => confirmed(StaffClaimDetail, await call(`/api/recovery/claims/${at(id)}${q}`));
  const me = () => call<CurrentUser>("/api/me");
  const nameOf = (places: Location[], id: string | null) => places.find((p) => p.id === id)?.name ?? null;

  /** Newest first, and only the claims of this report. */
  const forReport = (claims: ClaimSummary[], id: string) => claims.filter((c) => c.report_id === id).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

  async function view(report: ReportSummary, claims: ClaimSummary[], places: Location[]): Promise<CaseView> {
    const own = forReport(claims, report.id);
    const hasMatch = report.status === "open" && (await candidates(report.id).catch(() => [])).length > 0;
    const last = own[0]?.status;
    return {
      report, stage: stageOf(report, own[0], hasMatch), closed: report.status === "closed", canSearch: own.length === 0,
      notice: report.status === "open" && (last === "rejected" || last === "withdrawn") ? last : null,
      locationName: nameOf(places, report.location_id),
      returnedAt: report.status === "resolved" ? own.find((c) => c.status === "returned")?.updated_at ?? null : null,
    };
  }

  function claims(): Promise<ClaimListItem[]> {
    if (open) return open;
    // The menu and the page ask at the same moment: they share one request, and the next question asks again.
    const request = call<QueuedClaim[]>(`/api/recovery/claims/queue${q}`).finally(() => { if (open === request) open = null; });
    open = request;
    return request;
  }

  /** What was found but isn't shown, so that an empty list never reads as "nothing like it at the desk". */
  const notes = async (reportId: string): Promise<Pick<MatchView, "dismissed" | "claimedBefore">> => {
    const { dismissed, claimed } = confirmed(MatchNotes, await call(`/api/reports/${at(reportId)}/match-notes${q}`));
    return { dismissed, claimedBefore: claimed };
  };
  const matches = async (id: string): Promise<MatchView> => {
    // The server leaves out items this student can't claim anymore, or ruled out.
    const [saved, own, noted] = await Promise.all([candidates(id), claimList(), notes(id)]);
    const claimed = own.some((c) => c.report_id === id), looked = claimed || noted.dismissed > 0 || noted.claimedBefore.length > 0;
    return { state: saved.length ? "matched" : looked ? "no_match" : "not_run", candidates: saved, canRun: !claimed, ...noted };
  };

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
    createReport: (input, key) => send<ReportSummary>("/api/reports", input, once("Your reports"), key),
    matches,
    dismiss: async (id, candidateIds) => {
      confirmed(DismissedCount, await send(`/api/reports/${at(id)}/dismissals`, { action: "dismiss", candidateIds }, { CONFLICT: "These suggestions have changed since you opened them. Look at the list again." }));
    },
    restoreDismissed: async (id) => {
      confirmed(DismissedCount, await send(`/api/reports/${at(id)}/dismissals`, { action: "restore" }, { CONFLICT: "Only an open report has suggestions." }));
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
      return { state: run.state, candidates: [...run.candidates], canRun: true, ...await notes(id) };
    },
    submitClaim: async (reportId, candidateId, privateEvidence, key) => {
      await send("/api/recovery/claims", { reportId, candidateId, privateEvidence }, {
        ...once("Your reports"),
        CONFLICT: "This item can’t be claimed right now. It may be reserved, or you’ve already claimed it.",
        INVALID_INPUT: "Your proof isn’t complete. Check every box and try again.",
        RATE_LIMITED: "You’ve sent 5 claims today. Try again tomorrow, or ask at the campus desk.",
      }, key);
    },
    withdraw: async (reportId) => {
      const claim = forReport(await claimList("submitted"), reportId)[0], decided = "The desk has already decided this claim, so it can’t be withdrawn.";
      if (!claim) { changed(); throw new RecoveryError("CONFLICT", decided); }
      await send(`/api/recovery/claims/${at(claim.id)}/actions`, { action: "withdraw" }, { CONFLICT: decided });
    },
    closeReport: async (id) => { await send(`/api/reports/${at(id)}/close`, {}, { CONFLICT: "Only an open report can be closed." }); },
    createPass: async (reportId) => {
      const claim = forReport(await claimList("approved"), reportId)[0];
      if (!claim) throw new RecoveryError("CONFLICT", "This item isn’t ready for pickup. Ask at the campus desk.");
      const pass = confirmed(PickupAuthorization, await send(`/api/recovery/claims/${at(claim.id)}/actions`, { action: "issue_pickup" }, {
        CONFLICT: "This item isn’t ready for pickup. Ask at the campus desk.",
      }));
      return { code: pass.token, expiresAt: pass.expires_at };
    },
    inventory,
    deposits: () => call<InventoryRecord[]>(`/api/inventory${q}&status=unverified`),
    item,
    registerFound: (input, key) => send<InventoryRecord>("/api/inventory", input, once("Found items"), key),
    quickIntake: (input, key) => send<InventoryRecord>("/api/inventory/quick-intake", { ...input, custodyConfirmed: true }, once("Needs checking"), key),
    addPhoto: async (id, photo) => {
      try {
        await call(`/api/inventory/${at(id)}/images${q}`, { method: "POST", headers: { "content-type": photo.type }, body: photo }, {
          INVALID_INPUT: "Use a JPEG, PNG or WebP photo under 4 MB.", NETWORK: "We couldn’t confirm the photo was saved. Send the same photo again. It won’t be added twice.", CONFLICT: "This item can’t take another photo.", NOT_CONFIGURED: "Photos can’t be saved right now. Try again later.",
        });
      } finally { changed(); }
    },
    photos: async (id) => (await call<ItemImage[]>(`/api/inventory/${at(id)}/images${q}`)).map(({ id: photo, url }) => ({ id: photo, url })),
    verifyDeposit: async (id, input) => {
      await send(`/api/inventory/${at(id)}/verify`, input, { CONFLICT: "Someone has already checked this item." });
    },
    pendingClaims: async () => (await totals()).pendingClaims,
    pickups: async () => (await claims()).filter((c) => c.status === "approved"),
    claims,
    pastClaims: async ({ statuses, search, after }) => {
      const asked = new URLSearchParams([...statuses.map((s) => ["status", s]), ...(search.trim() ? [["search", search.trim()]] : []), ...(after ? [["beforeAt", after.updatedAt], ["beforeId", after.id]] : [])]);
      const page = confirmed(ClaimHistoryPage, await call(`/api/recovery/claims/history${q}&${asked}`));
      return { claims: page.claims.map(pastClaim), more: page.more };
    },
    claimById: async (id): Promise<ClaimDetail> => {
      const [d, told] = await Promise.all([detail(id), call(`/api/recovery/claims/${at(id)}/timeline${q}`).then((t) => confirmed(ClaimTimeline, t))]);
      const [found, list, places, user] = await Promise.all([item(d.itemId), claims(), locations(), me()]);
      const others = list.filter((c) => c.id !== id && c.item.id === d.itemId && c.status === "submitted");
      // Reopening a claim starts its checks again. The latest one tells who still has to act.
      const since = d.verification.slice(d.verification.map((v) => v.reason).lastIndexOf("claim_reopened") + 1);
      const first = since.filter((v) => v.reason === `checks_verified:${d.flags.join(",")}`).at(-1);
      return {
        id: d.id, reportId: d.reportId, status: d.status, risk: d.risk, item: found, submittedAt: submittedAt(d), competing: others.length,
        flags: d.flags, evidence: d.evidence, deskRecord: d.itemEvidence?.identifyingDetail ?? null,
        custodyNote: found.storage_location ?? d.itemEvidence?.custodyNote ?? null, locationName: nameOf(places, found.location_id),
        otherClaimIds: others.map((c) => c.id),
        recordedByMe: d.custody.some((e) => e.entity === "item" && e.actorId === user.id && (e.kind === "found_registered" || e.kind === "deposit_verified")),
        firstCheck: first ? { at: first.at, mine: first.actorId === user.id } : null,
        rejectReason: d.status === "rejected" ? d.verification.at(-1)?.reason ?? null : null,
        timeline: told.map((e) => ({
          at: e.at, reason: e.reason, by: e.by_you ? "You" : e.by_student ? "The student" : e.actor_email ?? "A staff member",
          text: e.kind === "checks_verified" || e.kind === "claim_approved" ? checkText(e.kind, e.stage ?? 1) : eventText(e.kind),
        })),
      };
    },
    review: async (id, review) => {
      await send(`/api/recovery/claims/${at(id)}/actions`, { ...review }, {
        CONFLICT: "The campus system didn’t accept this. The claim may have changed, or it still needs a first check by another staff member.",
      });
    },
    revoke: async (id) => {
      await send(`/api/recovery/claims/${at(id)}/actions`, { action: "revoke" }, { CONFLICT: "This approval can’t be taken back. The item may already be with its owner." });
    },
    reopen: async (id) => {
      await send(`/api/recovery/claims/${at(id)}/actions`, { action: "reopen" }, {
        CONFLICT: "This claim can’t be reopened. The item may be reserved or returned, or the student closed the report or sent a newer claim.",
      });
    },
    previewHandover: async (raw) => {
      const p = confirmed(PickupPreview, await call("/api/recovery/pickup/preview", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ institutionId, token: wholeCode(raw) }),
      }, { CONFLICT: BAD_PASS, NETWORK: "We couldn’t check this code. Check your connection and try again." }));
      return {
        item: { description: p.item_description, category: p.item_category, color: p.item_color, reference: p.item_reference },
        keptAt: p.storage_location, email: p.claimant_email, expiresAt: p.expires_at,
      };
    },
    handover: async (raw) => {
      const token = wholeCode(raw);
      const receipt = confirmed(RecoveryReceipt, await send("/api/recovery/pickup/redeem", { token, identityChecked: true }, {
        CONFLICT: BAD_PASS, NETWORK: "We couldn’t confirm the handover. Before you hand anything over, look at the item’s status under Found items.",
      }));
      const returned = await item(receipt.item_id).catch(() => undefined);
      return { itemName: returned?.description ?? "The item", at: receipt.returned_at };
    },
    tipsSeen: async () => confirmed(TipsSeen, await call(`/api/tips${q}`)).seen,
    // Nothing on screen depends on this, so it doesn't reload the page's data the way send() does.
    markTipsSeen: async () => { confirmed(TipsSeen, await call("/api/tips", { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ institutionId }) })); },
    suggestions: planned,
    totals,
    period: async (from) => {
      const p = confirmed(PeriodAnalytics, await call(`/api/recovery/analytics/period${q}${from ? `&from=${encodeURIComponent(from)}` : ""}`));
      return {
        logged: p.logged, returned: p.returned, medianHours: p.medianReturnSeconds === null ? null : p.medianReturnSeconds / 3600,
        places: p.places.map(({ name, count }) => ({ name, n: count })), placeUnknown: p.placeUnknown,
      };
    },
    history: planned,
    subscribe: (onChange) => {
      listeners.add(onChange);
      window.addEventListener("focus", onChange);
      return () => { listeners.delete(onChange); window.removeEventListener("focus", onChange); };
    },
  };
}
