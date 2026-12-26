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
5. Staff compare the proof with the hidden detail. Two different staff members must agree when the item is valuable (electronics, wallets, keys and "something else"), **when two students claim the same item**, or when two claims carry the same proof. For bags and clothing, whoever recorded the item can't approve the claim alone. The database enforces this, not only the screens.
6. The approved student gets a pickup pass that lasts ten minutes and works once.
7. Staff check identity in person and confirm. The case history records each step.

If staff take an approval back, the claims it had closed return to the queue. Nobody is approved in their place.

## How AI is used

- The server sends item descriptions and photos to Cohere's pre-trained `embed-v4.0` model and compares the results. We did not train a model.
- It combines photo, words, place, time and color with starting weights of 40, 30, 15, 10 and 5 percent. When a signal is missing, the others are rescaled.
- Fixed minimum scores must be passed before anything is suggested.
- Word rules then look for contradictions. If both descriptions name a brand on the list for that type of item, and the brands differ, the item isn't suggested, however high the score. A clearly different color holds an item back unless the rest matches closely.
- If a text search can't reach the AI, a rules matcher in the database takes over, and the screen says so.
- A search with a photo also needs a minimum photo score. That limit is not reliable for lookalike items: see [what we measured](#what-we-measured-about-the-ai).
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

1. Run the ten files in `supabase/migrations` in filename order. Leave out the file in `supabase/pending`. The tenth still says "PROPOSED, NOT APPROVED" in its first line, because we keep it exactly as it was applied to our test database on December 26.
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

The final release is `c8c7ab1`. Our protected test site runs `ce446ad`, which has the same application code: the later commit only gives the tenth migration its final file name, with matching documents and tests.

| Test | Where | Result |
| --- | --- | --- |
| Unit tests | `c8c7ab1` | 173 of 173 passed |
| Database and race tests | `c8c7ab1`, local PostgreSQL | 39 of 39 passed |
| End-to-end and browser tests | `ce446ad`, local copy | 17 of 17 and 26 of 26 passed |
| 116 acceptance scenarios | `ce446ad`, local copy, rules matching without AI | 111 passed, 3 failed, 2 blocked |
| Hosted acceptance | `ce446ad`, protected test site, live Cohere | Ownership, pickup and access checks passed. One AI weakness found |
| The 3 failed scenarios and 1 blocked one, with live Cohere | Script on an earlier version, `ebc2bed` | 4 of 4 passed, one try each |
| Held-out descriptions, live Cohere | Script on an earlier version, `93146f5` | 52 of 52 found, 0 of 28 wrong suggestions |
| 20 real photographs of 10 objects, live Cohere | Earlier version, `7756ee0` | 9 of 10 found, 0 of 10 wrong photos accepted |

- **An AI coding assistant wrote and ran most of these tests.** They are not independent.
- **The 3 failures** are reworded reports that rules matching misses. One blocked scenario needs live AI. The other needs a real Android phone and is still open.

The details are in [release evidence](docs/RELEASE_EVIDENCE.md).

### The defect we found last

An outside mentor tested the release before this one and set up two rival claims for one bag. One described the right hidden detail and the other a wrong one. **One staff member could approve the wrong claim alone, and the rightful student was rejected automatically.** Until then the database asked for a second person only for valuable items, copied proof, or when the approver had recorded the item.

The final release requires two staff members for every contested item. On the test site we then checked that:

- one person can't approve either claim alone, and rejecting the rival first doesn't help
- when two staff members sent rival approvals in the same hundredth of a second, one was accepted, one refused, and the item was reserved once
- after an approval is taken back, the other claim returns to the queue and old checks don't count
- one pickup pass sent four times together gave one handover and three refusals

These two tests ran once each on the test site. **The two approvals did not overlap there:** the second reached the database about 0.08 seconds after the first had finished. Three of the four handover requests did overlap. For approvals that truly overlap, the proof is the local PostgreSQL race tests, which hold both requests and release them together.

### What we measured about the AI

- **Real photographs:** the right item was found for 9 of 10 objects, with or without the photos. The photos' value was refusing wrong ones. Ten objects is a small sample.
- **A near miss in that set:** one wrong photo scored 0.4507 against the limit of 0.45. Only its description kept it out.
- **A wrong photo that was accepted:** on the test site, a drawing of a square burgundy bag was sent with words for a round yellow one. The app still suggested the yellow bag and gave "Visual similarity" as a reason. The words alone scored 0.96, and with the wrong photo the total fell to 0.76.
- **What we did about it:** nothing yet. One pair isn't enough evidence to change a limit. A wrong suggestion can't release an item, because staff still compare private proof.
- **The mentor's report** that a boot showed "Strong visual similarity" to a backpack is explained in part. Bringing back a dismissed suggestion shows its earlier reason without a new search, which we reproduced. We can't prove which picture was used in the first search.

More in [live AI validation](docs/LIVE_AI_VALIDATION.md).

## Known limitations

- **Phones:** pickup scanning with a real Android phone hasn't been tested, and nobody has been timed using Quick Drop-off.
- **Two people can be wrong together.** The database asks for a second person, but it doesn't compare the two proofs.
- **A campus with one staff member** can't release a contested or valuable item.
- **AI can suggest a lookalike,** and a wrong photo can pass the photo limit. Real photographs of lookalike items are unmeasured. A match score doesn't show who the owner is.
- **"Bring back":** a suggestion that a student ruled out and then brings back shows its earlier reason, such as "Strong visual similarity". No new comparison is made, even if a new photo is attached. The old reason also stays after a refresh.
- **Transparent PNG and WebP pictures** get a black background before they are compared. The effect on the score hasn't been measured.
- **Shelf:** a shelf typed when registering a found item isn't shown on the item's page.
- **Privacy:** item descriptions and photos go to Cohere. The training opt-out isn't available on our trial account, so don't use real student data.
- **Still to harden before real use:** a Content Security Policy header and the check for leaked passwords in Supabase.
- The brand and color rules use fixed word lists. A report that names only another object's brand, such as "headphones left next to a Dell monitor", can hide the right item. The lists also depend on the type of item. Dell isn't on the list for bags, so a report of a Dell backpack can still bring up a Samsonite bag.
- AI usage limits are kept in each server's memory, so they aren't a firm spending cap.
- Staff can't correct an item's description or found date after saving it.

## Built with

Next.js 16, React 19, TypeScript, Tailwind CSS, Supabase (PostgreSQL, sign-in and private storage), Cohere and Vercel.

Images and fonts: [image credits](docs/IMAGE_CREDITS.md).

More detail: [release evidence](docs/RELEASE_EVIDENCE.md), [architecture](docs/ARCHITECTURE.md), [security model](docs/SECURITY_MODEL.md), [recovery workflow](docs/RECOVERY_WORKFLOW.md), [database schema](docs/DATABASE_SCHEMA.md), [live AI validation](docs/LIVE_AI_VALIDATION.md).

## Team contributions

Hanzla Ali, a university student, leads a team of four. The other three names: **TO CONFIRM BEFORE SUBMISSION.**

The table counts the 111 commits of the final release. It leaves out the commits that only edit documents and test records for judges.

| GitHub name | Commits | What the commits cover |
| --- | --- | --- |
| Hanzla-Ali | 18 | Project lead. Shared foundation and contracts, photo matching, release integration |
| Rg9906 | 3 | AI matching engine, fallback, evaluation cases and threshold checks |
| ImmortalBobik | 5 | Student phone app, staff website and connection to the live API |
| BeagelDars | 4 | Sign-in redesign, date checks, found item filters |
| Claude | 80 | AI coding assistant, working at the team's direction |
| Codex | 1 | AI coding assistant. First version of the recovery engine |

ChatGPT has no commits, because it was used outside the repository. Its part is described below.

## Disclosures

- **AI-assisted development:** the team used Claude, Codex and ChatGPT.
  - **Claude and Codex** wrote 81 of the 111 commits, at the team's direction. Other commits also name Claude as a co-author where it helped. Claude also wrote and ran the automated tests and most of the documentation.
  - **ChatGPT** helped with product strategy, architecture, workflow design, security requirements, development planning, testing strategy, analysis of the defects our mentor found, checks of the GitHub work and preparation for this competition.
  - **The sign-in page** follows a mockup that ChatGPT generated: its layout and most of its wording. The page was then written as code. The mockup picture and the library scene in it are not in this repository.
- **AI in the product:** Cohere `embed-v4.0`, pre-trained.
- **This repository** is a copy of the team's private repository, made for judging. Commit authors, dates and order are unchanged. We changed the following in every commit, so the commit IDs are different:
  - Removed the files about running our own test site: release, backup and migration notes, tester instructions, account setup scripts, and records of the hosted tests.
  - Replaced personal email addresses, test site addresses, test account names and internal project names with neutral ones.
  - Removed links to private AI sessions from commit messages. The lines that credit Claude as a co-author are unchanged.
  - Replaced the sign-in page's background photo with a plain color picture. Its Adobe Stock license doesn't cover passing on the file.
- **The app's source code and database migrations are identical** to our final release, apart from that picture. The documents keep the original commit IDs, so `c8c7ab1` and the others in the results above don't exist here. Some documents and commit messages mention files that this copy leaves out.
- **Work before the event:** an HTML mockup, three planning documents and a database project came first. The next sections separate them from the work done during the event.
- **License:** all rights reserved. This is not an open-source project, and no license to reuse it is given. ForgeHacks organizers and judges may read and run the code to judge this entry. Any other use needs the team's written permission. The open-source packages it uses keep their own licenses.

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
