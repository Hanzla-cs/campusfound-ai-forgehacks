# Live AI validation

Status on December 22, 2026: **no live AI result exists yet.** No provider key is configured, and AI matching is off in the release candidate (`src/lib/matching/engine.ts` returns `null`). The 96.2% recall in the matching README belongs to the rules matcher. It is not AI accuracy.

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

1. Sign in at <https://dashboard.cohere.com/api-keys> and create a key. A free trial key allows 1,000 calls a month and 5 photos a minute, which covers this evaluation. A production key allows 400 photos a minute.
2. Open `D:\CampusFound\.env.local`, paste the key directly after `COHERE_API_KEY=`, and save. Git ignores this file.
3. Never put the key in chat, a screenshot, a commit, or a name starting with `NEXT_PUBLIC_`.

Hosted AI matching also needs `SUPABASE_SERVICE_ROLE_KEY`, which bypasses row-level security. Do not add either key to Vercel until the evaluation has passed and the owner approves.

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

## Results

| Engine | Method | Cases | Top-1 | Top-3 | False suggestions | Average latency | Unavailable |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Rules baseline, held-out | `rules_only` | 80 | 50/52 (96.2%) | 50/52 (96.2%) | 0/28 | Under 1 ms | 0 |
| Cohere `embed-v4.0`, held-out text | Not run | | | | | | |
| Cohere `embed-v4.0`, photos | Not run | | | | | | |

Checked against the real Cohere and OpenAI endpoints with a deliberately invalid key: both refused it (`AUTH`), and the engine returned `unavailable`, or `rules_only` where the fallback was enabled. This proves failure handling only.

## Known limits

- **The app does not use photos for matching.** The lost-report form takes no photo and `src/lib/matching/run.ts` sends `imageRef: null`, so the app can show `semantic` at most. The photo evaluation calls the engine directly.
- If photos are connected, `runAiMatch` must not fall back to database rules after an incomplete photo check. Those rules cannot see photos, so they could suggest the item that was just withheld.
- If the found item has no photo, there is nothing to compare, and a wrong student photo goes unnoticed. The suggestion is labeled `semantic`.
- Call budgets are held in memory per server instance, so they are not a global spending cap. Set a limit with the provider too.
