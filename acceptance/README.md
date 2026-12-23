# Acceptance suite

100 scenarios for the whole app. `scenarios.mjs` and `fixtures.mjs` hold the steps, expected results and invented items. They were committed in `15c0e6f` before the first run. Don't change an expected result to get a PASS.

- `run.mjs` runs all scenarios, or only the ids you name, and writes one new file per run to `results/`. It never overwrites a file.
- It only works against a **disposable** local Supabase stack. It creates accounts and stops containers. Never point it at the hosted project.
- `run-photo.mjs` runs the photo search scenarios in `scenarios-photo.mjs`, campus separation of AI matching included. `ai-stand-in.mjs` answers instead of the real AI, so it proves access and privacy, not accuracy.
- `hosted-isolation.js` checks campus separation on the deployed site from the browser console. It expects refusals only.
- `results/trials/` holds earlier runs. Some failures there were faults in the tests, and R14 in the first one was a real defect. Each file says which.
- One more run was thrown out without a result file. It had reached a leftover copy of the app instead of the one it started, and the runner now refuses that.

Claude wrote and ran these tests, so they are not independent testing. Scenarios with `where: "both"` also need a check on the hosted site.

The results that count were made on `93146f5`. The final release is `ce138ced77ef0ffc42e7fe4bde29a1969b13e5c1`. The release work compared the two with `git diff` and found identical files, so the results carry over.

`count-records.mjs` walks through Part 2 of the manual tests once in a disposable copy and counts the records it leaves. It needs the same settings as `run-photo.mjs`.
