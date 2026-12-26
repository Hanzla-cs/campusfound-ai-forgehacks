# Team handoff

> **Working note from December 20 to 23, kept for the record.** Its status and migration lists are out of date. For the final release, see [release evidence](RELEASE_EVIDENCE.md).

Base: feat/core-backend, pending review into main. Fetch the latest remote before editing; never reset, force-push or overwrite teammate work.
- AI: own src/features/matching implementation and fixtures/tests. Read matching contract and shared type schemas. No database writes, private evidence or role changes; document actual provider and measured results.
- UI: own student and staff route groups, components and PWA assets. Use shared types and contracts. Routes must not conflict: /student/*, /staff/*; auth is under /auth. Work from clearly labeled synthetic fixtures until backend endpoints exist. Do not edit shared migrations or replace actual API calls with mocks in deployment.
- QA: own docs/qa (synthetic photos and reproducible manual checks). No real IDs or personal documents. Mark PASS / FAIL / NOT RUN with environment and evidence.
- Core: owns migrations, auth, API and security, shared types. Coordinate changes here before editing.
After foundation PR review and merge, each teammate should git fetch origin, git switch their branch, git merge origin/main (resolve conflicts normally), then push their branch. If starting sooner, read the contracts on feat/core-backend or merge that branch deliberately after discussing with the lead. Keep commits scoped, open PRs, and never merge own work unreviewed.
