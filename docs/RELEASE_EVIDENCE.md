# Release evidence

What was checked on the final release, by whom, and what is still open. Status on December 26, 2026.

## The release

| Part | Value |
| --- | --- |
| Final source | `c8c7ab1` in the team's private repository |
| Running on the test site | `ce446ad`. Same application code, packages and settings |
| Difference between them | The tenth migration got its final file name. Documents and tests follow. The SQL is byte for byte the same |
| Database | Ten migrations applied to our test database |
| AI | Cohere `embed-v4.0`, 512 dimensions. Limits and weights unchanged since December 22 |

The commit IDs in this copy are different, because we removed private material from every commit. See [disclosures](DISCLOSURES.md).

## The ten applied migrations

| Version | Name | What it adds |
| --- | --- | --- |
| `20261220183702` | campusfound_foundation | Campuses, members, reports, items, private evidence, history |
| `20261220183703` | rules_matching | Matching by rules, report limits |
| `20261221072112` | core_recovery_engine | Claims, reviews, pickup passes, handover |
| `20261221210000` | recovery_hardening_and_dropoff | Quick Drop-off, private photos, AI suggestions |
| `20261223180027` | recovery_corrections | Fixes from the release audit |
| `20261224072429` | wider_ai_search | More items compared per AI search |
| `20261224072544` | retry_safe_saves | A repeated save is stored once |
| `20261224072631` | recorder_cannot_approve_alone | Whoever recorded a bag or clothing can't approve its claim alone |
| `20261225003356` | mentor_corrections | Dismissals, reopening, claim history, brand and color rules |
| `20261226022935` | contested_claims_need_two | Two staff members for every contested item. An approval taken back returns the claims it closed |

`supabase/pending` holds one more file. It would make the database refuse a save without a request key. The app already sends the key. The file is **not applied**, so leave it out.

## How to read the results

| Kind | What it means here |
| --- | --- |
| Automated | Run by a script on a local copy or in GitHub's checks, without AI |
| Mocked | A stand-in answered instead of Cohere. It proves access rules and failure handling, never matching quality |
| Live AI | Real Cohere, through a script or the hosted test site |
| Hosted | Run on the protected test site |
| Independent | Done by an outside tester, with a record or a cause that we could check |
| Reported | A tester told us the result, and we could not confirm it |

Claude wrote and ran the first four kinds.

## Independent AI tests by the mentor, December 26

Eight scenarios: five clear passes, two qualified passes (AI-02 and AI-07) and one partial failure (AI-01). The full table, with what we verified ourselves, is in [live AI validation](LIVE_AI_VALIDATION.md#independent-mentor-tests-after-the-release).

| Test | Scenario | Result |
| --- | --- | --- |
| AI-01 | A photo that contradicts the words, no desk photo | **Partial failure.** Cause verified, fix deferred until after the competition |
| AI-02 | A returned item is no longer suggested | Provisional pass by the mentor (qualified). We verified it afterwards |
| AI-03 | Wrong photo, and the desk has a photo | Pass. Hosted logs agree |
| AI-04 | Correct photo | Pass. Hosted logs agree |
| AI-05 | Old photo evidence in a later search | Pass, for the tested sequence. Hosted logs agree |
| AI-06 | Photo removed, then a search by words | Pass, for the tested sequence. Hosted logs agree |
| AI-07 | A different backpack that looks similar | Pass with limitation (qualified): the lookalike was suggested, a false-positive candidate. Ownership was not confirmed |
| AI-08 | Ownership protection against a similar photo and wrong proof | Pass: staff rejected the claim for mismatched evidence. No pickup pass was issued |

The "Bring back" defect, where an earlier photo reason returns after a refresh, navigation or a new sign-in, is **not fixed**. We confirmed it in our own local tests. AI-05 and AI-06 did not cover it, because a new search ran before each "Bring back".

## Hosted acceptance of `ce446ad`, December 26

The project lead signed in to each account, and Claude ran the checks in the browser with invented items.

| Check | Result |
| --- | --- |
| One staff member approves either of two rival claims alone | Refused |
| A first check without confirming the conflict, or a second check by the same person | Refused |
| Two staff members send rival approvals in the same hundredth of a second. They did not overlap in the database, see below | One accepted, one refused, item reserved once |
| Old checks reused after an approval was taken back | Refused |
| Rejecting the rival first, then approving alone | Refused |
| New first check, then a second person | Approved |
| Replaced pass, used pass, pass without the identity check, student redeeming | Refused |
| One pass sent four times together. Three requests overlapped in the database | One handover, three refusals |
| Direct calls while signed out | 36 of 36 refused |
| Direct calls as a student to staff functions | 19 of 19 refused |
| Direct calls as staff of another campus | 36 of 36 refused. 18 more with real record numbers of the first campus returned no data |
| Matching with the right photo or words, live AI | Right bag suggested each time |
| **Matching with a photo of a different bag, live AI** | **The wrong photo was accepted.** See [live AI validation](LIVE_AI_VALIDATION.md) |

- **Rival approvals:** ran once. The server logs show that the second request reached the database about 0.08 seconds after the first had finished. It was refused, but the two did not compete for the lock.
- **Handover:** ran once, with four requests from one staff session. Three overlapped and one won. The fourth arrived after the winner.
- **Approvals that truly overlap** are proven only by the local PostgreSQL race tests, which hold both requests at the database lock and release them together. None of this is a load test.
- The records from before the test, 27 claims and 27 passes, were unchanged after it.

## Local results

| Suite | Commit | Result |
| --- | --- | --- |
| Unit | `c8c7ab1` | 172 of 172 cases. The test tool prints 173, because it also counts one group, "embedded database foundation" |
| PostgreSQL and races | `c8c7ab1` | 38 of 38 cases. The test tool prints 39, because it also counts the group that holds them, "recovery engine on isolated PostgreSQL 17" |
| End to end | `ce446ad` | 17 of 17 |
| Browser | `ce446ad` | 26 of 26 |
| Acceptance scenarios | `ce446ad` | 111 passed, 3 failed, 2 blocked, of 116 |
| Photo search, with a stand-in for Cohere | `ce446ad` | 11 of 11 |
| Phone emulation | `ce446ad` | 15 of 15 |

The result files are in `acceptance/results`. The five scenarios that didn't pass:

| Scenario | Why | Other evidence |
| --- | --- | --- |
| M02, M03, M05: reworded reports | Rules need shared words | Passed once with live Cohere, on `ebc2bed` |
| M18: a contradicting photo | Needs live AI | Passed once with live Cohere, for that pair only |
| P04: scan a pass with a real Android phone | Needs a phone | **None yet** |

C17 has a new expected result, approved by the project owner. The old words, the reason and the failing run are kept in `acceptance/scenarios.mjs`.

## Testing by an outside mentor

This section covers the earlier rounds. The mentor tested `00d1919` and part of `635913b`, both before the final release. Not every report left a record that we could check.

- **Defect found and fixed:** one staff member could approve the wrong one of two rival claims for a bag.
- **Reported as passed, and the saved records agree:** wrong proof wasn't approved in a claim without a rival, a claim could be rejected and reopened, and the history was kept.
- **Only partly proven:** the block on repeat claims, hiding items that staff haven't checked, and the daily report limit.
- **Reported as passed, not confirmed by us:** one account couldn't open another's pages. A refused visit leaves no record.
- **Explained in part:** a boot was reported to show "Strong visual similarity" to a backpack. "Bring back" shows an earlier reason without a new search, which we reproduced. The two original photos are missing, so the first search stays unexplained.
- **Not investigated:** a duplicate sign-in message after a session expired.

## Tests reported by team members

The project lead confirmed that these tests were done. They are reported by team members, not independently verified, and they aren't counted in any table above. Their reports are not in this repository, so we give no pass counts here.

| Member | Reported testing | What the records here show |
| --- | --- | --- |
| Yasmin Turki Alharbi | Mobile testing on an iPhone 14 Pro with Safari: navigation, reporting, matching, image uploads and workflows with several accounts. Results are in structured Excel reports | No record of the version, steps or results of the phone tests. The 20 benchmark photographs were used in the [photo test](LIVE_AI_VALIDATION.md#the-teams-photographs), whose results are recorded |
| Mikhail Vetrov | Approval by a second staff member | No record of this member's own tests. The same rule passed our scripted database and hosted tests |
| Saran Vishakan RG | Security auditing and testing | No record of this member's own audit. The security results above come from our scripted tests |

No one has reported scanning a pickup pass with a real Android phone.
