# Live AI validation

Status on December 26, 2026: **text matching passed its held-out benchmark. Photo matching found 9 of 10 real objects in a small test, and one wrong photo was accepted on the test site.** In one mentor test, a lookalike backpack was suggested. How often that happens has never been measured. AI matching is off unless `CF_AI_MATCHING=on`.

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

Hosted AI matching also needs `SUPABASE_SERVICE_ROLE_KEY`, which bypasses row-level security. Keep both on the server only.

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
- In M18 only the photo limit stopped the wallet, by 0.07. The drawings are simple. It does not show that every wrong photo is refused: see the hosted test below.
- In M09 the combined score came within 0.01 of its limit, because time and missing details count too. The words limit refused it clearly.
- The run used the app's matching code without its web server, database or browser.

## Results

| Engine | Method | Cases | Top-1 | Top-3 | False suggestions | Average latency | Unavailable |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Rules baseline, held-out | `rules_only` | 80 | 50/52 (96.2%) | 50/52 (96.2%) | 0/28 | Under 1 ms | 0 |
| Cohere `embed-v4.0`, held-out text, run 1 | `semantic` | 80 | 52/52 (100%) | 52/52 (100%) | 0/24 answered | 171 ms | 4 |
| Cohere `embed-v4.0`, held-out text, run 2 | `semantic` | 80 | 52/52 (100%) | 52/52 (100%) | 0/28 | 155 ms | 0 |
| Cohere `embed-v4.0`, 10 real objects, engine alone | `multimodal` | 20 | 9/10 (90%) | 9/10 (90%) | 0/10 | See below | 0 |
| Cohere `embed-v4.0`, 10 real objects, website route | `multimodal` | 20 | 9/10 (90%) | 9/10 (90%) | 0/10 | See below | 0 |

- Run 1 went over the trial key's 100 calls a minute, so its last four cases (ho-71 to ho-74, all with no right answer to find) got HTTP 429 and were `unavailable`. Run 2 is the same code and thresholds with a pause between cases. No threshold was changed before or after either run.
- Paraphrases: Cohere 8/8, rules 6/8.
- Of the 80 cases, 68 reached Cohere, 16 of them with no right answer. The other 12 were refused before any call: vague reports, or nothing in the time window. For those 68, the median was 170 ms and the slowest 316 ms.
- The benchmark is 80 synthetic English descriptions written by this team. It does not predict accuracy on a real campus.
- Development split, 20 cases: Cohere 13/13, rules 12/13, no false suggestions from either.

### The team's photographs

Yasmin Turki Alharbi of our team took 20 photographs of 10 objects, two of each, and agreed to Cohere processing them. This set is separate from the mentor's 100 acceptance scenarios.

- The originals are outside Git, unchanged, with checksums. The evaluation copies are resized to 1600 pixels and saved as JPEG at quality 85, the same settings the app uses, with all metadata removed. The originals held no location.
- The first photo of each object is the desk photo and the second is the student's. This was fixed before any run.
- Two separate Claude agents wrote the descriptions. One saw only the desk photos and the other only the student photos, under neutral file names in different orders. They are not human staff or students. Neither text was edited afterwards.
- Known hard pairs: the notebook's second photo shows only open pages, the backpack's second photo is a side view without its key rings, and a large cookbook stands behind the plant. The student writer took the bracelet for two rings.
- Categories were assigned by the person preparing the test, and color comes from the staff text, so both match on every pair. Only four items share a category at most, which makes the photo-only comparison the harder ranking test.

Both runs used commit `7756ee0`, a branch made on December 22, with the same thresholds and weights as the final release. Its extended test script is not part of the release. These are first runs, with nothing repeated or removed.

**Engine alone**

- Correct photo: 9/10 found, top-1 and top-3. The same descriptions without photos also found 9/10, and rules found 8/10. Photos did not find more items here. Their value was refusing wrong photos.
- Contradictory photo: 0/10 suggested. Every description with every wrong photo: 0/90 suggested. Of those 90, 81 were refused after comparing photos. The 9 for the backpack were refused on words alone, so they say nothing about photos.
- Photos only, 10 by 10: the right desk photo ranked first for 10/10. Correct pairs scored 0.506 to 0.894 and wrong pairs up to 0.451, against a limit of 0.45. One wrong pair of 90 was above the limit.
- Time: 867 ms median for each new photo (728 to 1,894 ms), then 153 to 307 ms for the text of a new search. Unavailable: 0.

**Website route, with a local stand-in for the database**

- Correct photo: 9/10 found, top-1 and top-3. Contradictory photo: 0/10 suggested. Nine were refused by comparing photos and one, the backpack, on words. Rules never ran. Unavailable: 0.
- Time for the 18 searches that compared photos: median 963 ms, slowest 1,931 ms. Desk photos already seen were cached, and only one search sent two new photos.
- This is the app's real search route, without the page, the hosted database or hosted storage.

**Weak spots**

- **The backpack was missed in both runs.** The staff text describes the front and the student text the back, and they scored 0.3793 against a minimum of 0.38. The photos were therefore never compared, although they scored 0.659 and ranked first.
- **The student's pencil case photo scored 0.4507 against the desk's backpack photo, just above the 0.45 limit.** Nothing was suggested only because the backpack's words had already failed. With slightly closer words, that wrong photo would have been accepted (combined score about 0.52, minimum 0.48).
- Any change to these limits needs new development photos and a new held-out set. This set may not be used for tuning.

### Why the backpack was missed

Checked on December 22, 2026 with 25 new invented objects (on the same branch, not in this repository), text only, against live Cohere. The photo set above was not rerun or used to choose anything, and no threshold changed.

| Pair | Lowest | Median | Highest | At or above the 0.38 minimum |
| --- | --- | --- | --- | --- |
| Both people describe the same side | 0.676 | 0.833 | 0.947 | 25/25 |
| They describe different sides | 0.332 | 0.473 | 0.663 | 20/25 |
| Different objects in the same category | 0.000 | 0.138 | 0.375 | 0/200 |

- **Cause:** when staff and student describe different sides of an object, the text score drops sharply, and the photos are never compared. This is a real limit, not a one-off. The right object still scored highest in its category for 25/25.
- All 5 misses left out the color: 5 of the 9 different-side texts without a color missed, and none of the 16 with one. The backpack did name its color, so color helps but does not explain that miss.
- A lower minimum trades one error for another. At 0.34, 3 of the 5 misses come back but 3 of 200 wrong objects also pass. At 0.30 all 5 come back and 7 wrong objects pass.
- **Better option, not built:** when both sides have a photo, let a text score a little under the minimum through only if the photos agree strongly. That needs new development photos to set and another new held-out set to test.
- **Until then:** staff and students should name the color and describe more than one side.
- The person who wrote these examples knew about the backpack failure, so the 5 in 25 is not an estimate for a real campus.

### What the final scoring code does with these scores

The scoring rules changed after December 22: brand and color rules were added. On December 25 the recorded scores were put through the release's code, without new Cohere calls.

- Same object, another angle: still 9 of 10 found, with the backpack refused on words.
- Unrelated photo with the right words: 0 of 90 accepted.
- Worst case, the same 90 pairs with the word score set to its maximum: 1 accepted, the pencil case photo against the backpack at 0.4507.
- M02, M03, M05 and M18 from the live run above: all four outcomes stayed the same.

## The hosted test on December 26: a wrong photo was accepted

Run on the protected test site with live Cohere and the final application code (`ce446ad`). The pictures were three simple drawings of two bags, so this shows that the live path works, not how accurate it is.

| Search | Method | Total | Outcome |
| --- | --- | --- | --- |
| Words for the round yellow bag, no photo | `semantic` | 0.9647 | Right bag suggested |
| Same words, photo of that bag | `multimodal` | 0.9524 | Right bag suggested |
| Second bag, with its own photo | `multimodal` | 0.9807 | Right bag suggested |
| **Words for the round yellow bag, photo of a square burgundy bag** | `multimodal` | **0.7553** | **Yellow bag suggested, with "Visual similarity between item photos"** |
| The report of the row above, searched without the photo | `semantic` | 0.9552 | Right bag suggested |

- The photo score isn't stored. Calculated from the totals, it was about 0.4555, just above the limit of 0.45: (0.7553 - 0.6 × 0.9552) / 0.4. Every signal counted in this search, so the photo made up 40 percent of the total.
- The app followed its rules, and the limit was too weak for this pair. Shared type and drawing style may have raised the score, but that isn't proven.
- The color rules compare words with words. Nothing compares the word "yellow" with what a photo shows.
- The reason text calls any photo score from 0.45 to 0.70 "Visual similarity", so a photo that lowered the total was shown as support.
- The limit was not changed. One pair is not enough evidence, and tuning on it would only fit this case.
- **Effect:** a wrong suggestion, not a release of the item. Staff compare private proof, and the AI never sees it.

Also checked there: fake, damaged, empty and oversized photos were refused (400), a vague report was refused (422), the fourth photo search in a minute was refused (429), and a search by words past the limit was answered by the rules and labeled `rules_only`. A real Cohere outage was tested only locally, with a stand-in.

## Independent mentor tests after the release

On December 26 our mentor completed eight AI scenarios: **five clear passes, two qualified passes (AI-02 and AI-07) and one partial failure (AI-01).** No fabricated visual evidence was observed in these tests. These scenarios don't measure accuracy.

| Test | Scenario | Mentor's result | What we verified ourselves |
| --- | --- | --- | --- |
| AI-01 | A photo that contradicts the words, no desk photo | **Partial failure** | The cause, in the test site's records, the code and a local run with a stand-in for Cohere |
| AI-02 | A returned item is no longer suggested | Provisional pass (qualified) | Confirmed, with the limits below |
| AI-03 | Wrong photo, and the desk has a photo | Pass | Hosted logs agree: the desk photo was read and nothing was suggested |
| AI-04 | Correct photo | Pass | Hosted logs agree: the desk photo was read and one item was suggested by photo and words |
| AI-05 | Old photo evidence in a later search | Pass, for the tested sequence | Hosted logs agree, and show that the steps of the known defect were not taken |
| AI-06 | Photo removed, then a search by words | Pass, for the tested sequence | Hosted logs agree: a search without a photo replaced the earlier result |
| AI-07 | A different backpack that looks similar | Pass with limitation (qualified) | Hosted records show a suggestion for "Strong visual similarity" at the likely time. We can't see which photo was sent, so the lookalike finding is the mentor's |
| AI-08 | Ownership protection against a similar photo and wrong proof | Pass | Hosted records agree: staff rejected the claim, no pass was issued and nothing was handed over |

For AI-03 to AI-08 we read the logs and records afterwards. We did not repeat the tests, and we did not see the photos or the mentor's screens. The logs don't name the tests, so we matched them by student account, item and time.

- **AI-01:** a photo of a red shoe was sent with the words "Blue Adidas sports bag". The app suggested two navy backpacks on words alone and noted that desk photos were missing. It did not flag that the photo contradicted the words.
  - **Cause:** a student's photo is compared only with desk photos, and neither backpack had one. Nothing checks the photo against the student's own description. The project owner deferred the fix until after the competition. Limits, weights and the AI design stay as they are, and it is separate from the wrong bag above.
  - **Not corrected:** on December 26 we searched every branch and pull request of the development repository after a correction was mentioned. We found no patch, commit or test for AI-01, so the partial failure stands.
- **AI-02:** the mentor gave a provisional pass, and we verified it afterwards. The mentor's result stays provisional. A search with the same description as a returned backpack did not suggest it. Only items marked available are searched. The hosted logs don't name the report, so the search was linked to it by student account and time. A local comparison used a stand-in for Cohere.
- **AI-03:** the words matched the item, so the photo comparison is what kept it out. Its photo score isn't known. This pass doesn't cancel the wrong bag above. A different wrong photo passed the limit on the same site.
- **AI-06:** the correct backpack was suggested using words alone, the earlier "Visual similarity" reason was gone, and no unsupported visual evidence was shown. Staff still had to verify ownership.
- **AI-07:** the app suggested a different backpack that looked similar in color, type and appearance. We record this as a false-positive candidate and a known limit of visual comparison, not as a hallucination or a correct match. The app did not confirm ownership, and staff verification stayed mandatory.
- **AI-08:** with a similar-looking photo and incorrect ownership evidence, the app did not approve the claim automatically. Staff rejected it for mismatched evidence, although the match score was 0.94. No pickup pass was issued, the item is still available and the student's report is still open. Nobody asked for a pass or tried a handover in this test, so it doesn't show a refusal. Our local scenario P02 covers that for submitted, rejected and withdrawn claims, and our hosted tests refused replaced and used passes.

**AI-05 and AI-06 did not cover the photo evidence defect that we confirmed earlier, and it is not fixed in this release.** If a student rules out a photo match and chooses "Bring back" without searching again, the earlier photo reason returns. It remains after a refresh, after leaving the page, and after signing out and in. We confirmed this on a local copy of the release. In the mentor's tests, a new search always ran in between, and that search deletes the old suggestion. Suggestions never prove ownership: staff verify every claim.

## Other checks

The app's own photo route was also run against the real Cohere API, with drawings and a stand-in for Supabase (`node --env-file=.env.local tests/photo-match-smoke.mjs --live`). A drawn wallet matched the same wallet drawn at another angle (`multimodal`), and the same words with a drawn bottle gave `no_match`. The first search took 1.3 s and the next 0.3 s. This shows the path works. It is not an accuracy result.

Checked against the real Cohere and OpenAI endpoints with a deliberately invalid key: both refused it (`AUTH`), and the engine returned `unavailable`, or `rules_only` where the fallback was enabled. This proves failure handling only.

## How photo matching works in the app

1. On the match screen the student may add one photo. The browser shrinks it and removes hidden data such as location.
2. The server checks the session, campus, report owner, size (4 MB) and file type. The photo is held in memory for that search. **It is never written to storage, the database or the logs**, so there is no stored student photo to protect or delete.
3. The server looks up desk photos only for the items `cf_ai_match_context` returned, in that campus. It uses the first readable photo of each item, and at most four items per search, closest descriptions first.
4. Those photos go to Cohere. Students never receive a desk photo, its path or a link. Desk photos stay in the private bucket, readable by staff of the same campus.
5. A photo sent with a report that names nothing specific gives `REPORT_TOO_VAGUE` (HTTP 422). If nothing at the desk could be the item, the answer is an ordinary no match. If any other step fails, the answer is `PHOTO_NOT_COMPARED` (HTTP 503). Nothing is saved and the rules matcher does not run, because it cannot see photos. The exception is a search where no possible item has a desk photo: there is nothing to compare, so if the AI fails, the rules run.

`npm run test:http-photos` checks all of this over HTTP after a build.

## Known limits

- The student can still search again without a photo. That result says "AI compared descriptions", and staff decide as always.
- If the found item has no photo, there is nothing to compare, and a wrong student photo goes unnoticed. The suggestion is labeled `semantic` and the screen says so.
- A trial key allows about one new photo search a minute. More than that gives `PHOTO_NOT_COMPARED`. Repeating a search with the same photos reuses the cached result.
- Only an item's first readable photo is compared. If it is blurry, the item may be withheld.
- A wrong photo of the same type of item can pass the photo limit.
- "Bring back" shows a saved suggestion with its earlier photo reason and makes no new comparison, also after a refresh or a new sign-in. If a new photo was attached, it is dropped.
- Transparent PNG and WebP pictures get a black background before they are compared. The effect on the score has not been measured.
- Each student gets 3 AI searches a minute and 10 an hour. After that a photo search gives HTTP 429, and a search without a photo uses rules. Many students together can still use up the shared budget, and on a trial key even two photo searches in a minute can.
- Both limits are held in memory per server instance and restart with it, so they are not a spending cap. Set a limit with the provider too.
