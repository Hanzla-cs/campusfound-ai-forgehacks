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

/** The makers a description names for the item itself. Empty when it names none or isn't sure. */
export function brandsIn(description: string, category: CategoryName): string[] {
  const all = ` ${description.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  if (UNSURE.test(all)) return [];
  const text = all.replace(CONTENTS, " ");
  const found = BRANDS.filter(({ kind, alias }) => KINDS[category].includes(kind) && text.includes(` ${alias} `)
    && new RegExp(`(?<! (?:not|not a|not an|like|like a|like an)) ${alias} (?!(?:${EXTRAS}) )`).test(text));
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
/** The basic colors a color field names. Empty when any word in it isn't a plain color, like "floral" or "clear". */
export function colorsIn(color: string | null): string[] {
  const named = colorWords(color ?? "").map((w) => COLOR_BASE[w] ?? "");
  return named.includes("") ? [] : [...new Set(named)].sort();
}
/** Red and navy blue, but not black and navy blue. Unknown colors never conflict. */
export function colorsConflict(a: string | null, b: string | null): boolean {
  const left = colorsIn(a), right = colorsIn(b);
  return left.length > 0 && right.length > 0
    && !left.some((x) => right.some((y) => x === y || NEAR_COLORS.includes(`${x}-${y}`) || NEAR_COLORS.includes(`${y}-${x}`)));
}
/** For the test that compares the database's copy. */
export const WORD_LISTS = { kinds: KINDS, extras: EXTRAS, shades: [...SHADES] };
