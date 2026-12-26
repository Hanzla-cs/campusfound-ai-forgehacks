# Acceptance suite

100 frozen scenarios for the whole app, plus seven corrections and nine session scenarios. `scenarios.mjs` and `fixtures.mjs` hold the steps, expected results and invented items. They were committed in `15c0e6f` before the first run. Don't change an expected result to get a PASS. Two were changed with the project owner's approval: see F03 and C17 below.

- `run.mjs` runs all scenarios, or only the ids you name, and writes one new file per run to `results/`. It never overwrites a file.
- It only works against a **disposable** local Supabase stack. It creates accounts and stops containers. Never point it at the hosted project.
- `run-photo.mjs` runs the photo search scenarios in `scenarios-photo.mjs`, campus separation of AI matching included. `ai-stand-in.mjs` answers instead of the real AI, so it proves access and privacy, not accuracy.
- `results/trials/` holds earlier runs. Some failures there were faults in the tests, and R14 in the first one was a real defect. Each file says which.
- One more run was thrown out without a result file. It had reached a leftover copy of the app instead of the one it started, and the runner now refuses that.

Claude wrote and ran these tests, so they are not independent testing. Scenarios with `where: "both"` also need a check on the hosted site.

The results that count were made on `93146f5`. The final release is `ce138ced77ef0ffc42e7fe4bde29a1969b13e5c1`. The release work compared the two with `git diff` and found identical files, so the results carry over.

## Candidate `4a93273`

The candidate changed the handover page, so `cases-b.mjs` now checks the code before it confirms, and it runs only against `4a93273` or later. `corrections.mjs` adds seven scenarios (N01 to N07) for what the candidate introduced.

- First full run: 99 PASS, 6 FAIL, 2 BLOCKED. M02, M03 and M05 fail as before, because simple rules need shared words.
- C14 and C15 failed because the test looked for old wording and for a suggestion that is now hidden. The expected results are unchanged, and both passed after the test was corrected.
- F03 still fails. Its expected result says that the page tells staff to reload. The page now tells them to look under Needs checking instead. It doesn't claim success, and the item is listed once. The result stays FAIL.

## Integrated candidate (PR 13, 14 and 15 with the CF-B001 fix)

Run on `f0b6981`: the 107 earlier scenarios gave 101 PASS, 4 FAIL, 2 BLOCKED, the same totals as `4a93273`. The seven new ones in `cases-session.mjs` (T01 to T07) all pass. Photo search 11 of 11, phone emulation 15 of 15, WebKitGTK 15 of 15.

- The first full run (`4379985`) also failed A01 and R13. A01 looked for the old home heading, which PR 15 changed on purpose. R13 sent the same photo four times, and since PR 14 a repeated photo counts once. Both tests were corrected and their expected results are unchanged.
- M02, M03 and M05 still fail without AI, and M18 and P04 are still blocked.
- F03 still fails its frozen wording. The page now says to send the form again and that it won't be saved twice. T07 proves that.
- T01 and T05 fail on `1ab15aa`, the same code without the fix. That file is kept in `results/`.
- Three result files from short diagnostic runs were deleted: two of A01 with the old heading, and one where T03 counted address changes as page loads.

## F03 changed on 24 December 2026

The project owner approved a new expected result for F03. The old words, the reason and the last failing result are in `changedExpectations` in `scenarios.mjs`, and every result file from then on repeats them. **The earlier FAIL results stay as they are.** They were right: the page didn't do what the old words asked.

- Old: "The page does not claim success and says to reload before trying again. After a reload the item is listed once"
- New: "The page does not claim success and says that the form can be sent again without saving twice. Sending it again from the same page returns the item that was saved first, and after a reload the item is listed once"

The test now loses the answer of a save that really happened, sends the form again and compares both answers. T08 does the same for lost reports, found items and claims. T09 changes the form before sending it again: the change isn't taken as saved, and the page says so.

`live-ai.mjs` runs M02, M03, M05 and M18 with the real Cohere API. See `docs/LIVE_AI_VALIDATION.md`.

## Results on `ebc2bed`

All 116 scenarios on a local database with every waiting migration: 111 PASS, 3 FAIL (M02, M03, M05, without AI), 2 BLOCKED (M18, P04). Photo search 11 of 11, phone emulation 15 of 15, WebKitGTK 15 of 15.

The live run of `live-ai.mjs` on the same commit passed M02, M03, M05, M18 and both controls with the real Cohere API. It runs the matching code only, so the FAIL and BLOCKED results of the full app without AI stay as they are.

## Results on `2d5cb71` (mentor corrections)

All 116 scenarios on a local database with every migration: 111 PASS, 3 FAIL (M02, M03, M05, without AI), 2 BLOCKED (M18, P04). These are the same results as on `ebc2bed`. Photo search 11 of 11 and phone emulation 15 of 15, with a stand-in for the AI. No expected result changed. `mobile.mjs` now also measures the claim history page.

The runs on `546119f` and `f14336a` are in `results/trials/`. On `546119f` MB08 failed because a heading had changed, and the app now keeps the old heading.

Not run for this candidate: live Cohere (no key and no network access to it here) and WebKitGTK.

## Results on `0218d80` (sign-in page, part colors, safety tips, campus desk page)

All 116 scenarios on a local database with every migration: 111 PASS, 3 FAIL (M02, M03, M05, without AI), 2 BLOCKED (M18, P04). The same as on `2d5cb71`. Photo search 11 of 11 and phone emulation 15 of 15 on `30401a6`, which changes only documents, with a stand-in for the AI. No expected result changed. The setup now closes the safety tips for each new student through the database, because the browser no longer remembers them.

Not run for this candidate: live Cohere, WebKitGTK and real phones.

## Results on `9a03152` (fixes after the independent review)

The same: 111 PASS, 3 FAIL (M02, M03, M05, without AI), 2 BLOCKED (M18, P04). Photo search 11 of 11 and phone emulation 15 of 15, with a stand-in for the AI. No expected result changed.

## Results on `e11ae11` (two people for contested items)

All 116 scenarios on a local database with `20261226022935`: 110 PASS, 4 FAIL, 2 BLOCKED. M02, M03, M05, M18 and P04 are as before.

- C17 failed its frozen words "the rival can claim again". Now the rival's own claim goes back to review by itself, so a second one is refused with 409. **The project owner approved new words on 25 December 2026.** The old ones and the reason are in `changedExpectations`. The FAIL in that file stays as it is. C17 needs `20261226022935`: without it the rival's claim stays rejected and the scenario fails.
- C11 checked both rival claims with one person. Its frozen setup says "one checked", and one person's check now counts for one claim only, so the test checks one. The expected result is unchanged.

## Results on `ce446ad` (the final application code)

All 116 scenarios on a local database with all ten migrations: 111 PASS, 3 FAIL (M02, M03, M05, without AI), 2 BLOCKED (M18, P04). C17 passes with its new expected result. Photo search 11 of 11 and phone emulation 15 of 15, with a stand-in for the AI.

These files name the tenth migration by its first number, `20261226000000`. The final release `c8c7ab1` renames it and changes no application code.
