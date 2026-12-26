// The ambiguity rule of log_food (resolve.ts): scores, tiers, margin, saved meals
// and units, on plain values (no service).

import assert from "node:assert/strict";
import { test } from "node:test";

import type { FoodHit, Meal } from "#/food/contract";
import { alternatives } from "#/food/synonyms";

import { asked } from "../test-kit.ts";
import { seedFoods, seedSavedMeals } from "./fake-service.ts";
import {
	bareQuantity as bareQuantityOf,
	decide,
	findSavedMeal,
	MATCH,
	mealOf,
	queryAlternatives,
	rateHit,
	resolveQuantity as resolveQuantityOf,
	saysUsual,
	scoreHit,
	usageBonus,
} from "./resolve.ts";

const bareQuantity = asked(bareQuantityOf);
const resolveQuantity = asked(resolveQuantityOf);

/** Each test food its own numbers (60 kcal apart): a near tie stays a question, never "the same
 * numbers" (plainestOf), unless a test sets the values. */
let made = 0;
const hit = (
	id: string,
	name: string,
	state: FoodHit["state"],
	origin: FoodHit["origin"] = "ciqual",
): FoodHit => ({
	id,
	source:
		origin === "mine" ? "custom" : origin.startsWith("off") ? "off" : "ciqual",
	name,
	brand: null,
	basis: "100g",
	kcalPer100: 100 + 60 * (made++ % 10),
	proteinPer100: 10,
	imageUrl: null,
	complete: true,
	state,
	lastUse: null,
	origin,
});

const score = (q: string, h: FoodHit, mode: "raw" | "cooked" = "raw") =>
	scoreHit(queryAlternatives(q), h, mode);
const scored = (q: string, hits: FoodHit[], mode: "raw" | "cooked" = "raw") =>
	hits.map((h) => ({ hit: h, ...rateHit(queryAlternatives(q), h, mode) }));

const filetCru = hit("ciqual:36017", "Poulet, filet, sans peau, cru", "raw");
const filetCuit = hit(
	"ciqual:36018",
	"Poulet, filet, sans peau, grillé/poêlé",
	"cooked",
);
const cuisse = hit("ciqual:36005", "Poulet, cuisse, avec peau, crue", "raw");

test("words: stop words dropped, plurals and accents ignored, a few synonyms", () => {
	assert.deepEqual(queryAlternatives("blanc de poulet"), [
		["blanc", "filet"],
		["poulet"],
	]);
	assert.deepEqual(queryAlternatives("Œufs"), [["oeuf"]]);
	assert.deepEqual(alternatives("blanc de poulet"), [
		"blanc de poulet",
		"poulet filet",
	]);
	assert.deepEqual(alternatives("riz"), ["riz"]);
	assert.deepEqual(alternatives("chicken breast"), [
		"chicken breast",
		"poulet filet",
	]);
});

test("scores: the head of the name counts; the state they do not weigh in subtracts", () => {
	assert.equal(score("blanc de poulet", filetCru), 0.875);
	assert.equal(score("blanc de poulet", filetCuit), 0.775);
	assert.equal(score("poulet", filetCru), 1);
	// "huile d'olive" is the oil, not a sardine in oil nor a blend
	const oil = hit("c:17270", "Huile d'olive vierge extra", null);
	const sardine = hit(
		"c:26040",
		"Sardine, à l'huile d'olive, appertisée, égouttée",
		"drained",
	);
	const mix = hit(
		"c:17701",
		"Huile combinée, mélange d'huile d'olive et de graines",
		null,
	);
	assert.deepEqual(
		decide(scored("huile d'olive", [sardine, mix, oil]), false),
		{
			kind: "found",
			hit: oil,
			how: "ciqual",
		},
	);
	// "banane" is the fruit, before the plantain
	const banane = hit("c:13005", "Banane, chair sans peau, crue", "raw");
	const plantain = hit("c:53100", "Banane plantain, crue", "raw");
	const b = decide(scored("banane", [plantain, banane]), false);
	assert.equal(b.kind === "found" && b.hit.id, "c:13005");
	// "pâtes" is Ciqual's standard version
	const pates = [
		hit("c:9810", "Pâtes sèches, standard, crues", "dry"),
		hit("c:9812", "Pâtes sèches, aux oeufs, crues", "dry"),
		hit("c:9815", "Pâtes sèches, sans gluten, crues", "dry"),
	];
	const p = decide(scored("pâtes", pates), false);
	assert.equal(p.kind === "found" && p.hit.id, "c:9810");
	// the query names a state: no bonus either way, the state word does the work
	assert.ok(
		score("poulet grillé", filetCuit) > score("poulet grillé", filetCru),
	);
	// they weigh cooked: the cooked one comes first
	assert.ok(
		score("blanc de poulet", filetCuit, "cooked") >
			score("blanc de poulet", filetCru, "cooked"),
	);
	// a missing word stays below the bar
	assert.ok(score("poulet curry", filetCru) < MATCH.confident);
	// the exact name wins over a longer one
	const emmental = hit("c:1", "Emmental", null);
	const rape = hit("c:2", "Emmental râpé", null);
	assert.ok(
		score("emmental", emmental) - score("emmental", rape) >= MATCH.margin,
	);
});

test("decide: a clear winner is found, a near tie asks, nothing above the bar asks too", () => {
	assert.deepEqual(
		decide(scored("blanc de poulet", [filetCru, filetCuit]), false),
		{
			kind: "found",
			hit: filetCru,
			how: "ciqual",
		},
	);
	const tie = decide(scored("poulet", [filetCru, cuisse, filetCuit]), false);
	assert.equal(tie.kind, "choose");
	assert.equal(tie.kind === "choose" && tie.candidates.length, 3);
	const weak = decide(scored("poulet curry coco", [filetCru, cuisse]), false);
	assert.equal(weak.kind, "choose");
	assert.deepEqual(decide([], false), { kind: "none" });
});

test("decide: the plain food wins over its premium variants, which one word brings back", () => {
	const plain = hit("ciqual:36017", "Poulet, filet sans peau cru", "raw");
	const bio = hit("ciqual:36039", "Poulet, filet sans peau cru, bio", "raw");
	const rouge = hit(
		"ciqual:36040",
		"Poulet, filet sans peau cru, label rouge",
		"raw",
	);
	const all = [plain, bio, rouge];
	const a = decide(scored("blanc de poulet", all), false);
	assert.equal(a.kind === "found" && a.hit.id, "ciqual:36017");
	const b = decide(scored("filet de poulet bio", all), false);
	assert.equal(b.kind === "found" && b.hit.id, "ciqual:36039");
	const c = decide(scored("poulet label rouge", all), false);
	assert.equal(c.kind === "found" && c.hit.id, "ciqual:36040");
});

test("decide: my foods, then recents, then Ciqual; Open Food Facts only with a brand", () => {
	const mine = hit("custom:p", "Poulet filet cru", "raw", "mine");
	const recent = hit(
		"ciqual:36005",
		"Poulet, cuisse, avec peau, crue",
		"raw",
		"recent",
	);
	// mine answers alone even though Ciqual has a near tie
	const a = decide(scored("poulet", [filetCru, cuisse, mine]), false);
	assert.equal(a.kind === "found" && a.hit.id, "custom:p");
	const b = decide(scored("poulet", [filetCru, cuisse, recent]), false);
	assert.equal(b.kind === "found" && b.hit.id, "ciqual:36005");
	const off = hit("off:1", "Poulet rôti", null, "off_cache");
	assert.equal(decide(scored("poulet roti", [off]), false).kind, "none");
	assert.equal(decide(scored("poulet roti", [off]), true).kind, "found");
});

test("saved meals: by id, code, name, or the meal they are for", () => {
	const meals = seedSavedMeals(seedFoods());
	const found = (q: string, strict = false) => {
		const d = findSavedMeal(meals, q, strict);
		return d.kind === "found" ? d.meal.id : d.kind;
	};
	assert.equal(found("meal-c2"), "meal-c2");
	assert.equal(found("C2"), "meal-c2");
	assert.equal(found("riz sauté au poulet"), "meal-c2");
	// a code alone wins at once: the plain A1 over its variant "A1 sans lait"; "G" is the toast
	assert.equal(found("A1"), "meal-a1");
	assert.equal(found("a1", true), "meal-a1");
	assert.equal(found("G"), "meal-g");
	assert.equal(found("G", true), "meal-g");
	assert.equal(found("A1 sans lait"), "meal-a1sl");
	// "C" alone is no code of a meal: C1 and C2 both start with it
	assert.equal(found("C"), "choose");
	// a fresh account (no use yet): the order of the list, A1 first
	assert.equal(found("petit déj habituel"), "meal-a1");
	assert.equal(found("brunch"), "none");
	// a food query only takes a close name: "poulet" is a food, not C2
	assert.equal(found("poulet", true), "none");
	assert.equal(mealOf("mon petit déj habituel"), "breakfast");
	assert.equal(mealOf("le dîner E1"), "dinner");
});

test("units: g, kg, a named portion, the food as a unit, oil and drinks converted and said", () => {
	const foods = seedFoods();
	const get = (id: string) => {
		const f = foods.find((x) => x.id === id);
		assert.ok(f, id);
		return f;
	};
	const speak = (f: { name: string }) => f.name;
	const oil = get("ciqual:17270");
	const banana = get("ciqual:13005");
	const milk = get("ciqual:19033");
	assert.deepEqual(resolveQuantity(oil, 10, "g", speak), {
		quantity: 10,
		unit: "g",
		servingId: null,
		note: null,
	});
	assert.equal(resolveQuantity(oil, 1, "c. à soupe", speak).servingId, "tbsp");
	assert.equal(
		resolveQuantity(oil, 2, "cuillères à café", speak).servingId,
		"tsp",
	);
	assert.equal(resolveQuantity(banana, 1, "banane", speak).servingId, "piece");
	assert.equal(resolveQuantity(banana, 0.2, "kg", speak).quantity, 200);
	assert.equal(resolveQuantity(milk, 25, "cl", speak).quantity, 250);
	assert.equal(
		resolveQuantity(milk, 200, "g", speak).note,
		"200 g counted as 200 ml (1 g = 1 ml)",
	);
	assert.equal(resolveQuantity(milk, 1, "bol", speak).servingId, "bowl");
	assert.throws(
		() => resolveQuantity(banana, 1, "slice", speak),
		/"slice" is not a unit of Banane/,
	);
	const liquidOil = { ...oil, basis: "100ml" as const };
	// g stays g on a 100 ml food (the engine reads it through the density), and is said
	assert.deepEqual(resolveQuantity(liquidOil, 9.2, "g", speak), {
		quantity: 9.2,
		unit: "g",
		servingId: null,
		note: "9.2 g counted as 10 ml (0.92 g per ml)",
	});
});

test("'riz' is Riz blanc, cru; a colour is not a premium variant", () => {
	const hits = [
		hit("ciqual:9120", "Riz rouge, cru", "dry"),
		hit("ciqual:9101", "Riz complet, cru", "dry"),
		hit("ciqual:9100", "Riz blanc, cru", "dry"),
		hit("ciqual:9104", "Riz blanc, cuit, sans sel ajouté", "cooked"),
	];
	const d = decide(scored("riz", hits), false);
	assert.equal(d.kind === "found" && d.hit.id, "ciqual:9100");
	// said, the colour wins
	const red = decide(scored("riz rouge", hits), false);
	assert.equal(red.kind === "found" && red.hit.id, "ciqual:9120");
});

test("inside a tier, their use counts: 28 logs beat one accidental log", () => {
	const used = (h: FoodHit, count: number): FoodHit => ({
		...h,
		lastUse: {
			quantity: 300,
			unit: "g",
			servingId: null,
			at: "2026-11-20T08:00:00.000Z",
			count,
		},
	});
	const ciqual = used(
		hit("ciqual:19590", "Faisselle nature, 3 % MG", null, "recent"),
		1,
	);
	const rians = used(
		{
			...hit("off:1", "Faisselle 4%", null, "recent"),
			brand: "Rians",
		},
		28,
	);
	const d = decide(scored("faisselle", [ciqual, rians]), false);
	assert.equal(d.kind === "found" && d.hit.id, "off:1");
	assert.ok(usageBonus(rians) - usageBonus(ciqual) >= MATCH.margin);
	// use orders, it never makes a weak match confident
	const weak = used(hit("ciqual:1", "Fromage, comté", null, "recent"), 50);
	assert.equal(decide(scored("faisselle", [weak]), false).kind, "choose");
});

test("synonyms: 'cuit' finds grillé, poêlé, rôti; 'blanc de poulet' the raw fillet", () => {
	const r = rateHit(queryAlternatives("poulet cuit"), filetCuit, "raw");
	assert.equal(r.allWords, true);
	const d = decide(
		scored("blanc de poulet", [filetCru, filetCuit, cuisse]),
		false,
	);
	assert.equal(d.kind === "found" && d.hit.id, "ciqual:36017");
	const beef = hit("custom:b", "Boeuf haché 10 % MG", "raw", "mine");
	assert.equal(decide(scored("steak haché", [beef]), false).kind, "found");
	const tortilla = hit("custom:t", "Tortilla de blé", null, "mine");
	assert.equal(decide(scored("wrap", [tortilla]), false).kind, "found");
});

test("a meal-only phrase takes the saved meal they log most, when it leads twice over", () => {
	const meals = seedSavedMeals(seedFoods());
	const pick = (
		q: string,
		uses: [string, number][],
		now: Meal | null = null,
	) => {
		const d = findSavedMeal(meals, q, false, { uses: new Map(uses), now });
		return d.kind === "found" ? d.meal.id : d.kind;
	};
	assert.equal(
		pick("mon petit déj habituel", [
			["meal-a1", 28],
			["meal-a1sl", 3],
		]),
		"meal-a1",
	);
	assert.equal(
		pick("mon petit déj habituel", [
			["meal-a1", 2],
			["meal-a1sl", 0],
		]),
		"meal-a1",
	);
	assert.equal(
		pick("mon petit déj habituel", [
			["meal-a1", 3],
			["meal-a1sl", 2],
		]),
		"choose",
	);
	// a tie, a fresh account included: the order of the list, A1 first
	assert.equal(pick("mon petit déj habituel", []), "meal-a1");
	assert.equal(
		pick("mon petit déj habituel", [
			["meal-a1", 2],
			["meal-a1sl", 2],
		]),
		"meal-a1",
	);
	assert.equal(pick("comme d'hab", [["meal-a1", 5]], "breakfast"), "meal-a1");
	assert.equal(pick("comme d'hab", [["meal-a1", 5]]), "none");
	assert.equal(saysUsual("as usual"), true);
	assert.equal(saysUsual("poulet"), false);
});

test("a bare small number counts the piece or default portion, else null", () => {
	const foods = seedFoods();
	const banana = foods.find((f) => f.id === "ciqual:13005");
	const rice = foods.find((f) => f.id === "ciqual:9100");
	assert.ok(banana && rice);
	assert.deepEqual(bareQuantity(banana, 1), {
		quantity: 1,
		unit: "serving",
		servingId: "piece",
		note: "1 with no unit counted as 1 × 1 banana (90 g)",
	});
	assert.equal(bareQuantity(rice, 2), null);
	assert.equal(bareQuantity(rice, 70)?.unit, "g");
	assert.equal(bareQuantity(banana, 120)?.unit, "g");
});

test("a product name is all head: 'frites surgelées' finds their Tout Croustillant, not three Ciqual frites", () => {
	const their = {
		...hit("off:2", "Tout Croustillant, frites surgelées", "frozen", "mine"),
		source: "off" as const,
	};
	const ciqual = [
		hit(
			"ciqual:4011",
			"Frites de pommes de terre, surgelées, préfrites, pour cuisson au four",
			"frozen",
		),
		hit(
			"ciqual:4012",
			"Frites de pommes de terre, surgelées, préfrites, pour cuisson en friteuse",
			"frozen",
		),
	];
	const d = decide(scored("frites surgelées", [their, ...ciqual]), false);
	assert.equal(d.kind === "found" && d.hit.id, "off:2");
	// "frites" alone is a word of its name, neither its first nor half of it: their own food is not
	// decisive on it (their own words for it, "frites", are: findFood rates them as a name)
	const one = decide(scored("frites", [their, ...ciqual]), false);
	assert.equal(one.kind, "choose");
	assert.equal(one.kind === "choose" && one.candidates[0]?.id, "off:2");
});

test("no tier sure: their own foods are offered first", () => {
	const their = {
		...hit("off:3000000000021", "Tout croustillant", "frozen", "mine"),
		source: "off" as const,
	};
	const fries = hit(
		"ciqual:4044",
		"Frites de pommes de terre, surgelées, préfrites, pour cuisson au four",
		"frozen",
	);
	const fries2 = hit(
		"ciqual:4046",
		"Frites de pommes de terre, surgelées, préfrites, pour cuisson en friteuse",
		"frozen",
	);
	const d = decide(scored("frites", [fries, fries2, their]), false);
	assert.equal(d.kind, "choose");
	assert.equal(d.kind === "choose" && d.candidates[0]?.id, "off:3000000000021");
});

test("'baguette' is white bread; a match inside parentheses or off the head noun is never sure", () => {
	assert.deepEqual(alternatives("baguette").slice(0, 3), [
		"baguette",
		"pain blanc",
		"pain de tradition",
	]);
	assert.ok(alternatives("2 baguettes").includes("2 pain blanc"));
	const blanc = hit(
		"ciqual:7001",
		"Pain blanc (par ex. : baguette, boule…)",
		null,
	);
	const sansSel = hit("ciqual:7160", "Pain blanc, sans sel ajouté", null);
	const tradition = hit(
		"ciqual:7007",
		"Pain de tradition française (par ex. : baguette, boule…)",
		null,
	);
	const sandwich = hit(
		"ciqual:25400",
		"Sandwich baguette (aliment moyen)",
		null,
	);
	const kebab = hit(
		"ciqual:25429",
		"Sandwich grec ou kebab, baguette, crudités",
		null,
	);
	const q = queryAlternatives("baguette");
	// "Sandwich" is the food: "baguette" is only its second word
	assert.equal(rateHit(q, sandwich, "raw").allWords, false);
	assert.equal(rateHit(q, kebab, "raw").allWords, false);
	// a word found only inside parentheses counts half and is never sure
	const boule = rateHit(queryAlternatives("boule"), blanc, "raw");
	assert.equal(boule.allWords, false);
	assert.ok(boule.score < MATCH.confident, String(boule.score));
	const d = decide(
		scored("baguette", [sandwich, kebab, sansSel, tradition, blanc]),
		false,
	);
	assert.equal(
		d.kind === "found" && d.hit.id,
		"ciqual:7001",
		JSON.stringify(d),
	);
	// a product keeps its whole name as head: no head noun rule
	const wrap = { ...hit("custom:w", "Wrap complet", null, "mine") };
	assert.equal(rateHit(queryAlternatives("wrap"), wrap, "raw").allWords, true);
});

test("the same food twice (same name, brand, values) counts once and is found", () => {
	const a = hit("custom:1", "Skyr nature", null, "mine");
	const b = {
		...hit("custom:2", "Skyr nature", null, "mine"),
		kcalPer100: a.kcalPer100,
	};
	const d = decide(scored("skyr", [a, b]), false);
	assert.equal(d.kind, "found");
	// different values are two foods: they choose
	const c = { ...b, kcalPer100: (a.kcalPer100 ?? 0) + 20 };
	assert.equal(decide(scored("skyr", [a, c]), false).kind, "choose");
});

test("a slice is the food's one small portion, else its weight is asked", () => {
	const speak = (f: { name: string }) => f.name;
	const dinde = {
		name: "Blanc de dinde, tranches",
		basis: "100g" as const,
		per100: seedFoods()[0]?.per100 as never,
		servings: [{ id: "custom:1", label: "1 portion (30 g)", amount: 30 }],
		defaultServingId: null,
		source: "custom" as const,
	};
	assert.deepEqual(resolveQuantity(dinde, 2, "tranches", speak), {
		quantity: 2,
		unit: "serving",
		servingId: "custom:1",
		note: null,
	});
	assert.equal(resolveQuantity(dinde, 1, "slice", speak).servingId, "custom:1");
	assert.throws(
		() => resolveQuantity({ ...dinde, servings: [] }, 2, "tranches", speak),
		/How many grams per slice of Blanc de dinde, tranches\? Ask them, then call again in g\.$/,
	);
	// two small portions: which one is not guessed, the portions are listed
	const two = {
		...dinde,
		servings: [
			{ id: "a", label: "1 fine (15 g)", amount: 15 },
			{ id: "b", label: "1 épaisse (40 g)", amount: 40 },
		],
	};
	assert.throws(
		() => resolveQuantity(two, 2, "tranches", speak),
		/is not a unit of .*one of its portions/,
	);
});

test("ml of oil on a food weighed in grams goes through its density", () => {
	const speak = (f: { name: string }) => f.name;
	const oil = seedFoods().find((f) => f.id === "ciqual:17270");
	assert.ok(oil);
	assert.deepEqual(resolveQuantity(oil, 15, "ml", speak), {
		quantity: 13.8,
		unit: "g",
		servingId: null,
		note: "15 ml counted as 13.8 g (0.92 g per ml)",
	});
	const fromage = seedFoods().find((f) => f.id === "custom:faisselle");
	assert.ok(fromage);
	assert.equal(
		resolveQuantity(fromage, 100, "ml", speak).note,
		"100 ml counted as 100 g (1 ml = 1 g)",
	);
});
