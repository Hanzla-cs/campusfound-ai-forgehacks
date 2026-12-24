// Invented lost property, written for this suite. None of it is shared with src/features/matching/eval.
// [key, type, public description, color, days ago]
export const inventory = [
  ["herschel", "bags", "Navy Herschel backpack with a laptop sleeve and a broken side buckle", "navy", 2],
  ["duffel", "bags", "Black Nike gym duffel with a shoe compartment", "black", 3],
  ["tote", "bags", "Olive canvas tote with a botanical garden print", "olive", 1],
  ["kanken", "bags", "Grey Fjallraven Kanken with a fox logo and a rainbow pin", "grey", 4],
  ["ti84", "electronics", "TI-84 Plus graphing calculator with a cracked slide cover", "black", 2],
  ["airpods", "electronics", "AirPods Pro charging case with a cartoon frog sticker", "white", 1],
  ["macbook", "electronics", "MacBook Air laptop with a national park sticker on the lid", "silver", 3],
  ["charger", "electronics", "Dell laptop charger with a taped cable", "black", 5],
  ["kindle", "electronics", "Kindle e-reader in a teal fabric cover", "teal", 2],
  ["eagle", "wallets", "Brown bifold wallet with a stitched eagle", "brown", 2],
  ["cards", "wallets", "Slim card holder with an RFID logo", "grey", 6],
  ["toyota", "keys", "Toyota key on a yellow climbing carabiner", "yellow", 1],
  ["whale", "keys", "Three house keys on a small wooden whale keychain", null, 3],
  ["corduroy", "clothing", "Green corduroy jacket with a missing cuff button", "green", 2],
  ["scarf", "clothing", "Grey knitted scarf with tasselled ends", "grey", 1],
  ["hoodie", "clothing", "University rugby hoodie, size medium, with paint on the sleeve", "maroon", 4],
  ["labbook", "stationery", "Organic chemistry lab notebook with a coffee ring on the cover", null, 2],
  ["pens", "stationery", "Set of drafting pens in a metal tin", "silver", 3],
  ["hydro", "bottles", "Steel Hydro Flask bottle with a mountain sticker", "blue", 1],
  ["nalgene", "bottles", "Clear plastic Nalgene bottle with measurement marks", "clear", 2],
  ["tumbler", "bottles", "Pink insulated tumbler with a straw and a dented base", "pink", 3],
  ["umbrella", "other", "Compact umbrella with a curved bamboo handle", "black", 2],
  ["glasses", "other", "Prescription glasses in a hard tortoiseshell case", "brown", 1],
];
// scenario: [type, what the student writes, color or null, days ago, expected key, must be first]
export const lost = {
  M01: ["bags", "Herschel backpack, navy, one side buckle is broken", "navy", 2, "herschel", true],
  M02: ["electronics", "TI-84 calculator for my maths class", null, 2, "ti84"],
  M03: ["bags", "Dark blue rucksack, the clip on the side has snapped off", "dark blue", 2, "herschel"],
  M04: ["electronics", "Wireless earbuds in their white case, there is a little frog on it", "white", 1, "airpods"],
  M05: ["keys", "Car fob attached to a mountaineering clip", null, 1, "toyota"],
  M06: ["bags", "Grey Fjalraven kanken bagpack with rainbow badge", "grey", 4, "kanken"],
  M07: ["bottles", "Blue Hydro Flask with a mountain sticker", "blue", 1, "hydro", true],
  M08: ["clothing", "Gray scarf, knitted, with tassels", "gray", 1, "scarf"],
  M09: ["electronics", "Samsung tablet in a black folding case", "black", 1, null],
};
export const typeOnly = { electronics: "my electronics", bags: "lost my bag", wallets: "wallet", keys: "my keys", clothing: "some clothes", stationery: "stationery item", bottles: "water bottle", other: "something else" };
export const fishing = [["bags", "black bag", "duffel"], ["electronics", "white electronics", "airpods"], ["wallets", "brown wallet", "eagle"]];
export const brands = ["electronics", "Apple MacBook AirPods Samsung Dell HP Sony Kindle Lenovo Bose"];
