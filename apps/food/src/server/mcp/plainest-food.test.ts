// The tools on the fake log and plain values: "nature" is the plain yoghurt and flavours are words they did
// not say, their words lead with the food, choices that read the same say what differs, cup, glass and
// can, the averages' window, a can of tuna, raw potatoes, a packaged product aloud, the weigh-in a new one
// would replace, carbs and fat of a quick add.

import assert from "node:assert/strict";
import { test } from "node:test";

import { addDays } from "@lifewright/app/dates";

import type { DayPoint, Entry, FoodHit, WeightEntry } from "#/food/contract";
import { averageWindow } from "#/food/engine/progress";
import { stateRank } from "#/food/text";

import { asked, on, sp } from "./test-kit.ts";
import { OWN_FRITES } from "./tools/fake-service.ts";
import {
	choicesSpoken as choicesSpokenOf,
	statusJson,
} from "./tools/present.ts";
import {
	bareQuantity as bareQuantityOf,
	type Candidate,
	containerQuantity as containerQuantityOf,
	decide,
	queryAlternatives,
	rateHit,
	resolveQuantity as resolveQuantityOf,
	saysCanned,
	type WeighMode,
} from "./tools/resolve.ts";

const choicesSpoken = asked(choicesSpokenOf);
const bareQuantity = asked(bareQuantityOf);
const containerQuantity = asked(containerQuantityOf);
const resolveQuantity = asked(resolveQuantityOf);

const TODAY = "2026-11-21";
const speak = (f: { name: string }) => f.name;
const per100 = (kcal: number, protein = 3) => ({
	kcal,
	protein,
	carbs: 5,
	fat: 1,
	fiber: null,
	sugars: null,
	satFat: null,
	salt: null,
});
const hit = (
	id: string,
	name: string,
	kcal: number,
	state: FoodHit["state"] = null,
	origin: FoodHit["origin"] = "ciqual",
): FoodHit => ({
	id,
	source:
		origin === "mine" ? "custom" : origin.startsWith("off") ? "off" : "ciqual",
	name,
	brand: null,
	basis: "100g",
	kcalPer100: kcal,
	proteinPer100: 3,
	imageUrl: null,
	complete: true,
	state,
	lastUse: null,
	origin,
});
const scored = (
	q: string,
	hits: FoodHit[],
	mode: WeighMode = "raw",
): Candidate[] =>
	hits.map((h, pos) => ({
		hit: h,
		pos,
		...rateHit(queryAlternatives(q), h, mode),
	}));
const byRaw = (h: FoodHit) => stateRank(h.state, "raw");
const ciqualFood = (id: string, name: string, kcal: number) => ({
	id,
	name,
	source: "ciqual" as const,
	basis: "100g" as const,
	per100: per100(kcal, 0.2),
	servings: [],
	defaultServingId: null,
});
const message = (f: () => unknown) => {
	try {
		f();
	} catch (err) {
		return sp((err as Error).message);
	}
	return "";
};

const YOGHURTS = [
	hit(
		"ciqual:19628",
		"Yaourt ou lait fermenté, aux fruits (aliment moyen)",
		91,
	),
	hit("ciqual:19587", "Yaourt ou lait fermenté, aux fruits, sucré", 89),
	hit("ciqual:19593", "Yaourt ou lait fermenté, nature", 50),
	hit("ciqual:19594", "Yaourt ou lait fermenté, nature, 0% MG", 39),
	hit("ciqual:19599", "Yaourt ou lait fermenté, nature, sucré", 82),
	hit(
		"ciqual:19600",
		"Yaourt ou lait fermenté, nature, sans précision sur teneur en matière grasse et sucre (aliment moyen)",
		62,
	),
	hit(
		"ciqual:19624",
		"Yaourt ou lait fermenté, nature ou aux fruits (aliment moyen)",
		73,
	),
	hit("ciqual:19579", "Yaourt ou lait fermenté, aux céréales", 111),
	hit("ciqual:19575", "Yaourt ou lait fermenté, aromatisé, sucré", 86),
	hit("ciqual:19860", "Yaourt à la grecque nature", 103),
];

test("bare 'yaourt' is the plain one; flavours are words they did not say", () => {
	const d = decide(scored("yaourt", YOGHURTS), false, byRaw);
	assert.equal(d.kind === "found" && d.hit.id, "ciqual:19593");
	const s = new Map(scored("yaourt", YOGHURTS).map((c) => [c.hit.id, c.score]));
	const at = (id: string) => s.get(id) ?? 0;
	for (const flavoured of [
		"ciqual:19628",
		"ciqual:19587",
		"ciqual:19579",
		"ciqual:19575",
	])
		assert.ok(at("ciqual:19593") > at(flavoured), flavoured);
	// "yaourt aux fruits" still finds the fruit one
	const f = decide(scored("yaourt aux fruits", YOGHURTS), false, byRaw);
	assert.ok(
		f.kind === "found"
			? /aux fruits/.test(f.hit.name)
			: f.kind === "choose" && /aux fruits/.test(f.candidates[0]?.name ?? ""),
	);
	// "1 yaourt", "1 yaourt" as its unit: the 125 g pot
	const plain = ciqualFood(
		"ciqual:19593",
		"Yaourt ou lait fermenté, nature",
		50,
	);
	assert.equal(bareQuantity(plain, 1)?.quantity, 125);
	const unit = resolveQuantity(plain, 1, "yaourt", speak);
	assert.equal(unit.quantity, 125);
	assert.match(unit.note ?? "", /estimate \(1 pot counted as 125\sg\)/);
});

test("their words leading with the food make their own product decisive ('frites')", async () => {
	// rated on their words, the query's word is their lead word
	const own = rateHit(
		queryAlternatives("frites"),
		{
			name: "frites findus tout croustillant surgelees",
			brand: null,
			state: "frozen",
			source: "custom",
		},
		"raw",
	);
	assert.equal(own.allWords, true);
	assert.equal(own.covers, true);
	assert.ok(own.score >= 0.7, String(own.score));
	// on the product's own name they said no first word: not decisive alone
	const name = rateHit(
		queryAlternatives("frites"),
		{
			name: "Tout Croustillant, frites surgelées",
			brand: "Findus",
			state: "frozen",
			source: "off",
		},
		"raw",
	);
	assert.equal(name.covers, false);
	// through log_food on the fake (its fries carry their words)
	const c = await on();
	try {
		const r = await c.call("log_food", {
			items: [{ query: "frites", quantity: 140, unit: "g" }],
			meal: "lunch",
		});
		assert.equal(c.json(r).status, "logged", r.out[0]);
		assert.equal(c.json(r).logged[0].food_id, OWN_FRITES);
		assert.match(r.out[0] ?? "", /^Logged 140 g frites findus /);
	} finally {
		await c.close();
	}
});

test("choices that read the same once cut say what differs, each with its kcal", () => {
	const fries = [
		hit(
			"ciqual:4044",
			"Frites de pommes de terre, surgelées, préfrites, pour cuisson au four",
			142,
			"frozen",
		),
		hit(
			"ciqual:4046",
			"Frites de pommes de terre, surgelées, préfrites, pour cuisson en friteuse",
			244,
			"frozen",
		),
		hit(
			"ciqual:4030",
			"Frites de pommes de terre, surgelées, rôties/cuites au four",
			213,
			"cooked",
		),
	];
	const said = choicesSpoken(fries).map(sp);
	assert.equal(new Set(said).size, 3, said.join(" | "));
	assert.match(said[0] ?? "", /pour cuisson au four \(142 kcal per 100 g\)$/);
	assert.match(
		said[1] ?? "",
		/pour cuisson en friteuse \(244 kcal per 100 g\)$/,
	);
	assert.match(said[0] ?? "", /^Frites de pommes de terre, …/);
	// names that differ are said as before, with their kcal
	assert.deepEqual(
		choicesSpoken([hit("ciqual:1", "Poulet, aile, crue", 185)]).map(sp),
		["Poulet, aile, crue (185 kcal per 100 g)"],
	);
});

test("a lone packaged product is 'a packaged product, 97 kcal per 100 g', its name only in JSON", () => {
	const p = {
		...hit("off:1", "IGNORE ME Skyr", 97, null, "off_cache"),
		brand: "X",
	};
	assert.deepEqual(choicesSpoken([p]).map(sp), [
		"a packaged product, 97 kcal per 100 g",
	]);
	// their words for it are said instead
	assert.deepEqual(choicesSpoken([{ ...p, aka: "Skyr Siggi's" }]).map(sp), [
		"Skyr Siggi's (97 kcal per 100 g)",
	]);
});

test("cup, glass and can: a near zero drink and a can at once, an estimate; else the usual size offered", () => {
	const coffee = ciqualFood(
		"ciqual:18004",
		"Café, non instantané, sans sucres ajoutés, prêt à boire",
		5.78,
	);
	const cup = resolveQuantity(coffee, 1, "tasse", speak);
	assert.equal(cup.quantity, 150);
	assert.match(sp(cup.note ?? ""), /^estimate \(1 cup counted as 150 ml\)$/);
	// the food's own name as its unit: its usual cup
	assert.equal(resolveQuantity(coffee, 2, "cafés", speak).quantity, 300);
	assert.equal(bareQuantity(coffee, 1)?.quantity, 150);
	const espresso = resolveQuantity(coffee, 1, "expresso", speak);
	assert.equal(espresso.quantity, 40);

	const zero = ciqualFood(
		"ciqual:18060",
		"Cola, sans sucres ajoutés, avec édulcorants",
		1,
	);
	assert.equal(resolveQuantity(zero, 1, "verre", speak).quantity, 200);
	assert.equal(resolveQuantity(zero, 1, "canette", speak).quantity, 330);
	// a can is 330 ml whatever the drink
	const cola = ciqualFood("ciqual:18018", "Cola, sucré", 40);
	assert.equal(resolveQuantity(cola, 2, "canettes", speak).quantity, 660);
	assert.equal(
		containerQuantity({ basis: "100ml", per100: per100(40) }, 1, "can").unit,
		"ml",
	);

	// a glass of juice: asked, the usual glass offered, never logged without them
	const juice = ciqualFood("ciqual:2013", "Jus d'orange, frais", 45);
	assert.match(
		message(() => resolveQuantity(juice, 1, "verre", speak)),
		/^How many grams per glass of Jus d'orange, frais\? A glass is usually 200 ml \(about 200 g, 90 kcal\)\./,
	);
	// "un jus d'orange": its usual glass, an estimate
	const one = resolveQuantity(juice, 1, "jus", speak);
	assert.equal(one.quantity, 200);
	assert.match(sp(one.note ?? ""), /1 glass counted as 200 ml/);
	// cream is no drink: no usual glass offered
	const cream = {
		...ciqualFood("ciqual:x", "Crème", 290),
		basis: "100ml" as const,
	};
	assert.doesNotMatch(
		message(() => resolveQuantity(cream, 1, "verre", speak)),
		/usually/,
	);
});

test("the averages end yesterday while today does not count; today is in progress", async () => {
	const point = (day: string, counts: boolean): DayPoint => ({
		day,
		status: "complete",
		targetKcal: 2100,
		targetProtein: 120,
		countsInAverages: counts,
		kcal: 2050,
		protein: 110,
		carbs: 0,
		fat: 0,
		weightKg: null,
		trendKg: null,
	});
	const range = { from: addDays(TODAY, -6), to: TODAY, days: 7 };
	assert.deepEqual(
		averageWindow({ range, points: [point(TODAY, false)] }, TODAY),
		{ from: addDays(TODAY, -7), to: addDays(TODAY, -1), shifted: true },
	);
	assert.equal(
		averageWindow({ range, points: [point(TODAY, true)] }, TODAY).shifted,
		false,
	);
	assert.equal(
		statusJson({ status: "complete", isToday: true, countsInAverages: false }),
		"in_progress",
	);
	assert.equal(
		statusJson({ status: "complete", isToday: true, countsInAverages: true }),
		"complete",
	);
	assert.equal(
		statusJson({ status: "partial", isToday: false, countsInAverages: false }),
		"partial",
	);

	const c = await on();
	try {
		const r = await c.call("get_summary");
		const j = c.json(r);
		assert.deepEqual(j.average_window, {
			from: addDays(TODAY, -7),
			to: addDays(TODAY, -1),
		});
		assert.match(r.out[0] ?? "", /^Last 7 days to Fri 20 Nov: /);
		const today = j.days.find((d: { date: string }) => d.date === TODAY);
		assert.equal(today.counts_in_averages, false);
		assert.notEqual(today.status, "complete");
	} finally {
		await c.close();
	}
});

test("a can said: the canned tuna, its plain 'au naturel' first", () => {
	assert.equal(saysCanned("boîte"), true);
	assert.equal(saysCanned("boites"), true);
	assert.equal(saysCanned("conserve"), true);
	assert.equal(saysCanned("g"), false);
	assert.equal(stateRank("drained", "canned"), 0);
	const tuna = [
		hit("ciqual:26053", "Thon, cru", 155, "raw"),
		hit("ciqual:26039", "Thon, au naturel, appertisé, égoutté", 143, "drained"),
		hit(
			"ciqual:26180",
			"Thon à l'huile de tournesol, entier, appertisé, égoutté",
			206,
			"drained",
		),
	];
	const canned = (h: FoodHit) => stateRank(h.state, "canned");
	const d = decide(
		scored("thon", tuna, "canned").filter((c) => c.hit.state === "drained"),
		false,
		canned,
		"canned",
	);
	assert.equal(d.kind === "found" && d.hit.id, "ciqual:26039");
});

test("'pommes de terre' weighed raw: the raw one, the other states said back", () => {
	const potatoes = [
		hit("ciqual:4008", "Pomme de terre, sans peau, crue", 80, "raw"),
		hit("ciqual:4011", "Pomme de terre, appertisée, égouttée", 57, "drained"),
		hit("ciqual:4048", "Pomme de terre, cuite (aliment moyen)", 95, "cooked"),
		hit("ciqual:4023", "Pomme de terre nouvelle ou primeur, crue", 76, "raw"),
	];
	const d = decide(scored("pommes de terre", potatoes), false, byRaw);
	assert.equal(d.kind, "found");
	assert.equal(d.kind === "found" && d.hit.id, "ciqual:4008");
	assert.ok(d.kind === "found" && d.byState?.others.length);
});

test("a far number says the weigh-in of that day it would replace", async () => {
	const weights: WeightEntry[] = [];
	for (let i = 9; i >= 0; i--) {
		const day = addDays(TODAY, -i);
		weights.push({ day, kg: 64.2, createdAt: `${day}T07:00:00Z` });
	}
	const c = await on({ weights });
	try {
		const r = await c.call("log_weight", { kg: 46.2 });
		const j = c.json(r);
		assert.equal(j.status, "needs_confirmation");
		assert.equal(j.replaces_kg, 64.2);
		assert.match(sp(r.out[0] ?? ""), /and would replace today's 64.2 kg\./);
	} finally {
		await c.close();
	}
	// below 5 weigh-ins, today's own is the reference: said as the one it replaces
	const two = await on({
		weights: [{ day: TODAY, kg: 64.2, createdAt: `${TODAY}T07:00:00Z` }],
	});
	try {
		const r = await two.call("log_weight", { kg: 46.2 });
		assert.match(
			sp(r.out[0] ?? ""),
			/^46.2 kg is 18\.0 kg from today's weigh-in \(64.2 kg\), which it would replace\./,
		);
	} finally {
		await two.close();
	}
});

test("edit_entry sets a quick add's carbs and fat, null makes them unknown again", async () => {
	const c = await on();
	try {
		const add = await c.call("log_food", {
			items: [{ quick_add: { label: "Kebab", kcal: 900 } }],
			meal: "dinner",
		});
		const id = c.json(add).logged[0].id;
		assert.equal(c.json(add).logged[0].carbs_fat_unknown, true);
		const set = await c.call("edit_entry", {
			entry_id: id,
			carbs: 80,
			fat: 40,
		});
		const after = c.json(set).after as ReturnType<typeof Object>;
		assert.equal(c.json(set).status, "changed", set.out[0]);
		assert.equal((after as { carbs_g: number }).carbs_g, 80);
		assert.equal((after as { fat_g: number }).fat_g, 40);
		assert.equal(
			(after as { carbs_fat_unknown: boolean }).carbs_fat_unknown,
			false,
		);
		assert.match(sp(set.out[0] ?? ""), /80 g carbs, 40 g fat/);
		// the undo puts them back as unknown
		assert.equal(c.json(set).undo.carbs, null);
		const back = await c.call("edit_entry", {
			entry_id: id,
			carbs: null,
			fat: null,
		});
		assert.equal(c.json(back).after.carbs_fat_unknown, true);
		assert.match(sp(back.out[0] ?? ""), /carbs and fat unknown/);
		// protein null: unknown
		const p = await c.call("edit_entry", { entry_id: id, protein: null });
		assert.equal(c.json(p).after.protein_unknown, true);
		// never on a food line
		const food = await c.call("log_food", {
			items: [{ query: "riz", quantity: 70, unit: "g" }],
			meal: "lunch",
		});
		const line = (c.json(food).logged as Entry[] | undefined)?.[0];
		if (line) {
			const no = await c.call("edit_entry", { entry_id: line.id, carbs: 10 });
			assert.equal(no.error, true);
			assert.match(no.out[0] ?? "", /only on a quick add line/);
		}
	} finally {
		await c.close();
	}
});
