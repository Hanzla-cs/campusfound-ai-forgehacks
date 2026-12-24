# Live AI validation

Status on December 22, 2026: **live text matching passed its held-out benchmark. Photo accuracy has not been measured.** The photo path works end to end against the real Cohere API with drawings, but no independent photographs have been tested. AI matching is off unless `CF_AI_MATCHING=on`.

## What the audit fixed

| Problem | Behavior now |
| --- | --- |
| A photo that failed to load or process let the item pass on its description alone. The same gap existed when OpenAI, which cannot read photos, or the rules fallback took over. | If both sides have a photo, the item is withheld until the photos have been compared. If nothing else matches, the result is `unavailable`, not `no_match`. |
| Cohere and OpenAI shared one call budget, so using up Cohere's also blocked the fallback. | Each provider has its own budget. |
| The budget counted a batch of many requests as one call. | It counts HTTP requests. |
| A stalled response was reported as invalid JSON. | It is reported as a timeout. |
| OpenAI vectors with missing or repeated positions were accepted, which could score the wrong item. | They are refused. |
| One photo comparison labeled every suggestion `multimodal`, and an empty search was labeled as AI. | Each suggestion carries its own method. A list is `multimodal` only if every item in it was compared by photo. Searches that never reach a provider are `rules_only`. |
| The engine relied on the database to stop "wallet" style reports. | The engine also requires two specific words before calling a provider. |
| The benchmark counted an outage on a negative case as a correct rejection. | Outages are counted separately and never as a pass. |

## Setting up the key

Cohere is the only key needed for text and photo matching. OpenAI is an optional text-only fallback.

1. Sign in at <https://dashboard.cohere.com/api-keys> and create a key. A free trial key allows 1,000 calls a month, 100 calls a minute and 5 photos a minute, which covers this evaluation. A production key allows 400 photos a minute.
2. Open `D:\CampusFound\.env.local`, paste the key directly after `COHERE_API_KEY=`, and save. Git ignores this file.
3. Never put the key in chat, a screenshot, a commit, or a name starting with `NEXT_PUBLIC_`.

Hosted AI matching also needs `SUPABASE_SERVICE_ROLE_KEY`, which bypasses row-level security. Do not add either key to Vercel until the evaluation has passed and the owner approves.

To turn AI matching on, set `CF_AI_MATCHING=on` as well. Without that exact value the app uses rules, whatever keys exist.

Use the trial key with synthetic items only. Cohere's [data commitments](https://cohere.com/enterprise-data-commitments) cover paying customers, and its [privacy policy](https://cohere.com/privacy) says the platform is not intended for personal information from trial users. Read both again before any real student uses photo matching.

## Preparing the photos

Someone who did not write the matcher takes them. Use about 10 ordinary objects that belong to the team, with no names, ID cards or faces.

- Take two photos of each object: one as staff would at the desk, and one as the owner might have, from another angle and in another place.
- Include some lookalikes, such as two black wallets, but do not list lookalikes next to each other.
- Have one person write the staff description and another write the owner's, without seeing the first.

Keep the folder outside Git and add a `photos.json` beside the photos:

```json
{
  "preparedBy": "Member 4",
  "items": [
    { "id": "c0000000-0000-4000-8000-000000000001", "category": "bags", "color": "black",
      "foundDescription": "what staff wrote", "lostDescription": "what the owner wrote",
      "foundPhoto": "backpack-desk.jpg", "lostPhoto": "backpack-owner.jpg" }
  ]
}
```

Each object gives two cases: its own photo must find it, and the same words with the next object's photo must find nothing.

## Running it

Run from the repository root.

```powershell
node --env-file=D:/CampusFound/.env.local --import tsx src/features/matching/eval/run.ts --split=dev
node --env-file=D:/CampusFound/.env.local --import tsx src/features/matching/eval/run.ts --split=held_out
node --env-file=D:/CampusFound/.env.local --import tsx src/features/matching/eval/photos.ts --manifest=<folder>/photos.json
```

Any threshold change uses the `dev` split only. Record the first `held_out` result, whatever it is, and do not change thresholds in response to it.

### The four open acceptance scenarios
M02, M03 and M05 fail with the simple rules because the words differ, and M18 needs a real photo comparison. `acceptance/live-ai.mjs` runs them against the real API with the app's own matching code and the frozen thresholds:

```powershell
npm ci
node --import tsx acceptance/live-ai.mjs --dry-run
node --import tsx acceptance/live-ai.mjs --key-file=D:/CampusFound/.env.local
```

It needs no database and no Docker. It reads only the `COHERE_API_KEY` lines of the file, reaches only `api.cohere.com`, sends 11 requests (14 short texts, 3 drawings) and takes about 70 seconds, most of it waiting for the trial key's photo limit. Two controls run along: an item that was never handed in must find nothing, and a drawing of the right wallet must match. It prints and saves every score. An outage counts as `BLOCKED`, never as a pass.

Run once on 24 December 2026, on the project lead's PC, from a clean checkout of `ebc2bed`. All 11 requests were answered. This is the first and only run, and no threshold was changed before or after it. The full record is `acceptance/results/live-ai-2026-12-24T01-58-52-605Z-ebc2bed.json`.

| Scenario | Outcome | Item | Words (0.38) | Photo (0.45) | Combined (0.48) |
| --- | --- | --- | --- | --- | --- |
| M02 | PASS, suggested first | TI-84 calculator | 0.5457 | none | 0.6593 |
| M03 | PASS, suggested first | Herschel backpack | 0.6490 | none | 0.6549 |
| M05 | PASS, suggested first | Toyota key | 0.5396 | none | 0.6547 |
| M18 | PASS, not suggested | Eagle wallet, drawing of a bottle | 0.8970 | **0.3814** | 0.6726 |
| Control for M18 | PASS, suggested | Eagle wallet, drawing of the same wallet | 0.8970 | 0.9357 | 0.9334 |
| Control M09 | PASS, nothing suggested | TI-84, highest combined score | **0.2299** | none | 0.4707 |

Bold scores are below a limit that every suggestion must pass.

- This is six searches on invented items, not an accuracy figure. Don't combine it with the benchmark below.
- M05 and M18 compared one item each, so they show that it passes or fails the limits, not that it wins against similar ones.
- In M18 only the photo limit stopped the wallet, by 0.07. The drawings are simple. Real photographs are still unmeasured.
- In M09 the combined score came within 0.01 of its limit, because time and missing details count too. The words limit refused it clearly.
- The run used the app's matching code without its web server, database or browser.

## Results

| Engine | Method | Cases | Top-1 | Top-3 | False suggestions | Average latency | Unavailable |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Rules baseline, held-out | `rules_only` | 80 | 50/52 (96.2%) | 50/52 (96.2%) | 0/28 | Under 1 ms | 0 |
| Cohere `embed-v4.0`, held-out text, run 1 | `semantic` | 80 | 52/52 (100%) | 52/52 (100%) | 0/24 answered | 171 ms | 4 |
| Cohere `embed-v4.0`, held-out text, run 2 | `semantic` | 80 | 52/52 (100%) | 52/52 (100%) | 0/28 | 155 ms | 0 |
| Cohere `embed-v4.0`, independent photos | Not run | | | | | | |

- Run 1 went over the trial key's 100 calls a minute, so its last four cases (ho-71 to ho-74, all with no right answer to find) got HTTP 429 and were `unavailable`. Run 2 is the same code and thresholds with a pause between cases. No threshold was changed before or after either run.
- Paraphrases: Cohere 8/8, rules 6/8.
- Of the 80 cases, 68 reached Cohere, 16 of them with no right answer. The other 12 were refused before any call: vague reports, or nothing in the time window. For those 68, the median was 170 ms and the slowest 316 ms.
- The benchmark is 80 synthetic English descriptions written by this team. It does not predict accuracy on a real campus.
- Development split, 20 cases: Cohere 13/13, rules 12/13, no false suggestions from either.

The app's own photo route was also run against the real Cohere API, with drawings and a stand-in for Supabase (`node --env-file=.env.local tests/photo-match-smoke.mjs --live`). A drawn wallet matched the same wallet drawn at another angle (`multimodal`), and the same words with a drawn bottle gave `no_match`. The first search took 1.3 s and the next 0.3 s. This shows the path works. It is not an accuracy result.

Checked against the real Cohere and OpenAI endpoints with a deliberately invalid key: both refused it (`AUTH`), and the engine returned `unavailable`, or `rules_only` where the fallback was enabled. This proves failure handling only.

## How photo matching works in the app

1. On the match screen the student may add one photo. The browser shrinks it and removes hidden data such as location.
2. The server checks the session, campus, report owner, size (4 MB) and file type. The photo is held in memory for that search. **It is never written to storage, the database or the logs**, so there is no stored student photo to protect or delete.
3. The server looks up desk photos only for the items `cf_ai_match_context` returned, in that campus. It uses the first readable photo of each item, and at most four items per search, closest descriptions first.
4. Those photos go to Cohere. Students never receive a desk photo, its path or a link. Desk photos stay in the private bucket, readable by staff of the same campus.
5. A photo sent with a report that names nothing specific gives `REPORT_TOO_VAGUE` (HTTP 422). If nothing at the desk could be the item, the answer is an ordinary no match. If any other step fails, the answer is `PHOTO_NOT_COMPARED` (HTTP 503). Nothing is saved and the rules matcher does not run, because it cannot see photos.

`npm run test:http-photos` checks all of this over HTTP after a build.

## Known limits

- The student can still search again without a photo. That result says "AI compared descriptions", and staff decide as always.
- If the found item has no photo, there is nothing to compare, and a wrong student photo goes unnoticed. The suggestion is labeled `semantic` and the screen says so.
- A trial key allows about one new photo search a minute. More than that gives `PHOTO_NOT_COMPARED`. Repeating a search with the same photos reuses the cached result.
- Only an item's first readable photo is compared. If it is blurry, the item may be withheld.
- The hosted Supabase path has not been run. It needs `SUPABASE_SERVICE_ROLE_KEY`.
- Each student gets 3 AI searches a minute and 10 an hour. After that a photo search gives HTTP 429, and a search without a photo uses rules. Many students together can still use up the shared budget, and on a trial key even two photo searches in a minute can.
- Both limits are held in memory per server instance and restart with it, so they are not a spending cap. Set a limit with the provider too.
