import type { MatchInput } from "../../types/contracts";

type CategoryName = MatchInput["category"];

/**
 * What a description or a color says outright, so that two sides that contradict each other can be told apart.
 * Text similarity can't do it: "red Nike backpack" and "navy Adidas backpack" are both backpacks.
 * cf_recovery.brands and cf_recovery.colors in the database hold the same lists. tests/attributes.test.ts compares them.
 *
 * Everything here errs toward "doesn't say". A name that is also an ordinary word (Champion, Coach, Fossil, Gap) is left out.
 */
type Kind = "wear" | "tech" | "bottle" | "car";
/** One maker per entry. "=" gives the maker a product name belongs to. */
const MAKERS: Readonly<Record<Kind, string>> = {
  wear: "nike,adidas,puma,reebok,under armour,new balance,asics,converse,vans,skechers,north face,patagonia,carhartt,lululemon,uniqlo,hollister,zara,"
    + "levis,levi s=levis,tommy hilfiger,calvin klein,ralph lauren,lacoste,timberland,michael kors,kate spade,louis vuitton,gucci,prada,jansport,herschel,"
    + "eastpak,osprey,samsonite,swissgear,dakine,fjallraven,kanken=fjallraven,ray ban,oakley",
  tech: "apple,iphone=apple,ipad=apple,macbook=apple,airpods=apple,airpod=apple,samsung,galaxy buds=samsung,galaxy watch=samsung,sony,playstation=sony,bose,jbl,"
    + "beats,sennheiser,skullcandy,logitech,dell,lenovo,thinkpad=lenovo,asus,acer,hp,microsoft,xbox=microsoft,nintendo,garmin,fitbit,casio,"
    + "texas instruments,ti 30=texas instruments,ti 36=texas instruments,ti 83=texas instruments,ti 84=texas instruments,ti 89=texas instruments,canon,nikon,gopro",
  bottle: "hydro flask,hydroflask=hydro flask,yeti,stanley,nalgene,camelbak,owala,contigo,klean kanteen",
  car: "toyota,honda,hyundai,kia,nissan,chevrolet,chevy=chevrolet,subaru,mazda,volkswagen,vw=volkswagen,bmw,audi,mercedes,lexus,tesla",
};
/** A laptop in a backpack doesn't make it an Apple backpack, so each type of item only listens to its own makers. */
const KINDS: Readonly<Record<CategoryName, readonly Kind[]>> = {
  bags: ["wear"], clothing: ["wear"], wallets: ["wear"], other: ["wear"], electronics: ["tech"], stationery: ["tech"], bottles: ["bottle", "wear"], keys: ["car"],
};
export const BRANDS = (Object.entries(MAKERS) as [Kind, string][]).flatMap(([kind, list]) =>
  list.split(",").map((entry) => { const [alias, brand = alias] = entry.split("="); return { kind, alias, brand }; }));

/** "Nike keychain on a backpack" says nothing about who made the backpack. */
const EXTRAS = "keychain|keychains|key chain|keyring|lanyard|airtag|sticker|stickers|decal|patch|patches|charm|pin|pins|badge|tag|case|cover|sleeve|strap|band|cable|charger";
const UNSURE = / (?:maybe|possibly|perhaps|probably|might|unsure|not sure|i think|or) /;
/** What follows is usually what was in it or on it. */
const CONTENTS = / (?:with|containing|inside|holding|has|had) .*$/;
/** "With a Nike logo" does name the item's maker. "With a hoodie with a Nike logo" names the hoodie's. */
const MARKS = "logo|logos|swoosh|stripe|stripes|branding|brand|emblem|symbol|lettering|print|text|label";
const WORN = "shoe|shoes|sneakers|trainers|cleats|boots|sandals|slippers|jersey|uniform|tracksuit|trousers|coat|sweater|towel|ball|racket|umbrella|tablet|charger|hoodie|jacket|shirt|shirts|sweatshirt|pants|shorts|socks|hat|cap|gloves|clothes|keychain|keychains|key chain|keyring|lanyard|airtag|sticker|stickers|decal|patch|patches|charm|pin|pins|badge";
const CARRIED = `${WORN}|laptop|phone|bottle|wallet|pouch|bag|notebook|inside|containing|holding`;
/** "In the Dell computer lab" and "near the Nike store" are places. "From the Nike store" is where it was made or sold. */
const STORES = "store|stores|shop|outlet|lab|labs|laboratory|building|center|centre|showroom|dealership|dealer|booth|stand|kiosk|counter|lounge|office|arena|stadium|section|aisle";
const PLACES = new RegExp(` (?:in|at|to|on|into|inside|near|outside|behind|beside|under|opposite|by the) (?:the )?(?:(?!(?:in|at|by|to|on|into|inside|near|from|outside|behind|beside|under|opposite|left|lost|found|with|has|had|and|the|a|an) )[a-z0-9]+ ){1,3}(?:${STORES})(?= )`, "g");
const NOT_ITS = "(?<! (?:not|not a|not an|like|like a|like an|no|without|without a|without the|near|near the|at|at the|outside|outside the|behind|behind the|beside|beside the|opposite|opposite the|next to|next to the))";

/** After "with": the maker before or after a mark, or "on it", with nothing carried in between. */
const LEAD = `^ (?:with|has|had) (?:(?!(?:${CARRIED}) )[a-z0-9]+ )*`;
const BEFORE_MARK = `(?:[a-z0-9]+ )?(?:(?:${MARKS})|on (?:it|the (?:front|back|side|pocket))) (?!(?:${WORN}|${EXTRAS}) )`;
const AFTER_MARK = `(?:${MARKS}|word|name) (?:(?:of|by|from|is|says|saying|reads|reading) )?`;

/** The makers a description names for the item itself. Empty when it names none or isn't sure. */
export function brandsIn(description: string, category: CategoryName): string[] {
  const all = ` ${description.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  if (UNSURE.test(all)) return [];
  const said = all.replace(PLACES, " "), text = said.replace(CONTENTS, " "), rest = said.match(CONTENTS)?.[0] ?? "";
  const found = BRANDS.filter(({ kind, alias }) => KINDS[category].includes(kind) && said.includes(` ${alias} `)
    && (new RegExp(`${NOT_ITS} ${alias} (?!(?:(?:${MARKS}) )?(?:${EXTRAS}) )`).test(text)
      || rest.includes(` ${alias} `) && (new RegExp(`${LEAD}(?<! (?:no|not|not a|like|like a) )${alias} ${BEFORE_MARK}`).test(rest) || new RegExp(`${LEAD}${AFTER_MARK}${alias} (?!(?:${WORN}|${EXTRAS}) )`).test(rest))));
  return [...new Set(found.map(({ brand }) => brand))].sort();
}
/** Both sides name a maker and they have none in common. */
export const brandsConflict = (a: string, b: string, category: CategoryName) => {
  const left = brandsIn(a, category);
  if (!left.length) return false;
  const right = brandsIn(b, category);
  return right.length > 0 && !left.some((brand) => right.includes(brand));
};

export const COLOR_BASE: Readonly<Record<string, string>> = {
  black: "black", white: "white", cream: "white", ivory: "white", offwhite: "white", gray: "gray", grey: "gray", charcoal: "gray", slate: "gray",
  graphite: "gray", silver: "silver", stainless: "silver", metallic: "silver", chrome: "silver", blue: "blue", navy: "blue", cobalt: "blue",
  teal: "blue", cyan: "blue", turquoise: "blue", sky: "blue", red: "red", crimson: "red", maroon: "red", burgundy: "red", scarlet: "red",
  pink: "pink", rose: "pink", magenta: "pink", purple: "purple", violet: "purple", lavender: "purple", lilac: "purple", brown: "brown",
  tan: "brown", beige: "brown", khaki: "brown", camel: "brown", bronze: "brown", green: "green", olive: "green", emerald: "green", mint: "green", sage: "green",
  lime: "green", yellow: "yellow", gold: "yellow", mustard: "yellow", orange: "orange", amber: "orange", peach: "orange", coral: "orange", copper: "orange",
};
/** Colors that two people, or two lamps, can name differently. */
export const NEAR_COLORS = ("black-gray black-blue black-brown black-green black-purple gray-silver gray-white gray-blue gray-green gray-brown silver-white silver-blue "
  + "white-yellow white-brown white-pink brown-yellow brown-orange brown-red brown-green yellow-orange yellow-green orange-red orange-pink "
  + "red-pink red-purple pink-purple purple-blue blue-green").split(" ");
/** Words beside a color that don't change which color it is. */
const SHADES = new Set("and with the a in on dark light bright pale deep hot matte matt shiny glossy solid mostly mainly off royal color colour colored coloured".split(" "));

export const colorWords = (color: string) => color.toLowerCase().split(/[^a-z]+/).filter((w) => w && !SHADES.has(w));
const basics = (words: string[]) => [...new Set(words.map((w) => COLOR_BASE[w]))].sort();
/** The basic colors a color field names. Empty when any word in it isn't a plain color, like "floral" or "clear". */
export function colorsIn(color: string | null): string[] {
  const words = colorWords(color ?? "");
  return words.every((w) => w in COLOR_BASE) ? basics(words) : [];
}
/** Neither side is empty, and no color of one could be what the other calls something else. Unknown colors never conflict. */
const apart = (left: readonly string[], right: readonly string[]) => left.length > 0 && right.length > 0
  && !left.some((x) => right.some((y) => x === y || NEAR_COLORS.includes(`${x}-${y}`) || NEAR_COLORS.includes(`${y}-${x}`)));
/** Red and navy blue, but not black and navy blue. */
export const colorsConflict = (a: string | null, b: string | null) => apart(colorsIn(a), colorsIn(b));

/**
 * Colors inside a description. "Red backpack with a white zipper" is a red item with a white part: the two are never mixed up.
 * A part counts only where the phrase ends after it, so "red zip hoodie" and "black strap bag" name no part.
 */
const PARTS = "zipper,zippers=zipper,zip=zipper,zips=zipper,strap,straps=strap,handle,handles=handle,lid,lids=lid,lace,laces=lace,shoelaces=lace,lining,sole,soles=sole,"
  + "trim,stripe,stripes=stripe,logo,button,buttons=button";
const PART_NAMES = new Map(PARTS.split(",").map((entry) => { const [alias, part = alias] = entry.split("="); return [alias, part]; }));
const HUES = Object.keys(COLOR_BASE).join("|");
const RUN = `(?:(?:dark|light|bright|pale|deep|hot|neon|matte|matt|shiny|glossy|off|royal|and|${HUES}) )*(?:${HUES})`;
const MADE_OF = "leather|metal|plastic|rubber|nylon|fabric|canvas|mesh|front|side|shoulder|top|main|chest|screw|flip";
const PART = [...PART_NAMES.keys()].join("|");
const PART_ENDS = `(?= (?:,|and|with|is|are|was|on|in|at|that|which|has|had|but|also|inside|from|near|plus|missing|broken|torn|stuck|$|(?:dark|light|bright|${HUES}) ))`;
const BEFORE = ` (${RUN}) (?:(?:${MADE_OF}) )?(${PART})${PART_ENDS}`;
const AFTER = ` (?:${PART}) (?:is|are) ${RUN}(?= )`;
/** Any of these words, and the colors in the text aren't sure to be the item's. */
const DOUBT = / (?:maybe|possibly|perhaps|probably|might|unsure|not|no|without|like|think|or) /;
/** Names that hold a color word. */
const NAMED = / (?:red (?:sox|bull|wings|cross)|white sox|black diamond|blue jays|green bay)(?= )/g;
/** Also a flower, a stone, a food, a first name or what a bottle is made of. Beside a zipper they are colors. Alone in a sentence, they might not be. */
const LOOSE = "rose|sky|mint|sage|camel|slate|chrome|copper|amber|coral|lime|peach|lavender|mustard|cream|stainless|metallic";
const phrases = (text: string) => ` ${text.toLowerCase().replace(/['’-]/g, " ").replace(/[^a-z0-9 ]+/g, " , ").replace(/ +/g, " ").trim()} `;
const hues = (words: string) => words.split(" ").filter((w) => w in COLOR_BASE);

/** The color of the item as a whole: the color field, or else the description before any "with", "in" or "on". */
export function mainColors(color: string | null, description: string, category: CategoryName): string[] {
  if (color?.trim()) return colorsIn(color);
  const text = phrases(description);
  // A set of keys has no color of its own.
  if (category === "keys" || DOUBT.test(text)) return [];
  const words = hues(text.replace(NAMED, "").replace(new RegExp(BEFORE, "g"), "").replace(new RegExp(AFTER, "g"), "")
    .replace(new RegExp(` ${RUN} (?:[a-z0-9]+ )?(?:${EXTRAS})(?= )`, "g"), "").replace(/ (?:with|containing|inside|holding|has|had|in|on) .*$/, " "));
  return words.some((w) => LOOSE.split("|").includes(w)) ? [] : basics(words);
}
/** The colors of the parts a description names, like { zipper: ["white"] }. */
export function partColors(description: string): Record<string, string[]> {
  const text = phrases(description), found: Record<string, string[]> = {};
  if (DOUBT.test(text)) return found;
  const add = (part: string, words: string) => { const name = PART_NAMES.get(part)!; found[name] = [...new Set([...(found[name] ?? []), ...basics(hues(words))])].sort(); };
  for (const [, run, part] of text.matchAll(new RegExp(BEFORE, "g"))) add(part, run);
  for (const [said] of text.matchAll(new RegExp(AFTER, "g"))) add(said.split(" ")[1], said);
  return found;
}
type Described = Pick<MatchInput, "description" | "color" | "category">;
/** How many times two items contradict each other in color: once for the item as a whole, and once for each part both sides name. */
export function colorContradictions(a: Described, b: Described): number {
  const left = partColors(a.description), right = partColors(b.description);
  return Number(apart(mainColors(a.color, a.description, a.category), mainColors(b.color, b.description, b.category)))
    + Object.keys(left).filter((part) => part in right && apart(left[part], right[part])).length;
}
/** Another maker, or two contradictions in color. One wrong color can be a slip. These can't, whatever else agrees. */
export const surelyAnother = (a: Described, b: Described) => brandsConflict(a.description, b.description, a.category) || colorContradictions(a, b) > 1;
/** For the test that compares the database's copy. */
export const WORD_LISTS = { kinds: KINDS, extras: EXTRAS, marks: MARKS.split("|"), carried: CARRIED.split("|"), stores: STORES.split("|"), shades: [...SHADES], parts: [...PART_NAMES.keys()], materials: MADE_OF.split("|"), loose: LOOSE.split("|") };
