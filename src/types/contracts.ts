import { z } from "zod";
export const Role = z.enum(["student","staff","institution_admin"]);
export const Category = z.enum(["electronics","bags","wallets","keys","clothing","stationery","bottles","other"]);
export const ReportStatus = z.enum(["open","claim_pending","resolved","closed"]);
export const InventoryStatus = z.enum(["unverified","available","reserved","returned"]);
export const ClaimStatus = z.enum(["submitted","approved","rejected","returned","withdrawn"]);
export const uuid = z.string().uuid();
export const SafeDescription = z.string().trim().min(3).max(500);
const DateTime = z.string().datetime({offset:true});
/** When an item was lost or found: never in the future, apart from a phone clock that runs a little fast, and never an impossible year. */
export const CLOCK_SLACK_MS = 5*60_000, EARLIEST_ITEM_YEAR = 2000;
const PastDateTime = DateTime.refine(v=>{const t=Date.parse(v);return t<=Date.now()+CLOCK_SLACK_MS&&t>=Date.UTC(EARLIEST_ITEM_YEAR,0,1);},"Must be a real time that isn't in the future");
const common = {
  institutionId: uuid, category: Category, description: SafeDescription,
  color: z.string().trim().max(50).nullable().optional(),
  locationId: uuid.nullable().optional(), occurredAt: PastDateTime
};
export const LostReportInput = z.object(common).strict();
export const FoundItemInput = z.object({...common, privateEvidence:z.string().trim().min(3).max(1000),
  custodyNote:z.string().trim().max(500).nullable().optional()}).strict();
export const ClaimInput = z.object({institutionId:uuid,reportId:uuid,candidateId:uuid,privateEvidence:z.string().trim().min(3).max(1000)}).strict();
export const DecisionInput = z.object({institutionId:uuid,decision:z.enum(["approve","reject"]),reason:z.string().trim().min(3).max(500)}).strict();
export const MatchMethod = z.enum(["semantic","multimodal","rules_only"]);
export const MatchInput = z.object({category:Category, description:SafeDescription,color:z.string().max(50).nullable(),locationId:uuid.nullable(),occurredAt:DateTime,
  imageRef:z.string().max(300).nullable()}).strict();
export const Candidate = z.object({id:uuid,rank:z.number().int().min(1).max(3),score:z.number().min(0).max(1),
  description:SafeDescription,category:Category,color:z.string().nullable(),locationLabel:z.string().nullable(),
  reasons:z.array(z.string().max(200)).max(5),method:MatchMethod,version:z.string().min(1)}).strict();
// Shared live adapter schemas; no import from a server-only module.
export const LocationSummary = z.object({id:uuid,name:z.string().min(1).max(120)}).strict();
export const LocationList = z.array(LocationSummary);
export const RulesMatchRequest = z.object({institutionId:uuid}).strict();
export const CandidateList = z.array(Candidate).max(3);
const RulesCandidate = Candidate.extend({method:z.literal("rules_only"),version:z.literal("rules-v2")});
export const RulesMatchResult = z.discriminatedUnion("state",[
  z.object({state:z.literal("matched"),method:z.literal("rules_only"),version:z.literal("rules-v2"),candidates:z.array(RulesCandidate).min(1).max(3)}).strict(),
  z.object({state:z.literal("no_match"),method:z.literal("rules_only"),version:z.literal("rules-v2"),candidates:z.tuple([])}).strict(),
]);
// POST /api/reports/:id/matches. AI output is only ever a suggestion and is always labeled with its method.
const AiMethod = z.enum(["semantic","multimodal"]);
export const MatchRunResult = z.union([RulesMatchResult,
  z.object({state:z.literal("matched"),method:AiMethod,version:z.string().min(1),candidates:z.array(Candidate.extend({method:AiMethod})).min(1).max(3)}).strict(),
  z.object({state:z.literal("no_match"),method:AiMethod,version:z.string().min(1),candidates:z.tuple([])}).strict(),
]);
// Quick Drop-off. An unverified deposit is in custody but cannot be matched, claimed or released.
export const QuickIntakeInput = z.object({institutionId:uuid,category:Category,receivedLocationId:uuid,custodyConfirmed:z.literal(true),
  color:common.color,description:SafeDescription.nullable().optional(),foundLocationId:uuid.nullable().optional(),
  foundAt:PastDateTime.nullable().optional(),storageLocation:z.string().trim().min(1).max(120).nullable().optional()}).strict();
export const VerifyDepositInput = z.object({institutionId:uuid,description:SafeDescription,privateEvidence:z.string().trim().min(3).max(1000),
  storageLocation:z.string().trim().min(1).max(120),category:Category.optional(),color:common.color,
  foundLocationId:uuid.nullable().optional(),custodyNote:z.string().trim().max(500).nullable().optional()}).strict();
export type MatchRunResult = z.infer<typeof MatchRunResult>;
export type QuickIntakeInput = z.infer<typeof QuickIntakeInput>;
export type VerifyDepositInput = z.infer<typeof VerifyDepositInput>;
export type LocationSummary = z.infer<typeof LocationSummary>;
export type RulesMatchRequest = z.infer<typeof RulesMatchRequest>;
export type RulesMatchResult = z.infer<typeof RulesMatchResult>;
export type Role = z.infer<typeof Role>;
export type LostReportInput = z.infer<typeof LostReportInput>;
export type FoundItemInput = z.infer<typeof FoundItemInput>;
export type MatchInput = z.infer<typeof MatchInput>;
export type Candidate = z.infer<typeof Candidate>;
export type ErrorCode = "UNAUTHENTICATED"|"FORBIDDEN"|"INVALID_INPUT"|"NOT_FOUND"|"CONFLICT"|"NOT_CONFIGURED"|"NOT_IMPLEMENTED"|"RATE_LIMITED"|"PHOTO_NOT_COMPARED"|"REPORT_TOO_VAGUE"|"UNAVAILABLE"|"ALREADY_SAVED"|"INTERNAL";
export type ApiResult<T> = {data:T;error:null}|{data:null;error:{code:ErrorCode;message:string}};
export interface Membership { institution_id:string; role:Role; institutions:{name:string}|null }
export interface CurrentUser { id:string; memberships:Membership[] }
export interface ReportSummary {id:string;institution_id:string;category:z.infer<typeof Category>;description:string;color:string|null;location_id:string|null;occurred_at:string;status:z.infer<typeof ReportStatus>;created_at:string;}
export interface InventorySummary extends Omit<ReportSummary,"status"> {status:z.infer<typeof InventoryStatus>;}
/** Staff inventory row. Adds custody fields without changing the InventorySummary the UI already builds. */
export interface InventoryRecord extends InventorySummary {reference:string;received_at:string;received_location_id:string|null;storage_location:string|null;}
export interface ItemImage {id:string;url:string;created_at:string;}
