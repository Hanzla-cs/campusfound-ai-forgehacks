# Disclosures

How AI was used to build CampusFound AI, what this copy leaves out, and what existed before the event.

- **AI-assisted development:** the team used Claude, Codex and ChatGPT.
  - **Claude and Codex** wrote 81 of the 111 commits, at the team's direction. Other commits also name Claude as a co-author where it helped. Claude also wrote and ran the automated tests and most of the documentation.
  - **ChatGPT** has no commits, because it was used outside the repository. It helped with product strategy, architecture, workflow design, security requirements, development planning, testing strategy, analysis of the defects our mentor found, checks of the GitHub work and preparation for this competition.
  - **The sign-in page** follows a mockup that ChatGPT generated: its layout and most of its wording. The page was then written as code. The mockup picture and the library scene in it are not in this repository.
- **AI in the product:** Cohere `embed-v4.0`, pre-trained.
- **This repository** is a copy of the team's private repository, made for judging. Commit authors, dates and order are unchanged. We changed the following in every commit, so the commit IDs are different:
  - Removed the files about running our own test site: release, backup and migration notes, tester instructions, account setup scripts, and records of the hosted tests.
  - Replaced personal email addresses, test site addresses, test account names and internal project names with neutral ones.
  - Removed links to private AI sessions from commit messages. The lines that credit Claude as a co-author are unchanged.
  - Replaced the sign-in page's background photo with a plain color picture. Its Adobe Stock license doesn't cover passing on the file.
- **The app's source code and database migrations are identical** to our final release, apart from that picture. The documents keep the original commit IDs, so `c8c7ab1` and the others in our results don't exist here. Some documents and commit messages mention files that this copy leaves out.
- **Work before the event:** an HTML mockup, three planning documents and a database project came first. The next sections separate them from the work done during the event.
- **Screenshots** in the README come from the release running in demo mode, with invented data and simple rules instead of live AI. Desk pictures are cropped to the part described.
- **License:** all rights reserved. This is not an open-source project, and no license to reuse it is given. ForgeHacks organizers and judges may read and run the code to judge this entry. Any other use needs the team's written permission. The open-source packages it uses keep their own licenses.

## Work before the event

Submissions opened on December 20, 2026 at 12:00 PM ET. The team had already prepared the idea, the design and an early HTML mockup. We read the source of the HTML mockup. The three planning documents are described by the project lead. None of these files is in this repository.

| Made before the event | What it was |
| --- | --- |
| Standalone HTML workflow mockup | A clickable demonstration of lost and found forms, basic rules-based matching, ownership verification, staff approval and handover. It kept temporary data in memory and used a fixed demonstration token. It had no real AI, no shared storage, no staff sign-in and no secure handover on a server |
| Build-Ready Packet, December 16 | Product requirements, screen specifications, a conceptual database schema, permission boundaries, matching strategy, architecture and acceptance criteria |
| Day 1 Build Handoff, December 16 | Instructions for the first day. By the project lead's account, it told the team not to write or set up application code before the event started |
| Product and Execution Blueprint, December 19 | Further technical planning, research, security design and implementation strategy. The code credits its starting weights for matching to a "ForgeHacks Blueprint" |
| Supabase test project, December 20 at 9:48 AM ET | The database project, created before submissions opened. Its first recorded migration is dated 1:37 PM ET |

## What carried over from the mockup

We compared the mockup's source (6,453 bytes, dated December 16 by the project lead) with the first application commit, the final release and the file versions in the history between them.

- **Code:** we found no copied functions, markup or screen text. The only matching code is common patterns, such as sorting by score or a three-column grid.
- **Colors: three were reused exactly.** `#6236e8` (purple), `#19182e` (dark ink) and `#f6f5fc` (pale background) are in `src/app/globals.css` from the first application commit to the final release. They style the home page. The student and staff screens use their own palette, with a similar purple.
- **Name:** "CampusFound AI" is the same. The mockup's tagline was different.
- **Workflow: the same basic design.** Both go from a report to a suggested match, a private detail, staff approval and handover, and both keep a log of events. The mockup and the app's API document both say that a match score is not the probability of ownership. In the first application commit, only lost reports, found items and the event log worked. It had database tables and documents for the later steps, which were built in later commits.
- **Matching rules: the same idea, written again.** The mockup gave 50 points for the same name, 30 for the category and 20 for the place, and needed 70. The app's rules use word overlap, color, place and time, with other weights and another minimum. The AI matching has no counterpart in the mockup.
- **Not carried over:** the fixed pickup code, the sample "blue sticker" detail and the automatic check of that detail. In the app, staff compare the proof, and each pickup pass is random and works once.

## Work during the event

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
