import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type {
	Equipment,
	Food,
	FoodHit,
	Recipe,
	RecipeMethod,
} from "../contract";
import { RECIPES } from "../recipes/book";
import { CIQUAL, ciqualFood } from "../sources/ciqual";
import {
	type BookFoodRow,
	bookProblems,
	canCookMethod,
	isPorkName,
	methodIngredients,
	portionLines,
	type RecipeFoods,
	recipeCard,
	recipeFoodIds,
	recipeView,
	shownMethod,
} from "./recipes";

const ALL: Equipment[] = ["pan", "pot", "microwave", "oven", "air_fryer"];
const SMALL: Equipment[] = ["pan", "pot", "microwave"];

const hit = (food: Food): FoodHit => ({
	id: food.id,
	source: food.source,
	name: food.name,
	brand: food.brand,
	basis: food.basis,
	kcalPer100: food.per100.kcal,
	proteinPer100: food.per100.protein,
	imageUrl: null,
	complete: food.complete,
	state: food.state,
	lastUse: null,
	origin: "ciqual",
});

const ciqualFoods = new Map(
	CIQUAL.foods.map((r) => {
		const food = ciqualFood(r, "2025-11-03T00:00:00.000Z");
		return [food.id, food] as const;
	}),
);
const lookup: RecipeFoods = (id) => {
	const food = ciqualFoods.get(id);
	return food ? { food, hit: hit(food) } : undefined;
};

const byId = (id: string) => {
	const r = RECIPES.find((x) => x.id === id);
	assert.ok(r, id);
	return r;
};
const method = (r: Recipe, id: string): RecipeMethod => {
	const m = r.methods.find((x) => x.id === id);
	assert.ok(m, `${r.id} ${id}`);
	return m;
};
const near = (a: number, b: number, eps = 1e-6) =>
	assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

/** A small sound recipe to break one rule at a time. */
const base = (): Recipe => ({
	id: "test-poulet",
	name: "Poulet riz",
	meals: ["lunch"],
	servings: 1,
	ingredients: [
		{ foodId: "ciqual:36017", quantity: 200, unit: "g" },
		{ foodId: "ciqual:9100", quantity: 80, unit: "g" },
		{ foodId: "ciqual:17270", quantity: 10, unit: "g" },
	],
	extras: ["Sel"],
	methods: [
		{
			id: "pan",
			label: "À la poêle",
			equipment: ["pan", "pot"],
			prepMinutes: 5,
			cookMinutes: 15,
			steps: ["Cuire le riz.", "Cuire le poulet."],
		},
	],
	protein: "chicken",
	tags: [],
});
const rows: readonly BookFoodRow[] = CIQUAL.foods;
const problemsOf = (r: Recipe) => bookProblems([r], rows);

describe("the recipe book", () => {
	it("every recipe of the real book passes the rules on the real Ciqual file", () => {
		assert.deepEqual(bookProblems(RECIPES, rows), []);
	});

	it("every food of the book loads, and every recipe gives a card", () => {
		for (const id of recipeFoodIds(RECIPES)) assert.ok(lookup(id), id);
		for (const r of RECIPES) assert.ok(recipeCard(r, lookup, ALL), r.id);
	});

	it("three recipes of the book compute to what the table gives, per serving", () => {
		const yassa = recipeCard(byId("poulet-yassa"), lookup, ALL);
		const pie = recipeCard(byId("parmentier-patate-douce"), lookup, ALL);
		const toast = recipeCard(byId("seigle-saumon-fume"), lookup, ALL);
		assert.ok(yassa && pie && toast);
		assert.equal(Math.round(yassa.perServing.kcal), 763);
		assert.equal(Math.round(yassa.perServing.protein), 62);
		assert.equal(Math.round(pie.perServing.kcal), 745);
		assert.equal(Math.round(pie.perServing.protein), 59);
		assert.equal(Math.round(toast.perServing.kcal), 407);
		assert.equal(Math.round(toast.perServing.protein), 27);
	});
});

describe("methods and adjust", () => {
	const r: Recipe = {
		...base(),
		methods: [
			{
				id: "pan",
				label: "À la poêle",
				equipment: ["pan"],
				prepMinutes: 5,
				cookMinutes: 10,
				steps: ["a", "b"],
			},
			{
				id: "air-fryer",
				label: "À l'air fryer",
				equipment: ["air_fryer", "pot"],
				prepMinutes: 5,
				cookMinutes: 18,
				steps: ["a", "b"],
				adjust: [
					{ foodId: "ciqual:17270", quantity: 0, unit: "g" },
					{ foodId: "ciqual:36017", quantity: 250, unit: "g", note: "en dés" },
					{ foodId: "ciqual:20204", quantity: 150, unit: "g" },
				],
			},
		],
	};

	it("adjust replaces the same food in place, removes a 0, adds a new food at the end", () => {
		const list = methodIngredients(r, method(r, "air-fryer"));
		assert.deepEqual(
			list.map((i) => [i.foodId, i.quantity, i.note ?? null]),
			[
				["ciqual:36017", 250, "en dés"],
				["ciqual:9100", 80, null],
				["ciqual:20204", 150, null],
			],
		);
		// no adjust: the base list as it is
		assert.deepEqual(methodIngredients(r, method(r, "pan")), r.ingredients);
	});

	it("a method is cookable when every piece of its equipment is in their kitchen", () => {
		assert.ok(canCookMethod(method(r, "pan"), ["pan"]));
		assert.ok(!canCookMethod(method(r, "air-fryer"), ["air_fryer"]));
		assert.ok(canCookMethod({ equipment: [] }, []));
		assert.equal(shownMethod(r, ["air_fryer", "pot"]).id, "air-fryer");
		assert.equal(shownMethod(r, ALL).id, "pan");
		// nothing fits: the first, the reference
		assert.equal(shownMethod(r, []).id, "pan");
	});

	it("the card follows their equipment: the method shown, its minutes, its nutrients, canCook", () => {
		const all = recipeCard(r, lookup, ALL);
		const fryer = recipeCard(r, lookup, ["air_fryer", "pot"]);
		const none = recipeCard(r, lookup, ["microwave"]);
		assert.ok(all && fryer && none);
		assert.equal(all.methodId, "pan");
		assert.equal(all.minutes, 15);
		assert.equal(fryer.methodId, "air-fryer");
		assert.equal(fryer.minutes, 23);
		assert.deepEqual(fryer.equipment, ["air_fryer", "pot"]);
		assert.ok(all.canCook && fryer.canCook);
		assert.equal(none.canCook, false);
		assert.equal(none.methodId, "pan");
		// pan: 200 g chicken, 80 g rice, 10 g oil; air fryer: 250 g chicken, 80 g rice, 150 g broccoli
		near(all.perServing.kcal, 2 * 110 + 0.8 * 350 + 0.1 * 899);
		near(fryer.perServing.kcal, 2.5 * 110 + 0.8 * 350 + 1.5 * 26.4);
	});

	it("the view has every method with its lines, totals and per serving, and its own canCook", () => {
		const two = { ...r, servings: 2 };
		const v = recipeView(two, lookup, SMALL);
		assert.ok(v);
		assert.deepEqual(
			v.methods.map((m) => [m.id, m.canCook, m.lines.length]),
			[
				["pan", true, 3],
				["air-fryer", false, 3],
			],
		);
		const pan = v.methods[0];
		assert.ok(pan);
		assert.ok(!("adjust" in pan));
		near(pan.perServing.kcal * 2, pan.totals.kcal);
		near(
			pan.totals.protein,
			pan.lines.reduce((s, l) => s + l.nutrients.protein, 0),
		);
		assert.equal(pan.lines[0]?.food.id, "ciqual:36017");
		assert.deepEqual(v.extras, ["Sel"]);
	});

	it("a recipe with a food that cannot be loaded gives no card", () => {
		const gone: RecipeFoods = (id) =>
			id === "ciqual:20204" ? undefined : lookup(id);
		// broccoli is only in the air fryer adjust: the whole recipe is left out
		assert.equal(recipeCard(r, gone, ALL), null);
		assert.equal(recipeView(r, gone, ALL), null);
	});

	it("N portions: quantity × portions ÷ servings, in order, a removed food writes nothing", () => {
		const two = { ...r, servings: 2 };
		assert.deepEqual(
			portionLines(two, method(two, "air-fryer"), 1).map((l) => [
				l.ingredient.foodId,
				l.quantity,
			]),
			[
				["ciqual:36017", 125],
				["ciqual:9100", 40],
				["ciqual:20204", 75],
			],
		);
		assert.deepEqual(
			portionLines(two, method(two, "pan"), 3).map((l) => l.quantity),
			[300, 120, 15],
		);
	});
});

describe("bookProblems", () => {
	it("a sound recipe has no problem", () => {
		assert.deepEqual(problemsOf(base()), []);
	});

	const broken: [string, (r: Recipe) => Recipe, RegExp][] = [
		["id not kebab-case", (r) => ({ ...r, id: "Poulet_Riz" }), /kebab/],
		["servings 0", (r) => ({ ...r, servings: 0 }), /servings/],
		["servings 9", (r) => ({ ...r, servings: 9 }), /servings/],
		["servings 1,5", (r) => ({ ...r, servings: 1.5 }), /servings/],
		["no meal", (r) => ({ ...r, meals: [] }), /no meal/],
		["no method", (r) => ({ ...r, methods: [] }), /no method/],
		[
			"one step with equipment",
			(r) => ({ ...r, methods: [{ ...mOf(r), steps: ["Cuire."] }] }),
			/at least 2 steps/,
		],
		[
			"an empty step",
			(r) => ({ ...r, methods: [{ ...mOf(r), steps: ["Cuire.", " "] }] }),
			/at least 2 steps|empty step/,
		],
		[
			"prep 61",
			(r) => ({ ...r, methods: [{ ...mOf(r), prepMinutes: 61 }] }),
			/prep minutes/,
		],
		[
			"cook 181",
			(r) => ({ ...r, methods: [{ ...mOf(r), cookMinutes: 181 }] }),
			/cook minutes/,
		],
		[
			"unknown equipment",
			(r) => ({
				...r,
				methods: [{ ...mOf(r), equipment: ["wok" as Equipment] }],
			}),
			/unknown equipment wok/,
		],
		[
			"two methods with one id",
			(r) => ({ ...r, methods: [mOf(r), mOf(r)] }),
			/used twice/,
		],
		[
			"no_cook with equipment",
			(r) => ({ ...r, tags: ["no_cook"] }),
			/tagged no_cook/,
		],
		[
			"no equipment without no_cook",
			(r) => ({
				...r,
				methods: [{ ...mOf(r), equipment: [], steps: ["Assembler."] }],
			}),
			/tag it no_cook/,
		],
		[
			"vegetarian chicken",
			(r) => ({ ...r, tags: ["vegetarian"] }),
			/vegetarian/,
		],
		[
			"not a Ciqual id",
			(r) => ({
				...r,
				ingredients: [
					...r.ingredients,
					{ foodId: "off:5013665115717", quantity: 10, unit: "g" },
				],
			}),
			/only uses Ciqual/,
		],
		[
			"unknown code",
			(r) => ({
				...r,
				ingredients: [
					...r.ingredients,
					{ foodId: "ciqual:1", quantity: 10, unit: "g" },
				],
			}),
			/not in the Ciqual data/,
		],
		[
			"in ml",
			(r) => ({
				...r,
				ingredients: [
					...r.ingredients,
					{ foodId: "ciqual:19033", quantity: 100, unit: "ml" },
				],
			}),
			/measured in g, not ml/,
		],
		[
			"quantity 0 in the base list",
			(r) => ({
				...r,
				ingredients: [
					...r.ingredients,
					{ foodId: "ciqual:20034", quantity: 0, unit: "g" },
				],
			}),
			/above 0/,
		],
		[
			"a negative adjust",
			(r) => ({
				...r,
				methods: [
					{
						...mOf(r),
						adjust: [{ foodId: "ciqual:17270", quantity: -5, unit: "g" }],
					},
				],
			}),
			/0 or more/,
		],
		[
			"a food twice",
			(r) => ({
				...r,
				ingredients: [
					...r.ingredients,
					{ foodId: "ciqual:9100", quantity: 10, unit: "g" },
				],
			}),
			/listed twice/,
		],
		[
			"a cooked food",
			(r) => ({
				...r,
				// riz blanc, cuit
				ingredients: [
					...r.ingredients,
					{
						foodId: `ciqual:${codeOf(/^Riz blanc, cuit/)}`,
						quantity: 100,
						unit: "g",
					},
				],
			}),
			/cooked: the book is weighed raw/,
		],
		[
			"an unknown macro",
			(r) => ({
				...r,
				ingredients: [
					...r.ingredients,
					{ foodId: `ciqual:${codeUnknownMacro()}`, quantity: 10, unit: "g" },
				],
			}),
			/a macro is unknown/,
		],
		[
			"alcohol",
			(r) => ({
				...r,
				ingredients: [
					...r.ingredients,
					{ foodId: "ciqual:1006", quantity: 50, unit: "g" },
				],
			}),
			/alcohol/,
		],
		[
			"pork",
			(r) => ({
				...r,
				ingredients: [
					...r.ingredients,
					{ foodId: "ciqual:28501", quantity: 30, unit: "g" },
				],
			}),
			/pork/,
		],
		[
			"pork in an adjust",
			(r) => ({
				...r,
				methods: [
					{
						...mOf(r),
						adjust: [{ foodId: "ciqual:28727", quantity: 20, unit: "g" }],
					},
				],
			}),
			/adjust ciqual:28727 .*pork/,
		],
		[
			"too few kcal",
			(r) => ({
				...r,
				ingredients: [{ foodId: "ciqual:36017", quantity: 100, unit: "g" }],
			}),
			/kcal a serving, must be 150 to 950/,
		],
		[
			"too many kcal",
			(r) => ({
				...r,
				// 250 g of rice instead of 80: about 1,185 kcal
				ingredients: r.ingredients.map((i) =>
					i.foodId === "ciqual:9100" ? { ...i, quantity: 250 } : i,
				),
			}),
			/kcal a serving, must be 150 to 950/,
		],
		[
			"a lunch with too little protein",
			(r) => ({
				...r,
				// 80 g chicken and 100 g rice: 25.7 g of protein
				ingredients: [
					{ foodId: "ciqual:36017", quantity: 80, unit: "g" },
					{ foodId: "ciqual:9100", quantity: 100, unit: "g" },
				],
			}),
			/protein a serving, at least 30|protein per 100 kcal, at least 6/,
		],
		[
			"a breakfast under 5 g of protein per 100 kcal",
			(r) => ({
				...r,
				meals: ["breakfast"],
				ingredients: [
					// 50 g chicken and 100 g rice: 18.7 g for 405 kcal, 4.6 g per 100 kcal
					{ foodId: "ciqual:36017", quantity: 50, unit: "g" },
					{ foodId: "ciqual:9100", quantity: 100, unit: "g" },
				],
			}),
			/protein per 100 kcal, at least 5/,
		],
	];
	for (const [what, make, re] of broken)
		it(`refuses ${what}`, () => {
			const p = problemsOf(make(base()));
			assert.ok(
				p.some((x) => re.test(x)),
				`${what}: ${JSON.stringify(p)}`,
			);
		});

	it("a method without equipment needs one step only", () => {
		const r: Recipe = {
			...base(),
			tags: ["no_cook"],
			methods: [{ ...mOf(base()), equipment: [], steps: ["Assembler."] }],
		};
		assert.deepEqual(problemsOf(r), []);
	});

	it("checks every method's nutrition, adjust applied", () => {
		const r: Recipe = {
			...base(),
			methods: [
				mOf(base()),
				{
					...mOf(base()),
					id: "light",
					adjust: [{ foodId: "ciqual:36017", quantity: 20, unit: "g" }],
				},
			],
		};
		const p = problemsOf(r);
		assert.ok(
			p.some((x) => /method light: .* protein/.test(x)),
			p.join("\n"),
		);
		assert.ok(!p.some((x) => /method pan:/.test(x)), p.join("\n"));
	});

	it("two recipes with one id", () => {
		assert.ok(
			bookProblems([base(), base()], rows).some((x) => /used twice/.test(x)),
		);
	});

	it("a breakfast at 15 g of protein and 5 g per 100 kcal passes, under does not", () => {
		const r: Recipe = {
			...base(),
			meals: ["breakfast"],
			// 100 g chicken (23.4 g, 110 kcal) and 40 g rice (2.8 g, 140 kcal): 26.2 g for 250 kcal
			ingredients: [
				{ foodId: "ciqual:36017", quantity: 100, unit: "g" },
				{ foodId: "ciqual:9100", quantity: 40, unit: "g" },
			],
		};
		assert.deepEqual(problemsOf(r), []);
		// the same at lunch: under 30 g
		assert.ok(
			problemsOf({ ...r, meals: ["lunch"] }).some((x) => /at least 30/.test(x)),
		);
	});
});

describe("isPorkName on real Ciqual names", () => {
	const name = (code: number) => {
		const r = CIQUAL.foods.find((f) => f.code === code);
		assert.ok(r, String(code));
		return r.name;
	};
	const pork = [
		28001, // Porc, épaule crue
		28800, // Jambon cru
		28900, // Jambon cuit, supérieur
		28501, // Lardon nature, cru
		28727, // Filet de bacon
		30300, // Saucisson sec
		30315, // Chorizo
		30304, // Rosette ou fuseau
		8703, // Boudin noir, à cuire
		8500, // Andouille
		28850, // Coppa
		28858, // Pancetta ou poitrine roulée sèche
		30742, // Saucisse de Strasbourg ou knack, à cuire
		30050, // Chair à saucisse crue
		8211, // Pâté ou terrine de campagne
		8206, // Pâté au jambon
		8001, // Rillettes pur porc
		30789, // Mortadelle
		30350, // Salami
		16520, // Saindoux
		11007, // Gélatine, sèche
		30153, // Merguez, boeuf et porc, crue
		25242, // Paëlla (poulet fruit de mer, chorizo, colin)
		25583, // Nem ou pâté impérial, au porc
		40119, // Foie, porc, cru
	];
	const notPork = [
		28964, // Jambon de dinde ou blanc de dinde en tranche
		28963, // Jambon de poulet ou blanc de poulet en tranche
		28965, // Jambon de volaille ou blanc de volaille
		28929, // Dés, allumettes, râpé ou haché de jambon de volaille
		30131, // Saucisse de volaille type knack
		30130, // Saucisse de volaille façon charcutière
		1034, // Saucisse de volaille type knack (contenant du soja)
		20337, // Saucisse végétale au tofu
		1031, // Spécialité végétale type pâté
		8040, // Rillettes de poulet
		8026, // Rillettes de canard
		8081, // Rillettes de saumon
		8316, // Pâté de foie de volaille
		25582, // Nem ou pâté impérial, au poulet
		30152, // Merguez, pur boeuf, crue
		36017, // Poulet, filet sans peau cru
		6250, // Boeuf, steak haché 5% MG cru
		9810, // Pâtes sèches, standard, crues
		23424, // Pâte feuilletée, pur beurre
		31095, // Gelée de groseille
		28860, // Viande des Grisons
		28503, // Bresaola
	];
	for (const code of pork)
		it(`refuses ${code} ${name(code)}`, () =>
			assert.ok(isPorkName(name(code))));
	for (const code of notPork)
		it(`keeps ${code} ${name(code)}`, () => assert.ok(!isPorkName(name(code))));
});

function mOf(r: Recipe): RecipeMethod {
	const m = r.methods[0];
	assert.ok(m);
	return m;
}

function codeOf(re: RegExp): number {
	const r = CIQUAL.foods.find((f) => re.test(f.name) && f.state === "cooked");
	assert.ok(r, String(re));
	return r.code;
}

function codeUnknownMacro(): number {
	const r = CIQUAL.foods.find(
		(f) =>
			f.protein === null &&
			f.kcal !== null &&
			f.state !== "cooked" &&
			(f.alcohol ?? 0) === 0,
	);
	assert.ok(r);
	return r.code;
}
