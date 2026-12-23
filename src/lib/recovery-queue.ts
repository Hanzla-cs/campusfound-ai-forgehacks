import type { InventoryRecord } from "@/types/contracts";
import type { StaffClaimDetail } from "@/types/recovery";

/** One claim in the staff lists. It has no field for private proof, so a list can't leak any. */
export interface QueuedClaim {
  id: string; reportId: string; status: "submitted" | "approved"; risk: StaffClaimDetail["risk"];
  submittedAt: string; competing: number; item: InventoryRecord;
}
export const submittedAt = (d: StaffClaimDetail) =>
  d.custody.find((e) => e.entity === "claim" && e.kind === "claim_submitted")?.at ?? d.custody.at(-1)?.at ?? new Date(0).toISOString();

/** Longest wait first. */
export function claimQueue(details: StaffClaimDetail[], items: InventoryRecord[]): QueuedClaim[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const rows: QueuedClaim[] = [];
  for (const d of details) {
    const item = byId.get(d.itemId);
    // A claim decided while the list was being read is no longer waiting.
    if (!item || (d.status !== "submitted" && d.status !== "approved")) continue;
    rows.push({
      id: d.id, reportId: d.reportId, status: d.status, risk: d.risk, submittedAt: submittedAt(d), item,
      competing: details.filter((o) => o.id !== d.id && o.itemId === d.itemId && o.status === "submitted").length,
    });
  }
  return rows.sort((a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt));
}
