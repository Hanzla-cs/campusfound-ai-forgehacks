import { z } from "zod";
import { Category, ClaimStatus, InventoryStatus, uuid } from "./contracts";

const date = z.iso.datetime({ offset: true });
const scope = { institutionId: uuid };
export const RecoveryRisk = z.enum(["low", "medium", "high"]);
export const RecoveryRiskByCategory = {
  bottles: "low",
  stationery: "low",
  bags: "medium",
  clothing: "medium",
  electronics: "high",
  wallets: "high",
  keys: "high",
  other: "high",
} satisfies Record<z.infer<typeof Category>, z.infer<typeof RecoveryRisk>>;

export const ClaimSubmission = z.strictObject({
  ...scope,
  reportId: uuid,
  candidateId: uuid,
  privateEvidence: z.strictObject({
    details: z.string().trim().min(8).max(1000),
    context: z.string().trim().min(10).max(1000).optional(),
    provenance: z.string().trim().min(15).max(1000).optional(),
  }),
});

export const VerificationCheck = z.enum([
  "details_match", "context_match", "provenance_verified", "conflict_resolved",
]);
const checks = z.array(VerificationCheck).max(4);
export const ClaimAction = z.discriminatedUnion("action", [
  z.strictObject({ ...scope, action: z.literal("verify"), checks }),
  z.strictObject({ ...scope, action: z.literal("approve"), checks }),
  z.strictObject({
    ...scope,
    action: z.literal("reject"),
    reason: z.enum(["evidence_mismatch", "insufficient_evidence", "invalid_claim"]),
  }),
  z.strictObject({ ...scope, action: z.literal("withdraw") }),
  z.strictObject({ ...scope, action: z.literal("revoke") }),
  z.strictObject({ ...scope, action: z.literal("reopen") }),
  z.strictObject({ ...scope, action: z.literal("issue_pickup") }),
]);

export const ClaimSummary = z.strictObject({
  id: uuid,
  institution_id: uuid,
  report_id: uuid,
  candidate_id: uuid,
  status: ClaimStatus,
  risk: RecoveryRisk,
  created_at: date,
  updated_at: date,
});
export const ClaimList = z.array(ClaimSummary).max(100);

const actorEvent = { actorId: uuid, at: date };
export const StaffClaimDetail = z.strictObject({
  id: uuid,
  reportId: uuid,
  itemId: uuid,
  status: ClaimStatus,
  risk: RecoveryRisk,
  flags: z.array(z.enum(["competing_claim", "duplicate_evidence"])),
  evidence: z.strictObject({
    details: z.string(),
    context: z.string().nullable(),
    provenance: z.string().nullable(),
  }).nullable(),
  itemEvidence: z.strictObject({
    identifyingDetail: z.string(),
    custodyNote: z.string().nullable(),
  }).nullable(),
  verification: z.array(z.strictObject({ ...actorEvent, reason: z.string() })),
  custody: z.array(z.strictObject({ ...actorEvent, kind: z.string(), entity: z.string() })),
});

const pickupToken = z.string().regex(/^[0-9a-f]{64}$/);
export const PickupAuthorization = z.strictObject({ token: pickupToken, expires_at: date });
export const PickupRedemption = z.strictObject({
  ...scope, token: pickupToken, identityChecked: z.literal(true),
});
export const PickupPreviewRequest = z.strictObject({ ...scope, token: pickupToken });
/** What a working pass releases, and to whose account. For the staff member at the desk only. */
export const PickupPreview = z.strictObject({
  claim_id: uuid, item_description: z.string(), item_category: Category, item_color: z.string().nullable(),
  item_reference: z.string(), storage_location: z.string().nullable(), claimant_email: z.string().nullable(), expires_at: date,
});
export const RecoveryReceipt = z.strictObject({
  claim_id: uuid, report_id: uuid, item_id: uuid, returned_at: date,
});
export const RecoveryAnalytics = z.strictObject({
  openReports: z.number().int().nonnegative(),
  pendingClaims: z.number().int().nonnegative(),
  awaitingPickup: z.number().int().nonnegative(),
  recoveries: z.number().int().nonnegative(),
  medianRecoverySeconds: z.number().nonnegative().nullable(),
});
export const CloseReport = z.strictObject(scope);

/** The safety tips are shown once to each student. */
export const TipsScope = z.strictObject(scope);
export const TipsSeen = z.strictObject({ seen: z.boolean() });

/** "Not mine": for this report only. Restoring brings back everything the student ruled out on it. */
export const DismissMatches = z.discriminatedUnion("action", [
  z.strictObject({ ...scope, action: z.literal("dismiss"), candidateIds: z.array(uuid).min(1).max(3) }),
  z.strictObject({ ...scope, action: z.literal("restore") }),
]);
export const DismissedCount = z.strictObject({ count: z.number().int().nonnegative() });
export const MatchNotes = z.strictObject({
  dismissed: z.number().int().nonnegative(),
  claimed: z.array(z.strictObject({ reportId: uuid, status: ClaimStatus })).max(3),
});

export const CLAIM_HISTORY_PAGE = 25;
export const ClaimHistoryQuery = z.strictObject({
  statuses: z.array(ClaimStatus).max(5), search: z.string().trim().max(100), before: z.strictObject({ at: date, id: uuid }).nullable(),
});
export const ClaimHistoryRows = z.array(z.strictObject({
  id: uuid, report_id: uuid, tag: z.string().regex(/^\d{3}$/), status: ClaimStatus, risk: RecoveryRisk, submitted_at: date, updated_at: date,
  reason: z.string().nullable(), item_id: uuid, item_description: z.string(), item_category: Category, item_reference: z.string(), item_status: InventoryStatus,
})).max(CLAIM_HISTORY_PAGE + 1);
export const ClaimHistoryPage = z.strictObject({ claims: ClaimHistoryRows, more: z.boolean() });
export const ClaimTimeline = z.array(z.strictObject({
  at: date, kind: z.string(), by_student: z.boolean(), by_you: z.boolean(), actor_email: z.string().nullable(), reason: z.string().nullable(),
  /** For a check or an approval: 2 when another person's check came before it. */
  stage: z.number().int().positive().nullable(),
}));

const count = z.number().int().nonnegative();
export const PeriodQuery = z.strictObject({ from: date.nullable() });
export const PeriodAnalytics = z.strictObject({
  logged: count, returned: count, medianReturnSeconds: z.number().nonnegative().nullable(), placeUnknown: count,
  places: z.array(z.strictObject({ name: z.string(), count })),
});

export type ClaimSubmission = z.infer<typeof ClaimSubmission>;
export type ClaimAction = z.infer<typeof ClaimAction>;
export type ClaimSummary = z.infer<typeof ClaimSummary>;
export type StaffClaimDetail = z.infer<typeof StaffClaimDetail>;
export type PickupAuthorization = z.infer<typeof PickupAuthorization>;
export type PickupRedemption = z.infer<typeof PickupRedemption>;
export type RecoveryReceipt = z.infer<typeof RecoveryReceipt>;
export type RecoveryAnalytics = z.infer<typeof RecoveryAnalytics>;
export type MatchNotes = z.infer<typeof MatchNotes>;
export type ClaimHistoryRow = z.infer<typeof ClaimHistoryRows>[number];
export type ClaimTimeline = z.infer<typeof ClaimTimeline>;
export type PeriodAnalytics = z.infer<typeof PeriodAnalytics>;
