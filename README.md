# CampusFound AI

**Find. Verify. Recover.**

> ForgeHacks December 2026 | Four-person team | Development in progress

## Overview
CampusFound AI is an intelligent institutional property recovery, ownership verification and fraud prevention platform. A student-facing mobile PWA connects with a university-facing staff dashboard through one secure backend. AI ranks possible matches, private evidence supports verification, authorized staff approves recovery, and deterministic backend rules enforce release.

## Mission
Make lost-property recovery faster, safer and more accountable through artificial intelligence, verified ownership and trusted institutional workflows.

## Positioning
CampusFound AI is not a conventional lost-and-found noticeboard. It is a planned end-to-end institutional recovery platform for students, campus security and student services. Initial validation uses synthetic data and does not imply university endorsement or pilot authorization.

## Planned core features
- Lost and found reporting; staff-confirmed physical custody.
- Multimodal image and text matching with contextual location, time and item characteristics; explainable ranking and no-match handling.
- Private ownership evidence; conflicting and duplicate claim review; human approval.
- Deterministic authorization, atomic reservation and single-use expiring QR handover (manual staff confirmation if QR is not safely ready).
- Digital chain of custody, restricted audit logs and institutional data isolation.
- Mobile-first student PWA and desktop-first staff command center.

## Planned technology stack
| Layer | Technology |
| --- | --- |
| Application | Next.js, TypeScript, Tailwind CSS, responsive PWA |
| Data and identity | Supabase PostgreSQL, Auth, private Storage, RLS |
| Matching | Server-side multimodal embeddings, contextual scoring and honest semantic/rules fallback |
| Security | Deterministic database transitions, scoped roles, role/campus authorization |
| Deployment | Vercel; GitHub feature branches and pull requests |

AI suggests. Evidence verifies. Authorized staff decides. The backend enforces. No model may approve claims or release items.

## Team workstreams
| Owner | Branch | Responsibilities |
| --- | --- | --- |
| Hanzla — Project Lead | feat/core-backend | Architecture, database, authentication, claims, security, integration, business strategy, presentation |
| Member 2 — AI Engineer | feat/ai-matching | Multimodal matching, context/ranking, fallback and evaluation |
| Member 3 — UI Engineer | feat/mobile-web-ui | Student mobile PWA, staff web dashboard, API integration and responsive UX |
| Member 4 — QA Support | docs/qa-support | Synthetic item photos, assigned manual tests, bug notes and demo materials |

## Development workflow
1. Clone the repository and switch to your assigned branch. Never make routine feature commits directly to main.
2. Keep changes scoped to your workstream. Coordinate schema and shared API contracts with Hanzla before changing them.
3. Push feature branches and open pull requests targeting main. Include what changed, verification evidence and known limitations.
4. The project lead reviews and merges after integration/security checks. Communicate blockers immediately; daily 15-minute check-in.
5. Never commit secrets, real student data, identity documents or private ownership evidence. Copy .env.example to a local .env.local and configure only approved credentials.

## Delivery milestones (MST)
- Dec 20: Working foundation and initial integration; six-hour checkpoint.
- Dec 22: Complete recovery workflow.
- Dec 23: Security, AI evaluation and integration testing.
- Dec 24: Stable release and feature freeze.
- Dec 25–26: Final regression, pitch and demo.
- Dec 27: Submit before 10 AM MST.

## Status and disclosure
Repository initialized during the event. See Phase 1 development foundation below for the current status; deployment, live database integration, AI metrics and institutional adoption are not yet verified. Pre-event research and design must be disclosed accurately; preserve event-period commit history. Production data requires institutional approval and privacy/security review.

## Phase 1 development foundation
The feature branch now contains a Next.js scaffold, shared typed contracts, SQL migration, development sign-in, identity API, student report and staff custody-intake APIs. Full AI ranking, UI/PWA, claims and secure handover are reserved for the next phase. No actual recovery/AI metrics are claimed.

```sh
npm ci
# Copy .env.example to .env.local; configure dedicated test project locally.
npm run dev
npm run typecheck
npm run lint
npm test
npm run build
```

See [Supabase setup](docs/SUPABASE_SETUP.md), [API contracts](docs/API_CONTRACTS.md), [team handoff](docs/TEAM_HANDOFF.md), [architecture](docs/ARCHITECTURE.md), [database schema](docs/DATABASE_SCHEMA.md), [security model](docs/SECURITY_MODEL.md), [recovery workflow](docs/RECOVERY_WORKFLOW.md), and [QA checklist](docs/QA_CHECKLIST.md).

Local embedded PostgreSQL tests validate migration/role behavior with a synthetic auth adapter. They do not replace actual Supabase login, hosted storage and independent device tests. Keep all demo data synthetic and all credential files untracked.
