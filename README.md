<p align="center"><img src="docs/images/banner.png" alt="CampusFound AI logo. Find. Verify. Recover. AI recommends. Evidence verifies. Staff decide." width="820"></p>

# CampusFound AI

**Find. Verify. Recover.** A lost-and-found that proves whose item it is before anyone hands it over.

ForgeHacks December 2026, Open Innovation track. An independent project by a team of four. It is a working prototype on invented data, and no school uses or endorses it.

| Watch | Try | Read |
| --- | --- | --- |
| **[Watch the demo video](https://youtu.be/GvnaMXi9mVQ)** (2:58). Its matching is simulated. The [live AI results](#independent-ai-validation) come from separate tests | **[Open the interactive demo](https://campusfound-demo.vercel.app)**. No account needed. It uses synthetic records, and fixed matching and workflow rules that run in your browser. The full hosted prototype uses Cohere and enforces its rules in the database. You can also [run it locally](#run-it-locally) without keys | [Engineering validation report (PDF)](docs/CampusFound-AI-Final-Engineering-Validation-Report.pdf) |

## The problem

A lost-and-found has two jobs: finding the item, and proving whose it is. A public noticeboard helps with the first and hurts the second. Once everyone can read "black backpack, library", anyone can claim it.

## Our answer

<img src="docs/images/problem-and-solution.png" alt="The problem: reports, desk shelves and messages sit in different places, and anyone who reads 'yellow backpack, library' can say 'That's mine.' The solution in four steps: a student reports the loss, AI recommends possible matches, private evidence is compared with a hidden desk record, and staff decide. A shelf of found items shows two people claiming the same yellow backpack. Object photos are illustrative. App screens are real, in demo mode." width="100%">

**AI recommends. Evidence verifies. Staff decide.**

| On a public noticeboard | In CampusFound |
| --- | --- |
| Students scroll through every item | AI suggests up to three items, or says there is no match |
| Details are public, so anyone can repeat them | Staff record a hidden detail that students never see |
| The first person to ask may get it | Rival claims are flagged, and two staff members must agree |
| Nobody can show who collected it | A pickup pass works once, and each step is recorded |

**What it does**

- **For students:** report a loss, add an optional photo, see possible matches with their reasons, send private proof, and show a pickup pass.
- **For finders:** hand an item in at the desk. They need no account, and the app stores no personal details about them.
- **For the desk:** quick drop-off now with details later, checks on new items, claim review, approval by two people when the rules require it, handover, and a history of every case.

## See it work

<img src="docs/images/recovery-journey.png" alt="One yellow backpack in six steps: report the loss, staff intake, matching, private proof, approval by two staff members, and pickup with a one-time pass. Each step shows a real app screen in demo mode. The pickup code is hidden. Scanning with a real Android phone is not tested yet." width="100%">

Two students claim the same backpack. The app screens are real and in demo mode: the data is invented, and simple rules stand in for live AI.

<details>
<summary>Each screen on its own, with the rival claim and a used pass that is refused</summary>
<br>

These screenshots follow a black backpack in the same demo mode.

| 1. Possible matches | 2. Private proof | 3. Pickup pass |
| --- | --- | --- |
| <img src="docs/images/student-match.png" alt="Phone screen: two items could be yours, each with the reasons it was suggested" width="250"> | <img src="docs/images/student-proof.png" alt="Phone screen: the student describes a blue ink stain that only the owner would know. Only desk staff can read this" width="250"> | <img src="docs/images/student-pass.png" alt="Phone screen: a pickup pass that works once and has ten minutes left. The code is hidden in this picture" width="250"> |

**The desk compares each claim with its own hidden record.** One student knows about the ink stain. The other doesn't.

| The owner's claim | The rival claim |
| --- | --- |
| <img src="docs/images/desk-owner-claim.png" alt="Desk screen: the student's proof names the blue ink stain that the desk recorded" width="400"> | <img src="docs/images/desk-rival-claim.png" alt="Desk screen: the rival's proof says only that the bag is black and has school books in it" width="400"> |

| One person can't decide a contested item alone | A used pass is refused |
| --- | --- |
| <img src="docs/images/desk-second-check.png" alt="Desk screen: the first check is saved and the claim waits for a second staff member" width="400"> | <img src="docs/images/desk-used-pass.png" alt="Desk screen: this pass was already used, don't hand anything over. The code is hidden in this picture" width="400"> |

**The case history after the handover**

<img src="docs/images/desk-history.png" alt="Desk screen: every step from intake to return, with who did it and when" width="560">

</details>

## Architecture

<img src="docs/images/technical-architecture.png" alt="Technical architecture. The student app and campus desk use Next.js API routes on Vercel. The AI matching layer uses Cohere embed-v4.0 and only suggests items. There is no path from a match score to an approval. PostgreSQL functions enforce independent approvals, one decision at a time, private evidence, campus isolation, one-time pickup passes and recorded history. Separate row-level security policies limit which rows a signed-in person can read." width="100%">

<details>
<summary>The same structure as a text diagram</summary>

```mermaid
flowchart LR
  S["Student app<br/>phone first"] --> API
  D["Campus desk<br/>desktop first"] --> API
  API["Next.js API routes<br/>session, origin and input checks"]
  API -->|"item details and photos,<br/>never proof"| M["Matching engine<br/>up to 3 suggestions"]
  M --> C["Cohere embed-v4.0"]
  API -->|"signed-in user"| DB[("PostgreSQL<br/>claims, approvals, passes,<br/>history, rules matching")]
  M -->|"suggestions only"| DB
  API --> F[("Private photo storage")]
```

</details>

Staff decide who owns an item, and the database enforces the rules, whatever the screens or the AI say. The matching engine can only store suggestions. More in [architecture](docs/ARCHITECTURE.md).

**Built with:** Next.js 16, React 19, TypeScript, Tailwind CSS, Supabase (PostgreSQL, sign-in, private storage), Cohere `embed-v4.0` and Vercel. Zod checks input, sharp rewrites photos and qrcode.react draws the pickup code. Tests use the Node.js test runner, PGlite, PostgreSQL 17 and Playwright, and run on GitHub Actions.

## How the AI works

- **Matching:** Cohere's pre-trained `embed-v4.0` compares descriptions and photos. The score combines photo, words, place, time and color with weights of 40, 30, 15, 10 and 5 percent. We did not train a model.
- **Limits:** a suggestion must pass fixed minimum scores. Listed brands that contradict each other rule an item out, however high its score.
- **Rules fallback:** if a text search can't reach the AI, a rules matcher in the database takes over and the screen says so. If a student's photo should be compared with a desk photo and that fails, nothing is suggested, because rules can't see photos.
- **What the AI never gets:** hidden details, claim proof or identities. It can't approve a claim or release an item.

## Security and ownership safeguards

- **Two staff members** must agree when an item is valuable, when several students claim it, or when two claims carry the same proof. PostgreSQL enforces this.
- **Rival approvals:** the item can be reserved only once. An approval that is taken back returns the other claims to the queue.
- **Pickup passes** are random, last ten minutes and work once. Staff also check identity in person.
- **Two different database safeguards:** PostgreSQL functions make every change to claims, approvals and passes, and check the rules. Row-level security policies separately limit which rows a signed-in user can read.
- **Access** is checked by role and campus in the API, in those functions and in those policies.
- **Photos:** desk photos are private, and a student's search photo is never stored.

More in the [security model](docs/SECURITY_MODEL.md).

## What we tested

<img src="docs/images/engineering-validation.png" alt="Independently Tested, Conditional Acceptance. Automated: 172 of 172 unit cases and 38 of 38 PostgreSQL cases. Local: 111 of 116 acceptance scenarios, with 3 failed and 2 blocked. Hosted: 91 of 91 unauthorized requests refused. Mocked: 11 of 11 photo search scenarios. Independent: five clear passes, two qualified passes and one partial failure. Open issues include contradictory photos, lookalikes, old photo reasons after 'Bring back', and untested Android scanning." width="100%">

Each result says how it was obtained. The suites overlap, so don't add them up. The test tool prints 173 and 39 for the first two rows, because it also counts one enclosing group in each.

| How it was tested | Check | Result |
| --- | --- | --- |
| **Automated**, run by GitHub, no AI | Unit tests | 172 of 172 cases passed |
| | PostgreSQL and race tests | 38 of 38 cases passed |
| | Browser tests of sign-in | 18 of 18 passed |
| **Local copy**, scripted, no live AI | End-to-end tests, and browser tests of recovery | 17 of 17 and 8 of 8 passed |
| | Acceptance scenarios | 111 of 116 passed, 3 failed, 2 blocked |
| **Mocked AI**, a stand-in for Cohere | Photo search privacy and failures | 11 of 11 passed. Proves access rules, not accuracy |
| **Live AI**, real Cohere | Photographs of 10 real objects, earlier version | 9 of 10 found, 0 of 10 wrong photos accepted |
| | Drawing of a different bag, hosted test site | **Wrongly accepted** |
| **Hosted test site** | Unauthorized requests | 91 of 91 refused |
| | Separate isolation checks | 18 of 18 returned no unauthorized data |
| **Independent testers** | Two rival claims, earlier version | **Defect found**, then fixed |
| | Eight AI scenarios on the hosted site | 5 clear passes, 2 qualified passes, **1 partial failure**. See [below](#independent-ai-validation) |

An AI coding assistant wrote and ran everything except the independent tests. A team member took the photographs of the 10 objects. Team members also [reported their own tests](docs/RELEASE_EVIDENCE.md#tests-reported-by-team-members), including on an iPhone 14 Pro. They aren't in this table, because we haven't verified them independently. Other results that testers reported to us are listed separately in the [release evidence](docs/RELEASE_EVIDENCE.md#testing-by-an-outside-mentor), with what we could confirm.

- **The three failures** are reworded reports that the rules miss. **The two blocked scenarios** need live AI and a real Android phone. The four that need AI passed once with live Cohere, on an earlier version. The phone scan is still open.
- **The defect:** one staff member could approve the wrong one of two rival claims. The final release requires two people for every contested item, and the hosted test site refused each attempt to approve alone.
- **Approvals at the same moment** are proven by local race tests that make two requests compete for the same database lock. On the hosted site, the second request arrived just after the first had finished and was refused.

Versions, dates and every open point are in the [release evidence](docs/RELEASE_EVIDENCE.md) and [live AI validation](docs/LIVE_AI_VALIDATION.md).

## Independent AI validation

On December 26, 2026 our mentor ran eight scenarios on the hosted prototype with invented records and live AI.

<img src="docs/ai-validation.png" alt="Independent AI testing results for the CampusFound AI ForgeHacks 2026 prototype, tested December 26, 2026 on hosted release ce446ad with synthetic records. Of 8 scenarios, 5 were clear passes (AI-03, 04, 05, 06, 08), 2 were qualified passes (AI-02, a provisional pass our team later verified internally, and AI-07, a pass with limitation) and 1 was a partial failure (AI-01). These are shares of 8 scenarios, not AI accuracy. AI-05 and AI-06 passed the sequences tested, but a stale photo evidence defect remains unresolved. In AI-08 staff rejected the incorrect claim, no pickup pass was issued and the student's report stayed open. Conclusion: independently tested, conditional acceptance. Object photos are illustrative examples." width="100%">

**[Read the engineering validation report (PDF)](docs/CampusFound-AI-Final-Engineering-Validation-Report.pdf).** The object pictures are illustrative examples, not the original test photographs ([credits](docs/IMAGE_CREDITS.md)).

| Result | Scenarios |
| --- | --- |
| **5 clear passes** (62.5%) | AI-03 wrong photo refused. AI-04 correct photo matched. AI-05 old photo evidence gone after a new search. AI-06 photo removed. AI-08 wrong ownership claim rejected. AI-05 and AI-06 cover the tested steps only |
| **2 qualified passes** (25%) | AI-02 returned item left out: a provisional pass by the mentor, later verified by us. AI-07 a lookalike backpack was suggested, a false positive, but ownership was not confirmed |
| **1 partial failure** (12.5%) | AI-01 a photo that contradicted the words was not flagged. The desk had no photo to compare it with. The fix waits until after the competition |

- **These percentages count eight scenarios. They are not an accuracy rate,** and they are separate from the automated tests above.
- **No fabricated visual evidence was observed in these tests.**
- **AI-08:** staff rejected the claim because the private proof was wrong, although the match score was 0.94. No pickup pass was issued, and the student's report stayed open.
- **Still unresolved:** AI-05 and AI-06 passed their tested sequences, but they did not cover the old photo evidence defect described under known limitations.

What we checked ourselves is listed separately in [live AI validation](docs/LIVE_AI_VALIDATION.md#independent-mentor-tests-after-the-release).

## Known limitations

- **Lookalikes can fool the AI.** On the hosted site, a drawing of a square burgundy bag was accepted for a round yellow one because the words matched. In a mentor test, a different but similar backpack was suggested too. Staff still have to compare the proof.
- **Two people can be wrong together.** The database asks for a second person, but it doesn't judge the proof.
- **A photo that contradicts the words isn't flagged.** An independent test sent a red shoe photo with the words "Blue Adidas sports bag". The app suggested two navy backpacks on words alone, because the desk had no photos of them.
- **Old photo evidence can come back.** If a student rules out a photo match and brings it back without a new search, its earlier photo reason returns, also after a refresh or a new sign-in. The mentor's tests didn't cover these steps, and it isn't fixed.
- **Small samples.** Ten real objects and invented descriptions don't predict results on a real campus.
- **Not ready for real student data.** Our AI account is a trial, some hardening is open, nobody outside the team has run a penetration test, there has been no load test, and pickup hasn't been tested on a real Android phone.

[All known limitations](docs/KNOWN_LIMITATIONS.md)

## What could come next

**None of this is built.** No school has agreed to a pilot, and these are plans, not promises.

1. **Fix the open defects:** flag a photo that contradicts the words, stop old photo reasons from returning, and show the shelf on the item's page. The team has drafted a partial fix for the second and a fix for the third. Neither is in this release, and nothing has been written yet for the first.
2. **Get ready for real data:** test pickup on real Android phones, add the remaining security hardening, commission an outside security review, and use an AI account with suitable data terms.
3. **Try it with one campus:** measure matching on real reports, agree how long data is kept, and check accessibility with students and staff.
4. **Connect to campus systems:** sign-in with a school's own accounts, and links to the lost-and-found tools a campus already uses.

## Run it locally

You need Node.js 24. This starts demo mode, with invented data, simple rules and no live AI:

```sh
npm ci
echo "NEXT_PUBLIC_CF_DEMO=1" > .env.local
npm run dev
```

In Windows PowerShell, create `.env.local` in a text editor instead. Then open the student side at http://localhost:3000/student and the campus desk at http://localhost:3000/staff. Sign-in doesn't work in this mode, because there is no database.

<details>
<summary>Run the full app with your own Supabase project and live AI</summary>

1. Run the ten files in `supabase/migrations` in filename order on an empty project. Leave out the file in `supabase/pending`. The tenth still says "PROPOSED, NOT APPROVED" in its first line, because we keep it exactly as it was applied to our test database.
2. Create test accounts and data by following [Supabase setup](docs/SUPABASE_SETUP.md).
3. Copy `.env.example` to `.env.local` and fill in `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Remove `NEXT_PUBLIC_CF_DEMO` if you set it.
4. For live AI matching, also set `COHERE_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and `CF_AI_MATCHING=on`. Without them the app uses rules matching.
5. Run `npm run dev`.

Never commit keys or real student data.
</details>

Checks: `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`. GitHub Actions also runs the PostgreSQL recovery and race tests.

## What we built during the hackathon

Before submissions opened on December 20, the team had the idea, planning documents, a small HTML mockup and a new database project. We found no evidence of earlier application code.

During the event we built the application: the student app and campus desk, the PostgreSQL recovery engine, sign-in and campus separation, private claims with two-person approval, single-use passes, live AI matching for words and photos, the tests, and a deployment to a protected test site.

[Full account of earlier work](docs/DISCLOSURES.md#work-before-the-event), including what carried over from the mockup.

## Team

| Member | Role | Contributions |
| --- | --- | --- |
| **Hanzla Ali** ([Hanzla-cs](https://github.com/Hanzla-cs)) | Project Lead & Backend Engineering | System architecture, backend development, database safeguards, multimodal integration, release management, engineering validation and submission coordination |
| **Saran Vishakan RG** ([Rg9906](https://github.com/Rg9906)) | AI Matching, Evaluation & Security Testing | AI matching engine, evaluation, security auditing and testing |
| **Mikhail Vetrov** ([ImmortalBobik](https://github.com/ImmortalBobik)) | Frontend Engineering & API Integration | Student application, staff website, staff dashboard, API integration, date validation fix, clickable inventory, shelf fix (PR 19, see below) and second-staff approval testing |
| **Yasmin Turki Alharbi** ([yillx](https://github.com/yillx)) | Quality Assurance, Mobile Testing & Dataset Preparation | Mobile testing on an iPhone 14 Pro with Safari: navigation, reporting, matching, image uploads and workflows with several accounts. Photographed the 20 benchmark images, organized the dataset and prepared its ZIP file. Defect identification, quality assurance, test documentation, structured Excel test reports and consolidated results |

- **The project lead confirmed these contributions.** Much of this work, such as testing, photography and coordination, leaves no commits, so commit counts don't measure it.
- **Mikhail's commits** appear under two names, ImmortalBobik and BeagelDars. Both are the same person.
- **The shelf fix (PR 19)** is written but not merged. It needs a database change, so it isn't in the final release, and the [shelf limitation](docs/KNOWN_LIMITATIONS.md) still applies.
- **Tests by team members** are reported by them, not independently verified. They are [listed separately](docs/RELEASE_EVIDENCE.md#tests-reported-by-team-members) from the results above.

**AI assistance:** Claude (80) and Codex (1) wrote 81 of the release's 111 commits at the team's direction. Of the 30 commits by team members, 14 also name Claude as co-author. Claude wrote most of the tests and documents. Mikhail used Claude Code, and Saran used Antigravity. ChatGPT helped with planning, design and review. The demo video's voice and backpack pictures are AI-generated too. See the [disclosures](docs/DISCLOSURES.md).

## License

All rights reserved. This is not an open-source project. ForgeHacks organizers and judges may read and run the code to judge this entry. Any other use needs the team's written permission.

**Third-party work** keeps its own terms:

- **Photos** in the infographics are from Amazon Berkeley Objects, © Amazon.com, under CC BY 4.0. Each one is listed in the [image credits](docs/IMAGE_CREDITS.md).
- **Fonts** are Inter and Archivo, under the SIL Open Font License.
- **Open-source packages** are listed in `package.json`, and each keeps its own license.
- **Services:** Cohere, Supabase and Vercel run under their own terms. All product names belong to their owners, and none of these companies endorses this project.
