import { z } from "zod";
import { Category, ClaimStatus, uuid } from "./contracts";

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

export type ClaimSubmission = z.infer<typeof ClaimSubmission>;
export type ClaimAction = z.infer<typeof ClaimAction>;
export type ClaimSummary = z.infer<typeof ClaimSummary>;
export type StaffClaimDetail = z.infer<typeof StaffClaimDetail>;
export type PickupAuthorization = z.infer<typeof PickupAuthorization>;
export type PickupRedemption = z.infer<typeof PickupRedemption>;
export type RecoveryReceipt = z.infer<typeof RecoveryReceipt>;
export type RecoveryAnalytics = z.infer<typeof RecoveryAnalytics>;
