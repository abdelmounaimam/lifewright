// The food most people mean by a word said alone: "banana" is the raw fruit, not the plantain nor the
// dried one; "egg" is a whole egg. A log that already knows someone (their foods, what they ate lately)
// comes first; this list is for the first weeks, and for what they rarely eat. The search puts the food
// first, and the tools log it without a question, its full name said back.
//
// Only words that leave no real doubt: "cheese" or "minced beef" stay a question. English and French, as in
// the table of Ciqual (src/food/data).

import { normalise } from "./text";

/** Ciqual's code, the words, and the code of the cooked food for who weighs their food cooked. */
const EVERYDAY: [code: number, words: string, cooked?: number][] = [
	// fruit
	[13005, "banana, banane"],
	[13039, "apple, pomme"],
	[13034, "orange"],
	[13037, "pear, poire"],
	[13043, "peach, peche"],
	[13395, "grape, raisin"],
	[13025, "mango, mangue"],
	[13021, "kiwi"],
	[13002, "pineapple, ananas"],
	[13014, "strawberry, strawberries, fraise"],
	[13015, "raspberry, raspberries, framboise"],
	[13028, "blueberry, blueberries, myrtille"],
	[13004, "avocado, avocat"],
	// vegetables
	[20034, "onion, oignon"],
	[20385, "tomato, tomatoes, tomate"],
	[20009, "carrot, carotte"],
	[20019, "cucumber, concombre"],
	[20020, "courgette, zucchini"],
	[20053, "aubergine, eggplant"],
	[20057, "broccoli, brocoli"],
	[20016, "cauliflower, chou fleur"],
	[20059, "spinach, epinard"],
	[20010, "mushroom, champignon"],
	[20031, "lettuce, laitue"],
	[20061, "green bean, haricot vert"],
	[20072, "pea, green pea, petit pois"],
	[11000, "garlic, ail"],
	[4008, "potato, potatoes, pomme de terre", 4003],
	[4101, "sweet potato, sweet potatoes, patate douce", 4102],
	// grains and pulses
	[9100, "rice, white rice, riz, riz blanc", 9104],
	[9810, "pasta, spaghetti, pate", 9811],
	[9681, "couscous, semoule", 9683],
	[9340, "quinoa", 9341],
	[32140, "oat, porridge oat, rolled oat, oatmeal, flocon d avoine, avoine"],
	[20359, "lentil, lentille", 20360],
	[20516, "chickpea, chick pea, pois chiche", 20507],
	[20525, "kidney bean, red kidney bean, haricot rouge"],
	[7000, "bread, pain"],
	// meat, fish, eggs
	[22000, "egg, oeuf"],
	[
		36017,
		"chicken breast, chicken fillet, blanc de poulet, filet de poulet",
		36018,
	],
	[36304, "turkey breast, escalope de dinde"],
	[28900, "ham, cooked ham, jambon blanc, jambon"],
	[26036, "salmon, saumon", 26038],
	[26043, "cod, cabillaud", 26023],
	[10021, "prawn, shrimp, crevette", 10007],
	// dairy and the rest
	[19033, "milk, semi skimmed milk, lait, lait demi ecreme"],
	[19016, "whole milk, lait entier"],
	[16400, "butter, beurre"],
	[19593, "yogurt, yoghurt, plain yogurt, yaourt, yaourt nature"],
	[19860, "greek yogurt, greek yoghurt, yaourt grec, yaourt a la grecque"],
	[12726, "cheddar"],
	[19590, "mozzarella"],
	[17270, "olive oil, huile d olive"],
	[17440, "sunflower oil, huile de tournesol"],
	[31016, "sugar, white sugar, sucre"],
	[31008, "honey, miel"],
	[15000, "almond, amande"],
	[15005, "walnut, noix"],
	[15202, "peanut butter, beurre de cacahuete"],
	[11054, "mayonnaise, mayo"],
	[11008, "ketchup"],
	[18004, "coffee, black coffee, cafe"],
	[5001, "beer, biere"],
];

/** "Bananas" and "banana", "Huile d’olive" and "huile d olive", are one word. */
const keyOf = (words: string) =>
	normalise(words)
		.split(" ")
		.filter(Boolean)
		.map((w) => (w.length > 3 && /[sx]$/.test(w) ? w.slice(0, -1) : w))
		.join(" ");

const BY_WORDS = new Map(
	EVERYDAY.flatMap(([code, words, cooked]) =>
		words.split(",").map((w) => [keyOf(w), { code, cooked }] as const),
	),
);

/** The id of the food everyone means by these words, null when they say more, less or something else. */
export function everydayFood(
	query: string,
	weighMode: "raw" | "cooked" = "raw",
): string | null {
	const food = BY_WORDS.get(keyOf(query));
	if (!food) return null;
	return `ciqual:${(weighMode === "cooked" && food.cooked) || food.code}`;
}

/** Every id of the list, for the test that each one is a food of the table with its values. */
export const EVERYDAY_IDS: readonly string[] = EVERYDAY.flatMap(
	([code, , cooked]) => (cooked ? [code, cooked] : [code]),
).map((c) => `ciqual:${c}`);
