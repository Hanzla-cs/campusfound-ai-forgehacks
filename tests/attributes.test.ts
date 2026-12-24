import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { BRANDS, brandsConflict, brandsIn, COLOR_BASE, colorContradictions, colorsConflict, colorsIn, mainColors, NEAR_COLORS, partColors, WORD_LISTS } from "../src/features/matching/attributes";
import { computeColorSimilarity, rankScoredCandidates } from "../src/features/matching/scoring";
import { CampusFoundMatchingEngine, rankByRules, type EligibleItem, type EmbeddingProvider } from "../src/features/matching";
import { DEV_CASES, DEV_INVENTORY, HELD_OUT_CASES, HELD_OUT_INVENTORY } from "../src/features/matching/eval/fixtures";
import { Category, type MatchInput } from "../src/types/contracts";

const UNION = "10000000-0000-4000-8000-000000000001", GYM = "10000000-0000-4000-8000-000000000002";
const id = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const said = (category: MatchInput["category"], description: string, color: string | null, extra: Partial<MatchInput> = {}): MatchInput =>
  ({ category, description, color, locationId: UNION, occurredAt: "2026-12-24T10:00:00Z", imageRef: null, ...extra });
const score = (lost: MatchInput, found: MatchInput, semanticSimilarity: number, visualSimilarity: number | null = null) => {
  const { candidates, breakdowns } = rankScoredCandidates(lost, [{ item: { id: id(1), features: found }, semanticSimilarity, visualSimilarity }], { version: "test" });
  return { shown: candidates.length === 1, ...breakdowns[0] };
};

/* ---------- The reports the mentor sent ---------- */
const ADIDAS = said("bags", "Navy blue Adidas backpack with orange zipper", "Navy Blue");
const RED_NIKE = said("bags", "Bright red Nike backpack with a white zipper", "Red");

// The similarities are worked back from the scores the live search stored. Everything but the maker and the color stays as it was sent.
test("tag 469: a red Nike backpack no longer matches a navy Adidas one, though place and time agree", () => {
  const seen = score(RED_NIKE, ADIDAS, 0.432);
  assert.ok(seen.combinedScore > 0.6, `the score alone still passes: ${seen.combinedScore}`);
  assert.deepEqual([seen.contradiction, seen.photoCheckIncomplete, seen.shown], ["brand", false, false]);
  assert.equal(score(said("bags", "Black Puma backpack with silver logo", "Black"), ADIDAS, 0.404).shown, false, "tag 283's second suggestion");
});
test("the right items are still suggested, however they were worded", () => {
  for (const [lost, found, similarity] of [
    [said("bags", "Navy Adidas backpack, orange zip", "Navy"), ADIDAS, 0.814],
    [said("bags", "Dark blue backpack from Adidas", "Blue"), ADIDAS, 0.65],
    [said("bags", "Dark backpack with a bright zipper", null), ADIDAS, 0.5],
    [said("electronics", "Sony over-ear headphones", "Black"), said("electronics", "Sony wireless headphones", "Black"), 0.808],
    [said("bags", "Black Puma backpack with silver logo", "Black"), said("bags", "Puma backpack, black", "Black"), 0.872],
  ] as const) assert.equal(score(lost, found, similarity).shown, true, lost.description);
});

/* ---------- Contradictions ---------- */
test("two makers are two items at any similarity, also when the photos look alike", () => {
  assert.equal(score(RED_NIKE, ADIDAS, 0.99, 0.99).shown, false);
  assert.equal(score(said("electronics", "Silver Dell laptop", "Silver"), said("electronics", "Silver MacBook laptop", "Silver"), 0.9).shown, false);
  assert.equal(score(said("keys", "Toyota key fob", "Black"), said("keys", "Honda key fob", "Black"), 0.9).shown, false);
});
test("a color that contradicts needs a closely related description or photos that look strongly alike", () => {
  const lost = said("bags", "Red backpack with a front pocket", "Red"), found = said("bags", "Navy backpack with a front pocket", "Navy Blue");
  assert.deepEqual([score(lost, found, 0.6).shown, score(lost, found, 0.6).contradiction], [false, "color"]);
  assert.equal(score(lost, found, 0.72).shown, true, "people do get colors wrong");
  assert.equal(score(lost, found, 0.6, 0.7).shown, true);
  assert.equal(score(lost, found, 0.6, 0.5).shown, false);
  assert.equal(score(lost, { ...found, color: "Maroon" }, 0.6).shown, true);
  assert.equal(score(lost, { ...found, description: "Backpack with a front pocket", color: null }, 0.6).shown, true, "an unknown color contradicts nothing");
  assert.equal(score(lost, { ...found, color: null }, 0.6).shown, false, "the description names the color too");
});
test("tag 469 without its makers: two contradicting colors refuse, whatever the words and photos say", () => {
  const lost = said("bags", "Bright red backpack with a white zipper", "Red"), found = said("bags", "Navy blue backpack with orange zipper", "Navy Blue");
  const seen = score(lost, found, 0.99, 0.99);
  assert.deepEqual([seen.contradiction, seen.colorContradictions, seen.shown], ["color", 2, false]);
  // The color fields are optional, and the description says it too.
  assert.equal(score({ ...lost, color: null }, { ...found, color: null }, 0.99).colorContradictions, 2);
  assert.equal(score(lost, { ...found, description: "Navy blue backpack" }, 0.75).shown, true, "one color can be a slip");
  assert.equal(score(lost, { ...found, description: "Navy blue backpack" }, 0.6).shown, false);
});
test("a part of another color counts like the item's own color, and only against the same part", () => {
  const lost = said("bags", "Red backpack, white zipper", "Red"), other = said("bags", "Red backpack, orange zipper", "Red");
  assert.deepEqual([score(lost, other, 0.6).shown, score(lost, other, 0.6).colorContradictions, score(lost, other, 0.8).shown], [false, 1, true]);
  for (const description of ["Red backpack, black straps", "Red backpack", "Red backpack, silver zip", "Red backpack, maybe an orange zipper", "White backpack with red zip and white zip"])
    assert.equal(colorContradictions(lost, { ...other, description }), 0, description);
});
test("an item that contradicts the report never comes before one that doesn't", () => {
  const lost = said("bags", "Red backpack, white zipper", "Red"), near = said("bags", "Red backpack, orange zipper", "Red"), far = said("bags", "Backpack with white zipper", null);
  const { candidates } = rankScoredCandidates(lost, [near, far].map((features, n) => ({ item: { id: id(n), features }, semanticSimilarity: n ? 0.5 : 0.95, visualSimilarity: null })), { version: "test" });
  assert.deepEqual(candidates.map((c) => c.id), [id(1), id(0)]);
  assert.ok(candidates[0].score > candidates[1].score, "the database sorts by score");
});
const WORDED: [MatchInput["category"], string, string[], Record<string, string[]>][] = [
  ["bags", "Bright red Nike backpack with a white zipper", ["red"], { zipper: ["white"] }], ["bags", "Navy blue Adidas backpack with orange zipper", ["blue"], { zipper: ["orange"] }],
  ["clothing", "Red zip hoodie", ["red"], {}], ["clothing", "Black zip-up jacket, white stripes", ["black"], { stripe: ["white"] }], ["bags", "Black strap bag", [], {}],
  ["electronics", "AirPods in a black case", [], {}], ["electronics", "White AirPods, blue case", ["white"], {}], ["bottles", "Mint green bottle, black lid", [], { lid: ["black"] }],
  ["bags", "Backpack, zipper is orange, black straps", [], { strap: ["black"], zipper: ["orange"] }], ["clothing", "Navy Red Sox hoodie", ["blue"], {}],
  ["bags", "maybe red backpack, white zipper", [], {}], ["bags", "Off-white tote with black leather straps", ["white"], { strap: ["black"] }], ["keys", "Red key", [], {}],
  ["bags", "Red backpack white zipper black straps", ["red"], { strap: ["black"], zipper: ["white"] }], ["bags", "Black and white backpack", ["black", "white"], {}],
  ["bags", "Red backpack, no zipper", [], {}], ["bags", "Blue bag with red and white zippers", ["blue"], { zipper: ["red", "white"] }], ["clothing", "Sneakers, laces are neon green", [], { lace: ["green"] }],
  ["clothing", "White shoes’ red laces, white shoelaces", ["white"], { lace: ["red", "white"] }], ["other", "", [], {}], ["bottles", "Blue stainless steel bottle", [], {}],
];
test("the color of the item and the colors of its parts are read apart", () => {
  for (const [category, text, main, parts] of WORDED) { assert.deepEqual(mainColors(null, text, category), main, text); assert.deepEqual(partColors(text), parts, text); }
  assert.deepEqual(mainColors("Green", "Red bag", "bags"), ["green"], "the color field decides");
});
const MARKED: [MatchInput["category"], string, string[]][] = [
  ["bags", "Black backpack with Nike logo", ["nike"]], ["bags", "Backpack with a Nike logo", ["nike"]], ["bags", "Backpack has Nike swoosh", ["nike"]], ["bags", "Backpack has Adidas stripes", ["adidas"]],
  ["bags", "Backpack with Under Armour branding, laptop inside", ["under armour"]], ["bags", "Backpack with orange zipper and white Puma logo", ["puma"]], ["bags", "Backpack with a logo of Nike", ["nike"]],
  ["bags", "Backpack with the word Adidas", ["adidas"]], ["bags", "Backpack with Nike on the front", ["nike"]], ["electronics", "Laptop with a Dell logo", ["dell"]], ["bottles", "Bottle with Yeti logo", ["yeti"]], ["keys", "Key with a Toyota logo", ["toyota"]],
  ["bags", "Backpack with a hoodie with a Nike logo", []], ["bags", "Backpack with a towel with Nike logo", []], ["bags", "Backpack with a jersey, Nike logo on it", []], ["bags", "Backpack with a Nike logo hoodie inside", []], ["bags", "Backpack with a Nike logo keychain", []], ["bags", "Backpack, Nike logo sticker on it", []],
  ["bags", "Backpack with a MacBook inside", []], ["bags", "Backpack with Nike shoes", []], ["bags", "Backpack containing a shirt with Nike logo", []], ["bags", "Backpack with no Nike logo", []], ["bags", "Backpack without Nike logo", []],
  ["electronics", "Laptop with Nike logo sticker", []], ["bags", "Maybe with a Nike logo", []], ["bags", "Nike backpack with Adidas stripes", ["adidas", "nike"]],
];
const PLACED: [MatchInput["category"], string, string[]][] = [
  ["electronics", "Headphones left in the Dell computer lab", []], ["bags", "Backpack left near the Nike store", []], ["bags", "Backpack left near Nike", []], ["electronics", "Sony headphones left in the Dell computer lab", ["sony"]],
  ["bags", "Nike backpack left near the Adidas store", ["nike"]], ["bags", "In the Adidas store I left my Nike backpack", ["nike"]], ["bags", "Backpack from the Nike store", ["nike"]], ["bags", "Dark blue backpack from Adidas", ["adidas"]],
  ["bags", "Backpack by Nike left in the computer lab", ["nike"]], ["bags", "Lost my Nike backpack in the library near the lab", ["nike"]], ["bags", "Black Nike gym bag at the center", ["nike"]], ["electronics", "Laptop, found at the Microsoft office", []],
];
test("a maker counts only when the description names it for the item itself", () => {
  const cases: [MatchInput["category"], string, string[]][] = [
    ["bags", "Black backpack with a MacBook and Nike shoes inside", []], ["bags", "Backpack, Nike keychain on it", []],
    ["bags", "Black Nike backpack with an Adidas patch", ["nike"]], ["bags", "Maybe a Nike backpack", []], ["bags", "Nike or Adidas backpack", []],
    ["bags", "Backpack, not Nike", []], ["bags", "Looks like a Nike backpack", []], ["bags", "Black backpack containing a Dell laptop", []],
    ["electronics", "iPhone 15 in a blue case", ["apple"]], ["electronics", "AirPods Pro", ["apple"]], ["electronics", "Laptop in a Nike sleeve", []],
    ["electronics", "TI-84 calculator", ["texas instruments"]], ["bottles", "Apple green bottle", []], ["bottles", "HydroFlask, 32 oz", ["hydro flask"]],
    ["clothing", "Levi's denim jacket", ["levis"]], ["clothing", "The North Face jacket", ["north face"]], ["keys", "Keys with an Apple AirTag", []], ["wallets", "Champion of nothing", []],
  ];
  for (const [category, text, makers] of [...cases, ...MARKED, ...PLACED]) assert.deepEqual(brandsIn(text, category), makers, text);
  assert.equal(brandsConflict("Apple Beats headphones", "Beats headphones", "electronics"), false);
  assert.equal(brandsConflict("Hoodie", "Nike hoodie", "clothing"), false);
});
test("a color of several words is read word by word", () => {
  assert.equal(computeColorSimilarity("Navy Blue", "Blue"), 0.7);
  assert.equal(computeColorSimilarity("Silver and Red", "red"), 0.7);
  assert.equal(computeColorSimilarity("Navy Blue", "blue navy"), 1);
  assert.equal(computeColorSimilarity("Dark grey", "Gray"), 1);
  assert.equal(computeColorSimilarity("Red", "Navy Blue"), 0);
  assert.equal(computeColorSimilarity("Red", ""), null);
  for (const [a, b, conflict] of [["Red", "Navy Blue", true], ["Black", "Navy Blue", false], ["Silver and Red", "Red", false], ["Floral", "Black", false],
    ["Clear", "Blue", false], ["Black", "White", true], ["Dark green", "Black", false], ["Rose gold", "Pink", false], ["Pink", "Green", true]] as const) {
    assert.equal(colorsConflict(a, b), conflict, `${a} / ${b}`); assert.equal(colorsConflict(b, a), conflict);
  }
});
test("no right answer in the evaluation set is refused for its maker or color", () => {
  let checked = 0;
  for (const [cases, items] of [[DEV_CASES, DEV_INVENTORY], [HELD_OUT_CASES, HELD_OUT_INVENTORY]] as const) for (const c of cases) {
    const right = items.find((i) => i.id === c.expectedItemId);
    if (!right) continue;
    checked++;
    assert.equal(brandsConflict(c.lost.description, right.features.description, c.lost.category), false, c.lost.description);
    assert.equal(colorsConflict(c.lost.color, right.features.color), false, c.lost.description);
    assert.equal(colorContradictions(c.lost, right.features), 0, c.lost.description);
  }
  assert.equal(checked, 65);
});

/* ---------- The whole engine ---------- */
const vectors = (similar: Record<string, number>, onImages?: (n: number) => void): EmbeddingProvider => ({
  name: "stub", model: "stub", dimension: 2, supportsImages: true, version: "stub",
  embedTexts: async (texts, type) => texts.map((t) => type === "search_query" ? [1, 0] : [similar[t], Math.sqrt(1 - similar[t] ** 2)]),
  embedImages: async (images) => { onImages?.(images.length); return images.map(() => [1, 0]); },
});
test("the engine answers no match instead of unavailable, and never sends the other maker's photo", async () => {
  const item: EligibleItem = { id: id(1), features: { ...ADIDAS, imageRef: "photo" } };
  let sent = 0;
  const engine = new CampusFoundMatchingEngine({ providers: [vectors({ [ADIDAS.description]: 0.6 }, (n) => { sent += n; })], imageResolver: async () => ({ bytes: Buffer.from("x"), mimeType: "image/png" }) as never });
  const result = await engine.rank({ lost: { ...RED_NIKE, imageRef: "photo" }, candidates: [item] });
  assert.deepEqual([result.state, sent], ["no_match", 0]);
});
test("the right backpack is suggested alone when a look-alike lies beside it", async () => {
  const right = said("bags", "Red Nike backpack, white zip", "Red");
  const engine = new CampusFoundMatchingEngine({ providers: [vectors({ [ADIDAS.description]: 0.6, [right.description]: 0.8 })] });
  const result = await engine.rank({ lost: RED_NIKE, candidates: [{ id: id(1), features: ADIDAS }, { id: id(2), features: right }] });
  assert.deepEqual(result.state === "matched" && result.candidates.map((c) => c.id), [id(2)]);
});
test("a maker named by its logo contradicts another maker, and a place contradicts nothing", () => {
  for (const [a, b] of [["Black backpack with Nike logo", "Black Adidas backpack"], ["Backpack with a Nike logo", "Backpack with an Adidas logo"], ["Backpack has Nike swoosh", "Backpack has Adidas stripes"]])
    for (const similarity of [0.4, 0.432, 0.6, 0.95]) { assert.equal(score(said("bags", a, "Black"), said("bags", b, "Black"), similarity).shown, false, a); assert.equal(rankByRules(said("bags", a, "Black"), [{ id: id(1), features: said("bags", b, "Black") }]).state, "no_match"); }
  assert.equal(score(said("electronics", "Headphones left in the Dell computer lab", null), said("electronics", "Sony headphones over ear", null), 0.6).shown, true);
  assert.equal(score(said("bags", "Backpack left near the Nike store", null), said("bags", "Adidas backpack", null), 0.6).shown, true);
});
test("rules alone refuse the same contradictions", () => {
  const twice = rankByRules(said("bags", "Red backpack, white zipper", "Red"), [{ id: id(1), features: said("bags", "Navy backpack, orange zipper", "Navy") }]);
  assert.equal(twice.state, "no_match", "every word but the colors fits, and there are two of those");
  const run = (lost: MatchInput, found: MatchInput) => rankByRules(lost, [{ id: id(1), features: found }]).state;
  assert.equal(run(RED_NIKE, ADIDAS), "no_match");
  assert.equal(run(said("bags", "Backpack, zipper, torn strap, patchwork, buckle", "Red"), said("bags", "Backpack with zipper", "Navy")), "no_match");
  assert.equal(run(said("bags", "Backpack, zipper, torn strap, patchwork, buckle", "Red"), said("bags", "Backpack with zipper", "Red")), "matched");
  assert.equal(run(said("bags", "Backpack zipper", "Red"), said("bags", "Backpack with zipper", "Navy", { locationId: GYM })), "matched", "every word fits, so the color may be the mistake");
});

/* ---------- The database's copy ---------- */
const db = new PGlite();
before(async () => {
  await db.exec("create schema cf_recovery; create type public.cf_category as enum ('electronics','bags','wallets','keys','clothing','stationery','bottles','other')");
  const file = (await readdir("supabase/migrations")).find((f) => f.endsWith("_mentor_corrections.sql"))!;
  const text = await readFile(`supabase/migrations/${file}`, "utf8");
  await db.exec(text.slice(text.indexOf("create function cf_recovery.brands("), text.indexOf("-- 3. The three matching functions")));
});
after(() => db.close());
test("the database reads makers and colors the same way", async () => {
  const texts = [...BRANDS.flatMap(({ alias }) => [`Black ${alias} thing`, `${alias.toUpperCase()}!`, `thing with a ${alias} sticker`]), ...WORD_LISTS.extras.split("|").map((x) => `Nike ${x} on it, Sony ${x}`),
    "Not a Nike bag", "like an Adidas", "like Puma", "maybe Sony", "Nike or Puma", "Levi's jacket", "Apple green Nalgene bottle", "Nike backpack holding a Puma ball", "", "Nike, Puma & Sony", "I think Nike", "Nike has Puma", ...[...MARKED, ...PLACED].map(([, text]) => text),
    ...WORD_LISTS.marks.flatMap((x) => [`Bag with Nike ${x}`, `Bag with ${x} of Sony`, `Nike ${x} patch`]), ...WORD_LISTS.carried.flatMap((x) => [`Bag with ${x} Nike logo`, `Bag with Nike logo ${x}`]), ...WORD_LISTS.stores.flatMap((x) => [`Bag in the Nike ${x}`, `Bag near a Sony repair ${x}`])]
    .flatMap((text) => Category.options.map((category) => ({ text, category })));
  const { rows } = await db.query<{ n: number; r: string[] }>("select n, cf_recovery.brands(t->>'text', (t->>'category')::public.cf_category) r from jsonb_array_elements($1::jsonb) with ordinality x(t,n)", [JSON.stringify(texts)]);
  assert.equal(rows.length, texts.length);
  for (const { n, r } of rows) assert.deepEqual(r, brandsIn(texts[n - 1].text, texts[n - 1].category), JSON.stringify(texts[n - 1]));

  const words = [...Object.keys(COLOR_BASE), ...WORD_LISTS.shades, "floral", "clear", "Navy Blue", "Silver and Red", "Off-white", "rose gold", "", "Red/Black"];
  const colors = await db.query<{ n: number; r: string[] }>("select n, cf_recovery.colors(t) r from jsonb_array_elements_text($1::jsonb) with ordinality x(t,n)", [JSON.stringify(words)]);
  for (const { n, r } of colors.rows) assert.deepEqual(r, colorsIn(words[n - 1]), words[n - 1]);
  const bases = [...new Set(Object.values(COLOR_BASE))], pairs = bases.flatMap((a) => bases.map((b) => [a, b]));
  assert.ok(NEAR_COLORS.every((p) => p.split("-").length === 2 && p.split("-").every((c) => bases.includes(c))));
  const conflicts = await db.query<{ n: number; r: boolean }>("select n, cf_recovery.colors_apart(array[p->>0], array[p->>1]) r from jsonb_array_elements($1::jsonb) with ordinality x(p,n)", [JSON.stringify(pairs)]);
  for (const { n, r } of conflicts.rows) assert.equal(r, colorsConflict(pairs[n - 1][0], pairs[n - 1][1]), pairs[n - 1].join());

  const { parts, materials, loose, extras } = WORD_LISTS;
  const says = [...WORDED.map(([category, text]) => ({ category, text })), ...parts.flatMap((p) => [`Red bag, ${p} is blue`, `Dark blue ${p}`, `green ${p} bag`, `Red bag white ${p} and dark green front ${p}`]), ...materials.map((m) => `Pale blue ${m} strap, teal bag`),
    ...loose.flatMap((w) => [`${w} bag`, `${w} zipper`, `blue ${w} bag with ${w} strap`]), ...extras.split("|").map((x) => `Blue bag, red ${x}, red nice ${x}`), ...Object.keys(COLOR_BASE).map((c) => `Bag, ${c} logo, ${c}`),
    ...["maybe", "possibly", "perhaps", "probably", "might", "unsure", "not", "no", "without", "like", "think", "or", "with", "in", "on", "has", "holding"].map((w) => `Red bag ${w} blue strap`),
    ...[DEV_INVENTORY, HELD_OUT_INVENTORY].flat().map((i) => i.features.description), "White Sox cap, Red Bull logo", "Black Diamond red helmet", "Hot pink, off white & royal blue stripes!", "Zipper is matte black and red strap"].map((t) => typeof t === "string" ? { category: "bags" as const, text: t } : t);
  const told = await db.query<{ n: number; main: string[]; parts: Record<string, string[]> }>("select n, cf_recovery.main_colors(null, t->>'text', (t->>'category')::public.cf_category) main, cf_recovery.part_colors(t->>'text') parts from jsonb_array_elements($1::jsonb) with ordinality x(t,n)", [JSON.stringify(says)]);
  assert.equal(told.rows.length, says.length);
  for (const { n, main, parts: read } of told.rows) { assert.deepEqual(main, mainColors(null, says[n - 1].text, says[n - 1].category), says[n - 1].text); assert.deepEqual(read, partColors(says[n - 1].text), says[n - 1].text); }
  const counted = await db.query<{ a: string; b: string; r: number }>("select x.t a, y.t b, cf_recovery.color_contradictions(cf_recovery.main_colors(null, x.t, 'bags'), cf_recovery.part_colors(x.t), null, y.t, 'bags') r from unnest($1::text[]) x(t), unnest($1::text[]) y(t)", [WORDED.map(([, text]) => text)]);
  for (const { a, b, r } of counted.rows) assert.equal(r, colorContradictions(said("bags", a, null), said("bags", b, null)), `${a} / ${b}`);
});
