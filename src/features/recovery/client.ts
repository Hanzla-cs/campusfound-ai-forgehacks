import type {
  ApiResult, Candidate, ErrorCode, FoundItemInput, InventorySummary, LostReportInput, ReportSummary,
} from "@/types/contracts";

/** Where an item is on its way back. Always derived from server state, never set by the UI. */
export const STAGES = ["reported", "match", "review", "ready", "returned"] as const;
export type Stage = (typeof STAGES)[number];

export interface Location { id: string; name: string }
export interface PickupPass { code: string; expiresAt: string }
export interface CaseView {
  report: ReportSummary;
  stage: Stage;
  closed: boolean;
  notice: "rejected" | "expired" | null;
  locationName: string | null;
  pickup: PickupPass | null;
  returnedAt: string | null;
}
export interface MatchView { state: "matched" | "no_match"; candidates: Candidate[] }
export type ClaimState = "submitted" | "approved" | "rejected" | "returned" | "withdrawn";
export interface ClaimListItem {
  id: string; reportId: string; status: ClaimState; item: InventorySummary; submittedAt: string; competing: number;
}
export interface ClaimDetail extends ClaimListItem {
  evidence: string;
  deskRecord: string;
  custodyNote: string | null;
  locationName: string | null;
  reasons: string[];
  otherClaimIds: string[];
  decisionReason: string | null;
  pickup: { expiresAt: string; used: boolean } | null;
}
/** An open report and the found items that may belong to it, for staff. Suggestions only. */
export interface Suggestion { report: ReportSummary; locationName: string | null; candidates: Candidate[] }
export interface Analytics {
  handedIn: number; returned: number;
  /** Null when the campus system can't provide it yet. */
  averageHours: number | null; rejected: number | null;
}
export interface HistoryEvent { id: string; at: string; text: string; itemId: string; itemName?: string }

export class RecoveryError extends Error {
  constructor(public code: ErrorCode | "NETWORK", message: string) { super(message); }
}

export interface RecoveryClient {
  readonly demo: boolean;
  readonly institutionId: string;
  locations(): Promise<Location[]>;
  cases(): Promise<CaseView[]>;
  caseById(reportId: string): Promise<CaseView>;
  createReport(input: Omit<LostReportInput, "institutionId">): Promise<ReportSummary>;
  matches(reportId: string): Promise<MatchView>;
  submitClaim(reportId: string, candidateId: string, evidence: string): Promise<void>;
  inventory(): Promise<InventorySummary[]>;
  registerFound(input: Omit<FoundItemInput, "institutionId">): Promise<InventorySummary>;
  claims(): Promise<ClaimListItem[]>;
  claimById(id: string): Promise<ClaimDetail>;
  decide(id: string, decision: "approve" | "reject", reason: string): Promise<void>;
  issuePickup(id: string): Promise<void>;
  handover(code: string): Promise<ClaimListItem>;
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

const STAGE_BY_STATUS: Record<ReportSummary["status"], Stage> = {
  open: "reported", claim_pending: "review", resolved: "returned", closed: "reported",
};

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let body: ApiResult<T>;
  try {
    const res = await fetch(path, { cache: "no-store", credentials: "same-origin", ...init });
    body = (await res.json()) as ApiResult<T>;
  } catch {
    throw new RecoveryError("NETWORK", "We couldn’t reach CampusFound. Check your connection and try again.");
  }
  if (body.error) throw new RecoveryError(body.error.code, body.error.message);
  return body.data as T;
}
const post = <T,>(path: string, payload: unknown) =>
  call<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });

const planned = async (): Promise<never> => {
  throw new RecoveryError("NOT_IMPLEMENTED", "This step isn’t connected to the campus system yet.");
};

/** Uses only endpoints marked "implemented" in docs/API_CONTRACTS.md. Everything else fails honestly. */
export function liveClient(institutionId: string): RecoveryClient {
  const q = `?institutionId=${encodeURIComponent(institutionId)}`;
  const cases = async () => (await call<ReportSummary[]>(`/api/reports${q}`)).map((report): CaseView => ({
    report, stage: STAGE_BY_STATUS[report.status], closed: report.status === "closed",
    notice: null, locationName: null, pickup: null, returnedAt: null,
  }));
  return {
    demo: false,
    institutionId,
    locations: async () => [],
    cases,
    caseById: async (id) => {
      const found = (await cases()).find((c) => c.report.id === id);
      if (!found) throw new RecoveryError("NOT_FOUND", "We couldn’t find this report.");
      return found;
    },
    createReport: (input) => post<ReportSummary>("/api/reports", { ...input, institutionId }),
    matches: planned,
    submitClaim: planned,
    inventory: () => call<InventorySummary[]>(`/api/inventory${q}`),
    registerFound: (input) => post<InventorySummary>("/api/inventory", { ...input, institutionId }),
    claims: planned,
    claimById: planned,
    decide: planned,
    issuePickup: planned,
    handover: planned,
    suggestions: planned,
    analytics: async () => {
      const items = await call<InventorySummary[]>(`/api/inventory${q}`);
      return { handedIn: items.length, returned: items.filter((i) => i.status === "returned").length, averageHours: null, rejected: null };
    },
    history: planned,
    subscribe: (onChange) => {
      window.addEventListener("focus", onChange);
      return () => window.removeEventListener("focus", onChange);
    },
  };
}
