# CampusFound AI

**Find. Verify. Recover.**

ForgeHacks December 2026, Open Innovation track, team of four.

CampusFound helps a campus desk return lost property to the right person. AI suggests which found item matches a student's report. Private proof and staff approval decide who gets it, and a single-use pass controls the handover.

It is a working prototype on synthetic data. No campus has used it or endorsed it.

## The problem

A campus lost-and-found has two jobs: finding the item, and proving whose it is. A public noticeboard helps with the first and hurts the second. Once everyone can read "black backpack, library", anyone can claim it.

## How a recovery works

1. Staff receive the item and record a hidden detail that students never see.
2. The student describes the loss in their own words and can add a photo for one search.
3. The system suggests up to three items, or says there is no match.
4. The student claims an item and sends proof that only desk staff can read.
5. Staff compare the proof with the hidden detail. Electronics, wallets, keys and "something else" need two different staff members. For bags and clothing, whoever recorded the item can't approve the claim alone.
6. The approved student gets a pickup pass that lasts ten minutes and works once.
7. Staff check identity in person and confirm. The case history records each step.

## How AI is used

- The server sends item descriptions and photos to Cohere's pre-trained `embed-v4.0` model and compares the results. We did not train a model.
- It combines photo, words, place, time and color with starting weights of 40, 30, 15, 10 and 5 percent. When a signal is missing, the others are rescaled.
- Fixed minimum scores must be passed before anything is suggested.
- Word rules then look for contradictions. If both descriptions name a brand on the list for that type of item, and the brands differ, the item isn't suggested, however high the score. A clearly different color holds an item back unless the rest matches closely.
- If a text search can't reach the AI, a rules matcher in the database takes over, and the screen says so.
- The matching code can store suggestions. It has no path to approve a claim or release an item, and proof and hidden details are never sent to the AI.

## Try it without any keys

You need Node.js 24.

1. Run `npm ci`.
2. Create a file named `.env.local` in the project folder with this one line:

   ```
   NEXT_PUBLIC_CF_DEMO=1
   ```

3. Run `npm run dev`.

Open http://localhost:3000/student for the student side and http://localhost:3000/staff for the campus desk. The sign-in page doesn't work in this mode, because there is no database. This demo mode uses invented data and simple rules, **not** live AI, and the data stays in your browser.

## Run the full app

Start with an empty Supabase project of your own.

1. Run the nine files in `supabase/migrations` in filename order. Leave out the file in `supabase/pending`.
2. Create test accounts and data by following [Supabase setup](docs/SUPABASE_SETUP.md).
3. Copy `.env.example` to `.env.local` and fill in `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Remove `NEXT_PUBLIC_CF_DEMO` if you set it.
4. For live AI matching, also set `COHERE_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and `CF_AI_MATCHING=on`. Without them the app uses rules matching.
5. Run `npm run dev`.

Never commit keys or real student data.

## Checks

```sh
npm run typecheck
npm run lint
npm test
npm run build
```

GitHub Actions also runs the PostgreSQL recovery and race tests.

## Results so far

All rows are for the final release, `635913b`, unless the row names another version.

| Test | Where | Result |
| --- | --- | --- |
| Unit tests | Release code | 172 of 172 passed |
| Database and race tests | Local PostgreSQL | 34 of 34 passed |
| 116 acceptance scenarios | Local copy, rules matching without AI | 111 passed, 3 failed, 2 blocked |
| Hosted check | Protected test site, live Cohere | 56 of 56 passed, in one run |
| The 3 failed scenarios and 1 blocked one, with live Cohere | Script on an earlier version, `ebc2bed` | 4 of 4 passed, one try each |
| Held-out descriptions, live Cohere | Script on an earlier version, `93146f5` | 52 of 52 found, 0 of 28 wrong suggestions |

- **An AI coding assistant wrote and ran these tests.** They are not independent.
- **The hosted check** used invented items, drawn photos and simulated phone sizes. A first attempt stopped early because one test account's password was refused. It had 13 passes and 2 failures. The full run followed the same evening.
- **The 3 failures** are reworded reports that rules matching misses. The other blocked scenario needs a real Android phone.
- **The held-out descriptions** were written by our team. That row is not campus accuracy, and it was measured before the brand and color rules were added.
- **An outside mentor** tested an earlier version, `00d1919`, and found defects. We fixed the confirmed ones. The mentor has since tested part of the final release.
  - **Reported as passed, and the saved records agree:** wrong proof wasn't approved, a claim could be rejected and reopened, and the history was kept.
  - **Only partly proven:** the block on repeat claims, hiding items that staff haven't checked, and the daily report limit.
  - **Reported as passed, not confirmed by us:** staff saw a warning about competing claims, compared the proof side by side and opened the other claim. The records show the two claims and a first staff check, but not what was on the screen. The mentor also reported that one account couldn't open another's pages. A refused visit leaves no record.
  - **Not run by the mentor:** the automatic rejection of the losing claim. The saved records show it working once for a member of our team, on another item.
  - **Still open:** the mentor's reports about AI matching. In one, a photo of an unrelated item was reported to show "Strong visual similarity" to a backpack. We haven't reproduced it or found the cause. In a second try, the mentor reported no match, and the server logs show a finished photo comparison.
- **Testing by our own team** on the final release isn't finished, so it isn't counted in the table.

## Known limitations

- No real phone has been tested, and nobody has been timed using Quick Drop-off.
- Item descriptions and photos go to Cohere. The training opt-out isn't available on our trial account, so don't use real student data.
- AI can suggest a lookalike. A match score doesn't show who the owner is.
- The brand and color rules use fixed word lists. A report that names only another object's brand, such as "headphones left next to a Dell monitor", can hide the right item. The lists also depend on the type of item. Dell isn't on the list for bags, so a report of a Dell backpack can still bring up a Samsonite bag.
- AI usage limits are kept in each server's memory, so they aren't a firm spending cap.
- Staff can't correct an item's description or found date after saving it.

## Built with

Next.js 16, React 19, TypeScript, Tailwind CSS, Supabase (PostgreSQL, sign-in and private storage), Cohere and Vercel.

Images and fonts: [image credits](docs/IMAGE_CREDITS.md).

More detail: [architecture](docs/ARCHITECTURE.md), [security model](docs/SECURITY_MODEL.md), [recovery workflow](docs/RECOVERY_WORKFLOW.md), [database schema](docs/DATABASE_SCHEMA.md), [live AI validation](docs/LIVE_AI_VALIDATION.md).

## Team contributions

Hanzla Ali, a university student, leads a team of four. The other three names: **TO CONFIRM.**

The table counts the 106 commits up to the final release. Later commits only edit documents for judges.

| GitHub name | Commits | What the commits cover |
| --- | --- | --- |
| Hanzla-Ali | 18 | Project lead. Shared foundation and contracts, photo matching, release integration |
| Rg9906 | 3 | AI matching engine, fallback, evaluation cases and threshold checks |
| ImmortalBobik | 5 | Student phone app, staff website and connection to the live API |
| BeagelDars | 4 | Sign-in redesign, date checks, found item filters |
| Claude | 75 | AI coding assistant, working at the team's direction |
| Codex | 1 | AI coding assistant. First version of the recovery engine |

ChatGPT has no commits, because it was used outside the repository. Its part is described below.

## Disclosures

- **AI-assisted development:** the team used Claude, Codex and ChatGPT.
  - **Claude and Codex** wrote 76 of the 106 commits, at the team's direction. Other commits also name Claude as a co-author where it helped. Claude also wrote and ran the automated tests and most of the documentation.
  - **ChatGPT** helped with product strategy, architecture, workflow design, security requirements, development planning, testing strategy, analysis of the defects our mentor found, checks of the GitHub work and preparation for this competition.
  - **The sign-in page** follows a mockup that ChatGPT generated: its layout and most of its wording. The page was then written as code. The mockup picture and the library scene in it are not in this repository.
- **AI in the product:** Cohere `embed-v4.0`, pre-trained.
- **This repository** is a copy of the team's private repository, made for judging. Commit authors, dates and order are unchanged. We changed the following in every commit, so the commit IDs are different:
  - Removed the files about running our own test site: release, backup and migration notes, tester instructions, account setup scripts, and records of the hosted tests.
  - Replaced personal email addresses, test site addresses, test account names and internal project names with neutral ones.
  - Removed links to private AI sessions from commit messages. The lines that credit Claude as a co-author are unchanged.
  - Replaced the sign-in page's background photo with a plain color picture. Its Adobe Stock license doesn't cover passing on the file.
- **The app's source code and database migrations are identical** to our final release, apart from that picture. In the documents, `635913b` means that release. Some documents and commit messages mention files that this copy leaves out.
- **Work before the event:** an HTML mockup, three planning documents and a database project came first. The next sections separate them from the work done during the event.
- **License:** none is given yet. You may read the code, but reuse needs the team's permission.

### Work before the event

Submissions opened on December 20, 2026 at 12:00 PM ET. The team had already prepared the idea, the design and an early HTML mockup. We read the source of the HTML mockup. The three planning documents are described by the project lead. None of these files is in this repository.

| Made before the event | What it was |
| --- | --- |
| Standalone HTML workflow mockup | A clickable demonstration of lost and found forms, basic rules-based matching, ownership verification, staff approval and handover. It kept temporary data in memory and used a fixed demonstration token. It had no real AI, no shared storage, no staff sign-in and no secure handover on a server |
| Build-Ready Packet, December 16 | Product requirements, screen specifications, a conceptual database schema, permission boundaries, matching strategy, architecture and acceptance criteria |
| Day 1 Build Handoff, December 16 | Instructions for the first day. By the project lead's account, it told the team not to write or set up application code before the event started |
| Product and Execution Blueprint, December 19 | Further technical planning, research, security design and implementation strategy. The code credits its starting weights for matching to a "ForgeHacks Blueprint" |
| Supabase test project, December 20 at 9:48 AM ET | The database project, created before submissions opened. Its first recorded migration is dated 1:37 PM ET |

### What carried over from the mockup

We compared the mockup's source (6,453 bytes, dated December 16 by the project lead) with the first application commit, the final release and the file versions in the history between them.

- **Code:** we found no copied functions, markup or screen text. The only matching code is common patterns, such as sorting by score or a three-column grid.
- **Colors: three were reused exactly.** `#6236e8` (purple), `#19182e` (dark ink) and `#f6f5fc` (pale background) are in `src/app/globals.css` from the first application commit to the final release. They style the home page. The student and staff screens use their own palette, with a similar purple.
- **Name:** "CampusFound AI" is the same. The mockup's tagline was different.
- **Workflow: the same basic design.** Both go from a report to a suggested match, a private detail, staff approval and handover, and both keep a log of events. The mockup and the app's API document both say that a match score is not the probability of ownership. In the first application commit, only lost reports, found items and the event log worked. It had database tables and documents for the later steps, which were built in later commits.
- **Matching rules: the same idea, written again.** The mockup gave 50 points for the same name, 30 for the category and 20 for the place, and needed 70. The app's rules use word overlap, color, place and time, with other weights and another minimum. The AI matching has no counterpart in the mockup.
- **Not carried over:** the fixed pickup code, the sample "blue sticker" detail and the automatic check of that detail. In the app, staff compare the proof, and each pickup pass is random and works once.

### Work during the event

The working application was built during the event, on top of that design:

- live AI matching with Cohere
- a persistent PostgreSQL database with row-level security
- sign-in, and separate rights for students, staff and campuses
- private claims, and approval by two staff members for valuable items
- single-use pickup passes and a history of every step
- deployment to a protected test site, and the tests

**What the records show:** GitHub created the original repository at 12:39 PM ET on December 20, with a two-line README. The first application code was committed at 1:34 PM ET. It held the project setup, sign-in, the first API routes, a database migration, tests and design documents.

**No evidence of earlier application code:** the available records contain no evidence that the application itself was implemented before the event. We checked the full commit history, GitHub's own times, the database's migration list, the project folder and Codex sessions on the lead's computer, and the lead's ChatGPT history.

**What this doesn't prove:** the exact time when the first application code was drafted. The records show when it was committed.
