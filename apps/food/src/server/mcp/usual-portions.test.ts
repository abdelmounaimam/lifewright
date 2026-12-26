// The tools on the fake log and plain values: a back dated weigh-in says today's trend, saved meals of
// different meals each go to their own, carbs and fat of a quick add typed without them are unknown, the
// 7 day count with an unfinished today, usual portions of common foods.

import assert from "node:assert/strict";
import { test } from "node:test";

import { addDays } from "@lifewright/app/dates";

import type { Entry, Food, FoodHit, WeightEntry } from "#/food/contract";

import { asked, on, sp } from "./test-kit.ts";
import { seedEntry } from "./tools/fake-service.ts";
import { carbsFatUnknown, entryJson } from "./tools/present.ts";
import {
	bareQuantity as bareQuantityOf,
	type Candidate,
	decide,
	queryAlternatives,
	rateHit,
	resolveQuantity as resolveQuantityOf,
	sameBase,
	sameNumbers,
} from "./tools/resolve.ts";

const bareQuantity = asked(bareQuantityOf);
const resolveQuantity = asked(resolveQuantityOf);

const TODAY = "2026-11-21";
const NIGHT = "2026-11-21T21:00:00+01:00";

test("a back dated weigh-in says today's trend and rate, the ones get_summary says", async () => {
	// a slow loss over two weeks, every day but 4 days ago
	const weights: WeightEntry[] = [];
	for (let i = 14; i >= 0; i--) {
		if (i === 4) continue;
		const day = addDays(TODAY, -i);
		weights.push({
			day,
			kg: 66 - (14 - i) * 0.1,
			createdAt: `${day}T07:00:00Z`,
		});
	}
	const c = await on({ weights });
	try {
		const r = await c.call("log_weight", { kg: 65, date: addDays(TODAY, -4) });
		const j = c.json(r);
		assert.equal(j.status, "logged", r.out[0]);
		const s = c.json(await c.call("get_summary"));
		assert.equal(j.trend_kg, s.weight.trend_kg);
		assert.equal(j.rate_per_week_kg, s.weight.rate_per_week_kg);
		assert.match(
			r.out[0] ?? "",
			new RegExp(`Trend ${String(s.weight.trend_kg).replace(".", "\\.")} kg`),
		);
	} finally {
		await c.close();
	}
});

test("'mon petit déj habituel et E1' at 21 h: A1 at breakfast, E1 at dinner, said so", async () => {
	const c = await on({}, NIGHT);
	try {
		const r = await c.call("log_food", {
			items: [{ saved_meal: "mon petit déj habituel" }, { saved_meal: "E1" }],
		});
		const j = c.json(r);
		assert.equal(j.status, "logged", r.out[0]);
		assert.equal(j.meals_split, true);
		type Line = { saved_meal_id: string; meal: string };
		const a1 = j.logged.filter((e: Line) => e.saved_meal_id === "meal-a1");
		const d1 = j.logged.filter((e: Line) => e.saved_meal_id === "meal-e1");
		assert.ok(a1.length && a1.every((e: Line) => e.meal === "breakfast"));
		assert.ok(d1.length && d1.every((e: Line) => e.meal === "dinner"));
		assert.deepEqual(
			j.recognised.map((x: { meal: string }) => x.meal),
			["breakfast", "dinner"],
		);
		assert.match(
			r.out[0] ?? "",
			/^Logged A1 Faisselle, banane, lait \(3 lines\) at breakfast and E1 Poulet riz \(2 lines\) at dinner: .*Each saved meal or recipe went to its own meal/,
		);
	} finally {
		await c.close();
	}
});

test("saved meals that agree, or a meal said, keep every item together", async () => {
	const c = await on({}, NIGHT);
	try {
		// E1 with oil: all dinner (agreed)
		const agreed = c.json(
			await c.call("log_food", {
				items: [
					{ saved_meal: "E1" },
					{ query: "huile", quantity: 10, unit: "g" },
				],
			}),
		);
		assert.equal(agreed.meals_split, false);
		assert.ok(agreed.logged.every((e: Entry) => e.meal === "dinner"));
		// a meal said wins over both
		const said = c.json(
			await c.call("log_food", {
				items: [{ saved_meal: "A1" }, { saved_meal: "E1" }],
				meal: "lunch",
			}),
		);
		assert.equal(said.meals_split, false);
		assert.ok(said.logged.every((e: Entry) => e.meal === "lunch"));
		// split: another item goes to the clock's meal (21 h: dinner)
		const mixed = c.json(
			await c.call("log_food", {
				items: [
					{ saved_meal: "A1" },
					{ saved_meal: "C2" },
					{ quick_add: { label: "Pomme", kcal: 80 } },
				],
			}),
		);
		assert.equal(mixed.meals_split, true);
		assert.deepEqual(
			mixed.recognised.map((x: { meal?: string }) => x.meal ?? null),
			["breakfast", "lunch", null],
		);
		assert.equal(mixed.logged.at(-1).meal, "dinner");
	} finally {
		await c.close();
	}
});

test("a quick add without carbs and fat answers them as null, never 0", async () => {
	const c = await on();
	try {
		const r = await c.call("log_food", {
			items: [{ quick_add: { label: "Kebab", kcal: 900, estimated: true } }],
			meal: "dinner",
		});
		const e = c.json(r).logged[0];
		assert.deepEqual(c.json(r).total, {
			kcal: 900,
			protein_g: null,
			carbs_g: null,
			fat_g: null,
			fiber_g: null,
		});
		assert.equal(e.carbs_g, null);
		assert.equal(e.fat_g, null);
		assert.equal(e.carbs_fat_unknown, true);
		assert.equal(e.protein_g, null);
		const typed = c.json(
			await c.call("log_food", {
				items: [
					{
						quick_add: {
							label: "Bowl",
							kcal: 600,
							protein: 30,
							carbs: 70,
							fat: 20,
						},
					},
				],
				meal: "lunch",
			}),
		).logged[0];
		assert.equal(typed.carbs_g, 70);
		assert.equal(typed.fat_g, 20);
		assert.equal(typed.carbs_fat_unknown, false);
	} finally {
		await c.close();
	}
});

test("a row written before the flag: a quick add with 0 g of both is unknown; the flag wins", () => {
	const quick = {
		...seedEntry(),
		source: "quick" as const,
		foodId: null,
		nutrients: { ...seedEntry().nutrients, carbs: 0, fat: 0 },
	};
	assert.equal(carbsFatUnknown(quick), true);
	assert.equal(entryJson(quick).carbs_g, null);
	assert.equal(carbsFatUnknown({ ...quick, carbsFatUnknown: false }), false);
	assert.equal(entryJson({ ...quick, carbsFatUnknown: false }).carbs_g, 0);
	// a food line with 0 g is known (black coffee)
	assert.equal(
		carbsFatUnknown({ ...seedEntry(), nutrients: { ...quick.nutrients } }),
		false,
	);
});

/** A quick add on `day` at `meal`. */
const quick = (
	day: string,
	meal: Entry["meal"],
	kcal: number,
	macros: { carbs?: number; fat?: number } = { carbs: 100, fat: 40 },
	known = true,
): Entry => ({
	...seedEntry(day),
	id: `q-${day}-${meal}`,
	meal,
	foodId: null,
	name: "Repas",
	source: "quick",
	state: null,
	unit: "serving",
	quantity: 1,
	amount: null,
	basis: null,
	nutrients: {
		kcal,
		protein: 80,
		carbs: macros.carbs ?? 0,
		fat: macros.fat ?? 0,
		fiber: null,
		sugars: null,
		satFat: null,
		salt: null,
	},
	...(known ? {} : { carbsFatUnknown: true }),
});

test("averages say how many days carbs and fat cover when a quick add lacks them", async () => {
	const entries: Entry[] = [];
	for (let i = 1; i <= 7; i++) {
		const day = addDays(TODAY, -i);
		entries.push(quick(day, "lunch", 1200), quick(day, "dinner", 1200));
	}
	// 2 days ago: dinner was a kebab without carbs and fat
	entries.splice(
		entries.findIndex((e) => e.id === `q-${addDays(TODAY, -2)}-dinner`),
		1,
		quick(addDays(TODAY, -2), "dinner", 1200, {}, false),
	);
	const c = await on({ entries });
	try {
		const a = c.json(await c.call("get_summary")).average;
		assert.equal(a.carbs_fat_days, 6);
		assert.equal(a.carbs_g, 200);
		assert.equal(a.fat_g, 80);
		assert.match(
			a.carbs_fat_note,
			/^carbs and fat averaged over 6 of 7 complete days: 1 day has a quick add without them$/,
		);
	} finally {
		await c.close();
	}
	const all = await on({
		entries: entries.map((e) => ({
			...e,
			carbsFatUnknown: false,
			nutrients: { ...e.nutrients, carbs: 100, fat: 40 },
		})),
	});
	try {
		const a = all.json(await all.call("get_summary")).average;
		assert.equal(a.carbs_fat_days, 7);
		assert.equal(a.carbs_fat_note, undefined);
	} finally {
		await all.close();
	}
});

test("logging every day, an unfinished today: 7 of 7 complete days in get_summary", async () => {
	const entries: Entry[] = [];
	for (let i = 1; i <= 8; i++) {
		const day = addDays(TODAY, -i);
		entries.push(quick(day, "lunch", 1200), quick(day, "dinner", 1200));
	}
	entries.push(quick(TODAY, "breakfast", 600), quick(TODAY, "lunch", 900));
	const c = await on({ entries });
	try {
		const r = await c.call("get_summary");
		const j = c.json(r);
		assert.equal(j.complete_days, 7);
		assert.match(
			r.out[0] ?? "",
			/^Last 7 days to Fri 20 Nov: 2,400 kcal and 160 g protein a day on 7 complete days\./,
		);
		// the days listed still end today, which does not count
		assert.equal(j.days.at(-1).date, TODAY);
		assert.equal(j.days.at(-1).counts_in_averages, false);
	} finally {
		await c.close();
	}
});

const per100 = (kcal: number, protein: number) => ({ kcal, protein });
const hit = (
	id: string,
	name: string,
	kcal: number,
	protein: number,
	state: FoodHit["state"] = null,
): FoodHit => ({
	id,
	source: "ciqual",
	name,
	brand: null,
	basis: "100g",
	kcalPer100: per100(kcal, protein).kcal,
	proteinPer100: protein,
	imageUrl: null,
	complete: true,
	state,
	lastUse: null,
	origin: "ciqual",
});
const scored = (q: string, hits: FoodHit[]): Candidate[] =>
	hits.map((h, pos) => ({
		hit: h,
		pos,
		...rateHit(queryAlternatives(q), h, "raw"),
	}));

test("'thé' is never the stop word 'the'", () => {
	assert.deepEqual(
		queryAlternatives("thé sans sucre").map((a) => a[0]),
		["the", "san", "sucre"],
	);
});

test("drinks near zero give the same numbers; foods of the same base within 10%", () => {
	const coffees = [
		hit(
			"ciqual:18001",
			"Café, non instantané, sans sucres ajoutés, prêt à boire",
			6.5,
			0.3,
		),
		hit(
			"ciqual:18002",
			"Café, instantané, sans sucres ajoutés, prêt à boire",
			1.6,
			0.1,
		),
	];
	assert.ok(sameNumbers(coffees));
	const rice = [
		hit("ciqual:9100", "Riz blanc, cuit, sans sel ajouté", 155, 2.9, "cooked"),
		hit(
			"ciqual:9101",
			"Riz blanc étuvé, cuit, sans sel ajouté",
			146,
			3.1,
			"cooked",
		),
		hit(
			"ciqual:9102",
			"Riz basmati, cuit, sans sel ajouté",
			148,
			3.2,
			"cooked",
		),
	];
	assert.ok(sameBase(rice));
	assert.equal(sameNumbers(rice), false);
	assert.ok(sameNumbers(rice, 0.1));
	// another state, or another base, is not the same base
	assert.equal(
		sameBase([
			rice[0] as FoodHit,
			hit("ciqual:9103", "Riz blanc, cru", 350, 7, "raw"),
		]),
		false,
	);
	assert.equal(
		sameBase([
			rice[0] as FoodHit,
			hit("ciqual:9104", "Pâtes, cuites", 150, 5, "cooked"),
		]),
		false,
	);
	const d = decide(scored("riz cuit", rice), false);
	assert.equal(d.kind === "found" && d.hit.id, "ciqual:9100");
	assert.ok(d.kind === "found" && (d.close?.length ?? 0) >= 1);
});

test("the plain tea before the flavoured drink, the brewed coffee as the plainest", () => {
	const teas = [
		hit(
			"ciqual:18100",
			"Boisson au thé, aromatisée, sans précision sur la teneur en sucre",
			1,
			0,
		),
		hit("ciqual:18101", "Thé infusé, sans sucres ajoutés", 0.2, 0.1),
		hit("ciqual:18102", "Thé noir, infusé, sans sucres ajoutés", 1, 0.1),
	];
	const d = decide(scored("thé sans sucre", teas), false);
	assert.equal(d.kind === "found" && d.hit.id, "ciqual:18101");
	const flavoured = rateHit(
		queryAlternatives("thé"),
		teas[0] as FoodHit,
		"raw",
	);
	const plain = rateHit(queryAlternatives("thé"), teas[1] as FoodHit, "raw");
	assert.ok(plain.score > flavoured.score);
	const coffees = [
		hit(
			"ciqual:18002",
			"Café, instantané, sans sucres ajoutés, prêt à boire",
			1.6,
			0.1,
		),
		hit(
			"ciqual:18001",
			"Café, non instantané, sans sucres ajoutés, prêt à boire",
			6.5,
			0.3,
		),
		hit(
			"ciqual:18003",
			"Café décaféiné, instantané, sans sucres ajoutés, prêt à boire",
			2,
			0.1,
		),
	];
	const c = decide(scored("café sans sucre", coffees), false);
	assert.equal(c.kind === "found" && c.hit.id, "ciqual:18001");
	// "non" negates: "instantané" does not find the brewed coffee
	const inst = rateHit(
		queryAlternatives("café instantané"),
		coffees[1] as FoodHit,
		"raw",
	);
	assert.equal(inst.allWords, false);
});

test("'baguette' never decides on their own 'Pain complet' (a broader name)", () => {
	const mine: FoodHit = {
		...hit(
			"ciqual:7110",
			"Pain complet ou intégral (à la farine T150)",
			234,
			8.7,
		),
		origin: "mine",
		aka: "Pain complet",
	};
	const r = rateHit(
		queryAlternatives("baguette"),
		{ ...mine, name: "Pain complet", source: "custom" },
		"raw",
	);
	assert.equal(r.broad, true);
	const d = decide(
		[
			{ hit: mine, pos: 0, ...r },
			...scored("baguette", [
				hit("ciqual:7001", "Pain blanc (par ex. : baguette, boule…)", 287, 8.2),
			]).map((c) => ({ ...c, pos: 1 })),
		],
		false,
	);
	assert.notEqual(d.kind === "found" && d.hit.id, "ciqual:7110");
});

const food = (id: string, name: string, servings: Food["servings"] = []) => ({
	id,
	name,
	basis: "100g" as const,
	per100: {
		kcal: 50,
		protein: 1,
		carbs: 10,
		fat: 0,
		fiber: null,
		sugars: null,
		satFat: null,
		salt: null,
	},
	servings,
	defaultServingId: servings[0]?.id ?? null,
	source: "ciqual" as const,
});
const say = (f: { name: string }) => f.name;

test("'une pomme', 'un pot de yaourt', 'un quart de baguette': the usual portion, an estimate", () => {
	const apple = food("ciqual:13039", "Pomme, chair et peau, crue");
	const a = resolveQuantity(apple, 1, "pomme", say);
	assert.deepEqual(
		{ ...a, note: sp(a.note ?? "") },
		{
			quantity: 150,
			unit: "g",
			servingId: null,
			note: "estimate (1 apple counted as 150 g)",
		},
	);
	assert.equal(bareQuantity(apple, 2)?.quantity, 300);
	assert.equal(resolveQuantity(apple, 1, "pièce", say).quantity, 150);
	const yoghurt = food("ciqual:19593", "Yaourt ou lait fermenté, nature");
	assert.equal(resolveQuantity(yoghurt, 2, "pots", say).quantity, 250);
	assert.equal(bareQuantity(yoghurt, 1)?.quantity, 125);
	const bread = food("ciqual:7001", "Pain blanc (par ex. : baguette, boule…)");
	const q = bareQuantity(bread, 0.25);
	assert.equal(q?.quantity, 62.5);
	assert.equal(
		sp(q?.note ?? ""),
		"estimate (1 baguette counted as 250 g): 0.25 × 250 g = 62.5 g",
	);
	assert.equal(resolveQuantity(bread, 0.25, "baguette", say).quantity, 62.5);
	assert.equal(resolveQuantity(bread, 2, "tranches", say).quantity, 60);
});

test("their own unit wins over the usual one; foods outside the table still ask", () => {
	const banana = food("ciqual:13005", "Banane, chair sans peau, crue", [
		{ id: "piece", label: "1 banana (90 g)", amount: 90 },
	]);
	const b = bareQuantity(banana, 1);
	assert.equal(b?.unit, "serving");
	assert.equal(b?.servingId, "piece");
	assert.equal(resolveQuantity(banana, 1, "banane", say).servingId, "piece");
	// without their unit: 120 g
	assert.equal(
		bareQuantity(food("ciqual:13005", "Banane, chair sans peau, crue"), 1)
			?.quantity,
		120,
	);
	// not in the table: still asked
	assert.equal(
		bareQuantity(food("ciqual:20019", "Concombre, chair et peau, cru"), 1),
		null,
	);
	assert.throws(
		() => resolveQuantity(food("ciqual:12068", "Fromage frais"), 1, "pot", say),
		/How many grams per pot/,
	);
});
