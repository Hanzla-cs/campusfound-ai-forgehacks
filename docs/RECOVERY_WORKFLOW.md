# Recovery workflow
Phase 1 operations: lost report (open), found item (available), minimal audit event.
The local core recovery engine lets a student submit a private claim from a saved candidate. Staff review follows item risk and recorded evidence. Approval reserves the item and rejects competitors in one transaction. The approved claimant can issue a short-lived collection QR. An authorized staff member confirms identity, consumes the QR authorization, and records the return in one transaction.

Reports move from `open` to `claim_pending` to `resolved` after handover. Students can close an open report. Claims move from `submitted` to `approved`, `rejected`, or `withdrawn`. Withdrawal, rejection, and revoked approval reopen the report. Revocation invalidates the collection token and frees the reserved item. Staff can reopen a rejected claim, which puts it back to `submitted` with every check to do again. Only a successful handover sets the claim and item to `returned`. Replay returns a conflict.

A matching recommendation leaves the report open until a student submits a claim. AI has no ownership, staff, or collection authority. See the [recovery API](CORE_RECOVERY_API.md) for the roles, evidence requirements, and transitions.
