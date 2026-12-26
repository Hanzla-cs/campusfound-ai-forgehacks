# Known limitations

Status on December 26, 2026, for the final release. The most important ones are also in the [README](../README.md).

- **Phones:** a team member reported testing the app on an iPhone 14 Pro with Safari, which we haven't verified independently. Pickup scanning with a real Android phone hasn't been tested, and nobody has been timed using Quick Drop-off.
- **Two people can be wrong together.** The database asks for a second person, but it doesn't compare the two proofs.
- **A campus with one staff member** can't release a contested or valuable item.
- **AI can suggest a lookalike,** and a wrong photo can pass the photo limit. In the mentor's test AI-07, a different but similar backpack was suggested. How often this happens hasn't been measured. A match score doesn't show who the owner is.
- **A photo that contradicts the words isn't flagged.** Nothing checks a photo against the student's own description. If the desk has no photo of an item, a student's photo has nothing to be compared with. The result then rests on words, and the screen says so. See test AI-01 in [live AI validation](LIVE_AI_VALIDATION.md).
- **"Bring back":** a suggestion that a student ruled out and then brings back shows its earlier reason, such as "Strong visual similarity". No new comparison is made, even if a new photo is attached. The old reason also stays after a refresh, after leaving the page and after signing in again. The mentor's tests AI-05 and AI-06 always ran a new search in between, so they did not cover this defect. It is not fixed.
- **Transparent PNG and WebP pictures** get a black background before they are compared. The effect on the score hasn't been measured.
- **Shelf:** a shelf typed when registering a found item isn't shown on the item's page. A fix is written (PR 19 in the team's private repository), but it needs a database change and isn't in this release.
- **Privacy:** item descriptions and photos go to Cohere. The training opt-out isn't available on our trial account, so don't use real student data.
- **Still to harden before real use:** a Content Security Policy header and the check for leaked passwords in Supabase.
- **No outside penetration test and no load test** have been done.
- **Expired sign-in:** a tester reported a duplicate message after a session expired. We haven't investigated it.
- The brand and color rules use fixed word lists. A report that names only another object's brand, such as "headphones left next to a Dell monitor", can hide the right item. The lists also depend on the type of item. Dell isn't on the list for bags, so a report of a Dell backpack can still bring up a Samsonite bag.
- AI usage limits are kept in each server's memory, so they aren't a firm spending cap.
- Staff can't correct an item's description or found date after saving it.
