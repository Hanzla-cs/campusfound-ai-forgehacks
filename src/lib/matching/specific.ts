// Same list and same splitting as cf_recovery.specific_tokens in the database. tests/live-client.test.ts compares the two.
const COMMON = new Set(("the and for with from into onto that this these those has have had was were are its their near inside outside containing "
  + "lost found missing item items thing things stuff object something pair small large medium big new old some one two "
  + "black white gray grey silver blue navy red maroon green olive yellow gold orange purple pink brown tan beige cream teal dark light "
  + "colour color colored coloured electronics electronic device devices bag bags wallet wallets purse key keys keyring "
  + "clothing clothes stationery bottle bottles water other").split(" "));

/** Words that say more than the type and color. The database never compares a report with fewer than two. */
export function specificWords(text: string): string[] {
  return [...new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !COMMON.has(w)))];
}
