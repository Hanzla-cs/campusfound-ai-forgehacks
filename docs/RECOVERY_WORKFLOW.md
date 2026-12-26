# Recovery workflow
A student can submit a private claim from a saved candidate. Staff review follows item risk and recorded evidence. Two staff members must agree for a valuable item, for every item that two students claim, and when two claims carry the same proof. Approval reserves the item and rejects competitors in one transaction. The approved claimant can issue a short-lived collection QR. An authorized staff member confirms identity, consumes the QR authorization, and records the return in one transaction.

Reports move from `open` to `claim_pending` to `resolved` after handover. Students can close an open report. Claims move from `submitted` to `approved`, `rejected`, or `withdrawn`. Withdrawal, rejection, and revoked approval reopen the report. Revocation invalidates the collection token, frees the reserved item and returns the claims that the approval had closed to `submitted`. Nobody is approved in their place. Staff can reopen a rejected claim, which puts it back to `submitted` with every check to do again. Only a successful handover sets the claim and item to `returned`. Replay returns a conflict.

## Dismissed suggestions
"Not mine" and "None of these are mine" are saved in the database for **one report and one item**. The item stays away from that report after a reload, a new search, a new sign-in and when a search gives it a new candidate id. The student can bring back everything they ruled out on a report. The item stays in the inventory, other students still find it, staff still see every saved suggestion, and the same student finds it again from a new report. It is a choice about a suggestion, not evidence about ownership.

## An item the student already claimed
One student gets one judged claim per item, whichever report it came from. That limits guessing the hidden detail. If a new report matches only such an item, the page names the earlier report instead of saying "No match yet", and doesn't give the reason for the rejection. The way back: the student goes to the desk, staff open the claim in **Claims, Claim history**, and reopen it. If the claim was sent from the wrong report, the student withdraws the reopened claim and claims again from the right one.

## Reopening
Only a rejected claim with an open report and an available item can be reopened, once. It goes back to `submitted`, earlier checks no longer count, and the two-person rule applies again. The rejection, its reason and who reopened the claim stay in the case history. A returned or withdrawn claim can't be reopened.

A matching recommendation leaves the report open until a student submits a claim. AI has no ownership, staff, or collection authority. See the [recovery API](CORE_RECOVERY_API.md) for the roles, evidence requirements, and transitions.

## Pickup passes in the case history
Each pass the student makes and each one it replaces is a line in the case history, with its time. The code itself is never shown there. Older cases show only what was recorded when it happened. Nothing is filled in afterwards.

## Safety tips
"Be prepared before it's lost" opens by itself until a student closes it once. The database remembers that for this student and campus, so it holds on every device and another student on the same device still sees it. Every student with an account sees it once more after the release, because earlier the browser remembered it. If the campus can't be asked, it stays closed. It is always in **Profile**. CampusFound doesn't ask for or store the reference photos it recommends.
