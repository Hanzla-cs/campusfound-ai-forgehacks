# Recovery integration handoff

> **Working note from December 20 to 23, kept for the record.** Its status and migration lists are out of date. For the final release, see [release evidence](RELEASE_EVIDENCE.md).

Built from integration commit `5b743763281f29ca50293c7cdba2c99a85e36705` on `feat/core-recovery-engine`. The proposed migration is [20261221072112_core_recovery_engine.sql](../supabase/migrations/20261221072112_core_recovery_engine.sql). The hosted development ledger contains foundation and rules matching. The later [hardening and drop-off migration](../supabase/migrations/20261221210000_recovery_hardening_and_dropoff.sql) is also pending. Integration steps for each teammate are in [INTEGRATION_CONTRACTS.md](INTEGRATION_CONTRACTS.md). Both migrations require separate approval and a fresh hosted migration list and dry-run before deployment.

The migration reuses the existing claims, evidence, handover, and audit tables. It adds constraints for duplicate claims and outstanding collection authorizations. Existing rows are retained. Check for legacy duplicates before deploy if another environment has already written directly to those tables. The hosted two-account fixture has one reviewer. A hosted high-risk approval test will need a second synthetic authorized reviewer.

## Member 2 — matching and contradictory modalities

Use the existing `MatchingEngine` input and candidate contract in [src/features/matching/contract.ts](../src/features/matching/contract.ts). Send public-safe features and already-authorized transient image references only. Staff intake evidence, ownership evidence, verification events, user identities, signed pickup tokens, and service credentials stay within the recovery boundary.

Use [multimodal-contradiction.json](../tests/fixtures/multimodal-contradiction.json) as the acceptance fixture. Render simple synthetic objects matching the listed image scenes, without personal information or university assets. Give the report image and description conflicting categories. Include the two offered candidates so image and text each have a different obvious winner. Run with a deterministic provider stub first, then record the actual provider and version for a provider integration test.

- The contradiction fixture expects `no_match` with an empty candidate list. Keep the report open. The same response is valid for both orderings of the candidate list.
- For the positive control, align the image with the description. Only the eligible consistent candidate may be recommended, with an explanation grounded in public-safe features.
- Include an unavailable provider case. Return `unavailable` with no candidates, or use a clearly labeled `rules_only` fallback where an independently valid rule admits a candidate.
- Reject output containing IDs outside the eligible set, cross-institution candidates, approval instructions, sensitive evidence, or extra privileged fields. The matching provider gets no recovery RPC, direct database writer, or service credentials.
- Verify that high model confidence and adversarial approval text produce no claim, approval, handover authorization, or status change. A recommendation can lead to a student's explicit claim submission. Backend ownership verification and staff approval remain mandatory.

The application still uses rules matching. No AI provider is wired into authoritative recovery transitions.

## Member 3 — student PWA and staff dashboard

Use the [shared API contracts](CORE_RECOVERY_API.md). Implement student progress from the database status. `approved` enables the collection-code action and `returned` confirms recovery. Create and render the QR locally in the student session. In the staff dashboard, fetch private details only when opening a scoped claim and use the server-provided flags to render the required checks.

Gate handover on the staff identity check and on a valid server receipt. Show explicit state for conflicts, loading, provider failure, and expired codes. Read recovery metrics from the analytics route. Keep demo fixtures and outage messaging distinct from live records.

## Local verification

Passing results on this branch were 47 automated tests, 60 authenticated HTTP mock checks, 16 PostgreSQL test results including the parent suite, and 8 end-to-end tests against a local Supabase stack. Lint, explicit typecheck, and production build passed. The PostgreSQL suite also injected an audit write failure and confirmed that the handover and token consumption rolled back together.

Run `npm test`, `npm run lint`, `npm run build`, `npm run typecheck`, and `npm run test:http-auth` after the build. The HTTP suite uses real Next.js handlers with mocked auth and backend responses.

Run `npm run test:postgres` with a fresh offline PostgreSQL 17 test container using the following example. It applies all four migrations to empty local schemas, uses separate authenticated database sessions for competing submissions, approvals, and redemption, and verifies both race clients are waiting on the transaction lock before releasing them. Test cases use synthetic records. Remove this disposable container when finished.

```powershell
docker run --detach --pull never --rm --name campusfound-core-recovery-test --network none --tmpfs /recovery-test:rw,nosuid,nodev,size=512m --entrypoint bash public.ecr.aws/supabase/postgres:17.12.0.002 -c 'chown postgres:postgres /recovery-test && su -s /bin/bash postgres -c "initdb --encoding=UTF8 --no-locale --auth=trust -D /recovery-test/data" >/dev/null && exec su -s /bin/bash postgres -c "postgres -D /recovery-test/data -c listen_addresses= -c unix_socket_directories=/recovery-test"'
npm run test:postgres
docker rm -f campusfound-core-recovery-test
```

The SQL rehearsal uses a PostgreSQL instance with the Supabase Auth/Storage interfaces stubbed for fixtures. Hosted Phase A verified independent password sign-in for the two existing synthetic accounts, then checked reporting, inventory, matching, and authorization through hosted Auth and the Data API. The recovery APIs have only been exercised locally. The Phase A test rows were removed after verification.

`npm run test:e2e` needs a built app and a local Supabase stack with all four migrations. Set `CF_E2E_URL`, `CF_E2E_ANON_KEY` and `CF_E2E_SERVICE_KEY` from that stack. The suite refuses any host that is not local. `npm run test:e2e-browser` uses the same settings and replays the mentor's findings through the real pages. Set `CF_BROWSER` to use another Chromium.
