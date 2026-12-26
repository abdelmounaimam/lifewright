// The tools on the fake log and plain values: "l" is a litre, a word after "sans" never matches, an own food
// decides only on its first word or half its name, foods giving the same numbers log the plainest, a
// spoon with no spoon portion is 15 or 5 ml, restore_ids over several days, "lait sans lactose".

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Entry, FoodHit } from "#/food/contract";
import { alternatives, sameFoodRewrites } from "#/food/synonyms";

import { asked, on, sp } from "./test-kit.ts";
import { seedEntry } from "./tools/fake-service.ts";
import {
	type Candidate,
	decide,
	plainestOf,
	queryAlternatives,
	rateHit,
	resolveQuantity as resolveQuantityOf,
	sameNumbers,
} from "./tools/resolve.ts";

const resolveQuantity = asked(resolveQuantityOf);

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
	protein: number,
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
	proteinPer100: protein,
	imageUrl: null,
	complete: true,
	state,
	lastUse: null,
	origin,
});
/** Hits scored for a query as findFood scores them, in search_foods order. */
const scored = (q: string, hits: FoodHit[]): Candidate[] =>
	hits.map((h, pos) => ({
		hit: h,
		pos,
		...rateHit(queryAlternatives(q), h, "raw"),
	}));

const milk = {
	name: "Lait demi-écrémé",
	source: "ciqual" as const,
	basis: "100ml" as const,
	per100: per100(47.5, 3.5),
	servings: [{ id: "bowl", label: "1 bowl (200 ml)", amount: 200 }],
	defaultServingId: "bowl",
};

test("'l' and 'L' are litres, never the food's default or only portion", () => {
	for (const unit of ["l", "L", "1 l", "litre", "litres", "L."]) {
		const q = resolveQuantity(milk, 0.5, unit, speak);
		assert.deepEqual(
			{ quantity: q.quantity, unit: q.unit, servingId: q.servingId },
			{ quantity: 500, unit: "ml", servingId: null },
			unit,
		);
	}
	assert.equal(resolveQuantity(milk, 1, "1 l", speak).quantity, 1000);
	// on a food weighed in grams, through 1 ml = 1 g, and said
	const yoghurt = {
		...milk,
		name: "Yaourt",
		basis: "100g" as const,
		servings: [{ id: "pot", label: "1 pot (125 g)", amount: 125 }],
		defaultServingId: "pot",
	};
	const g = resolveQuantity(yoghurt, 0.5, "l", speak);
	assert.equal(g.unit, "g");
	assert.equal(g.quantity, 500);
	assert.match(sp(g.note ?? ""), /500 ml counted as 500 g/);
	// a unit of articles only names no portion: never the default one
	assert.throws(() => resolveQuantity(milk, 1, "de", speak), /How many ml per/);
	// "portion" still is the default portion
	assert.equal(resolveQuantity(milk, 1, "portion", speak).servingId, "bowl");
});

test("log_food '0.5 l de lait' logs 500 ml, not half a bowl", async () => {
	const c = await on();
	try {
		const r = await c.call("log_food", {
			items: [{ food_id: "ciqual:19033", quantity: 0.5, unit: "l" }],
		});
		const j = c.json(r);
		assert.equal(j.status, "logged", r.out[0]);
		assert.equal(j.logged[0].quantity, 500);
		assert.equal(j.logged[0].unit, "ml");
		assert.match(r.out[0] ?? "", /^Logged 500 ml Lait demi-écrémé/);
	} finally {
		await c.close();
	}
});

const muesli = hit(
	"off:muesli",
	"Muesli pomme noisette sans sucre ajouté",
	352,
	11,
	null,
	"mine",
);

test("a word after 'sans' never matches, unless they say the negation themselves", () => {
	const sucre = rateHit(queryAlternatives("sucre"), muesli, "raw");
	assert.equal(sucre.allWords, false);
	const said = rateHit(queryAlternatives("muesli sans sucre"), muesli, "raw");
	assert.equal(said.allWords, true);
	// up to the comma only: "Riz, cuit, sans sel ajouté" is still a riz cuit
	const rice = hit("ciqual:9104", "Riz blanc, cuit, sans sel ajouté", 130, 3);
	assert.equal(
		rateHit(queryAlternatives("riz cuit"), rice, "raw").allWords,
		true,
	);
	// "sucre" is the sugar, not their muesli
	const sugar = hit("ciqual:31016", "Sucre blanc", 399, 0);
	const d = decide(scored("sucre", [muesli, sugar]), false);
	assert.equal(d.kind === "found" && d.hit.id, "ciqual:31016");
});

test("an own food decides only when they said its first word or half its name", () => {
	const apple = hit("ciqual:13620", "Pomme, crue", 54, 0.3, "raw");
	const d = decide(scored("pomme", [muesli, apple]), false);
	assert.equal(d.kind === "found" && d.hit.id, "ciqual:13620");
	// its first word decides
	const m = decide(scored("muesli", [muesli, apple]), false);
	assert.equal(m.kind === "found" && m.hit.id, "off:muesli");
	// half of it decides too ("pomme noisette" is 2 of 4 words they can say)
	const half = decide(scored("pomme noisette muesli", [muesli, apple]), false);
	assert.equal(half.kind === "found" && half.hit.id, "off:muesli");
	// a cut before the food: "Blanc de dinde" is a dinde
	const dinde = hit(
		"custom:dinde",
		"Blanc de dinde, tranches",
		98,
		21,
		null,
		"mine",
	);
	const t = decide(scored("dinde", [dinde]), false);
	assert.equal(t.kind === "found" && t.hit.id, "custom:dinde");
});

test("foods giving the same numbers log the plainest, the others said back", () => {
	const juices = [
		hit("ciqual:2013", "Jus d'orange, à base de concentré", 45.6, 0.6),
		hit("ciqual:2012", "Jus d'orange, pur jus", 45.4, 0.6),
		hit("ciqual:2011", "Jus d'orange, frais", 44.8, 0.7),
	];
	const j = decide(scored("jus d'orange", juices), false);
	assert.equal(j.kind, "found");
	assert.equal(j.kind === "found" && j.hit.id, "ciqual:2011");
	assert.deepEqual(j.kind === "found" && j.close?.map((h) => h.id), [
		"ciqual:2012",
		"ciqual:2013",
	]);
	// almonds: 615 and 631 kcal, 18.8 and 21.4 g protein (1.6 % of the energy)
	const almonds = [
		hit("ciqual:15000", "Amande, avec peau, sans sel ajouté", 615, 18.8),
		hit("ciqual:15041", "Amande, émondée, sans sel ajouté", 631, 21.4),
	];
	assert.ok(sameNumbers(almonds));
	const a = decide(scored("amandes", almonds), false);
	assert.equal(a.kind === "found" && a.hit.id, "ciqual:15041");
	// different numbers: plain yoghurt 50 kcal, the average 73. The average's "ou aux fruits"
	// is a flavour they did not say, so the plain one is logged
	const yoghurts = [
		hit("ciqual:19593", "Yaourt ou lait fermenté, nature", 50.1, 3.8),
		hit(
			"ciqual:19624",
			"Yaourt ou lait fermenté, nature ou aux fruits (aliment moyen)",
			72.9,
			3.7,
		),
	];
	assert.equal(sameNumbers(yoghurts), false);
	const y = decide(scored("yaourt nature", yoghurts), false);
	assert.equal(y.kind === "found" && y.hit.id, "ciqual:19593");
	// their own foods are their to choose, even with the same numbers
	const their = [
		hit("custom:a", "Skyr nature", 60, 10, null, "mine"),
		hit("custom:b", "Skyr nature vanille", 61, 10, null, "mine"),
	];
	assert.equal(
		plainestOf(
			scored("skyr", their).map((c) => ({ ...c, allWords: true })),
			"raw",
		)?.pick.hit.id,
		"custom:a",
	);
});

test("the state they weigh in comes before minor differences, even when they name a state", () => {
	const beans = [
		hit("ciqual:20071", "Haricot vert, surgelé, cuit", 33.7, 1.49, "cooked"),
		hit("ciqual:20070", "Haricot vert, surgelé, cru", 33.1, 1.79, "frozen"),
		// a mix whose beans are only an example: never confident, never blocks
		hit(
			"ciqual:20267",
			"Printanière ou jardinière de légumes, surgelée, crue (petits pois, pommes de terre, haricots verts, carottes, oignon)",
			51.3,
			2.4,
			"frozen",
		),
	];
	const d = decide(scored("haricots verts surgelés", beans), false);
	assert.equal(d.kind === "found" && d.hit.id, "ciqual:20070");
	assert.deepEqual(d.kind === "found" && d.close?.map((h) => h.id), [
		"ciqual:20071",
	]);
});

test("a spoon without a spoon portion is 15 ml or 5 ml through the food's density", () => {
	const honey = {
		name: "Miel",
		source: "ciqual" as const,
		basis: "100g" as const,
		per100: per100(331, 0.65),
		servings: [],
		defaultServingId: null,
	};
	// honey weighs 1.4 g per ml (densityFor): 3 tsp = 15 ml = 21 g
	const tsp = resolveQuantity(honey, 3, "c. à café", speak);
	assert.equal(tsp.quantity, 21);
	assert.equal(tsp.unit, "g");
	assert.match(
		tsp.note ?? "",
		/^estimate \(1 tsp counted as 5 ml\): 3 tsp = 21 g/,
	);
	for (const unit of ["c. à s.", "cuillère à soupe", "cas", "tbsp"])
		assert.equal(resolveQuantity(honey, 2, unit, speak).quantity, 42, unit);
	// cream, weighed in grams though its basis is 100 ml
	const cream = {
		name: "Crème légère 15% épaisse",
		source: "custom" as const,
		basis: "100ml" as const,
		per100: per100(145, 2.8),
		servings: [{ id: "serving", label: "1 serving (30 ml)", amount: 30 }],
		defaultServingId: "serving",
	};
	const c = resolveQuantity(cream, 2, "c. à soupe", speak);
	assert.equal(c.unit, "g");
	assert.equal(c.quantity, 30);
	assert.match(c.note ?? "", /^estimate \(1 tbsp counted as 15 ml\)/);
	// oil through its density
	const oil = { ...cream, name: "Huile d'olive", per100: per100(900, 0) };
	const o = resolveQuantity(oil, 1, "tablespoon", speak);
	assert.equal(o.quantity, 13.8);
	assert.match(o.note ?? "", /\(0.92 g per ml\)$/);
	// a drink stays in ml
	const d = resolveQuantity(milk, 1, "c. à soupe", speak);
	assert.deepEqual([d.quantity, d.unit], [15, "ml"]);
	// the "c" of "c. à s." is not a word of "Sauce burger, Casino": never its only portion
	const sauce = {
		name: "Sauce burger",
		aka: "Sauce burger, Casino",
		source: "off" as const,
		basis: "100g" as const,
		per100: per100(435, 1.3),
		servings: [{ id: "serving", label: "1 serving (100 g)", amount: 100 }],
		defaultServingId: "serving",
	};
	const s = resolveQuantity(sauce, 1, "c. à soupe", speak);
	assert.deepEqual([s.quantity, s.unit, s.servingId], [15, "g", null]);
	// a spoon portion of its own still wins
	const withTbsp = {
		...honey,
		servings: [{ id: "tbsp", label: "1 tbsp (21 g)", amount: 21 }],
	};
	assert.equal(
		resolveQuantity(withTbsp, 1, "c. à soupe", speak).servingId,
		"tbsp",
	);
});

test("get_summary gives the target check's inputs before it is ready", async () => {
	const c = await on({
		entries: [seedEntry("2026-11-20"), { ...seedEntry(), id: "seed-2" }],
	});
	try {
		const r = await c.call("get_summary", { days: 7 });
		const tc = c.json(r).target_check;
		assert.equal(tc.ready, false);
		assert.ok(tc.inputs, "inputs while not ready");
		assert.equal(typeof tc.inputs.complete_days, "number");
		assert.equal(tc.inputs.window_days > 0, true);
	} finally {
		await c.close();
	}
});

test("restore_ids over several days names each day", async () => {
	const line = (id: string, day: string): Entry => ({
		...seedEntry(day),
		id,
		meal: "lunch",
	});
	const c = await on({
		entries: [line("a", "2026-11-21"), line("b", "2026-11-20")],
	});
	try {
		const today = c.json(
			await c.call("edit_entry", { clear_meal: { meal: "lunch" } }),
		).restore_ids;
		const yesterday = c.json(
			await c.call("edit_entry", {
				clear_meal: { meal: "lunch", date: "2026-11-20" },
			}),
		).restore_ids;
		const back = await c.call("edit_entry", {
			restore_ids: [...today, ...yesterday],
		});
		const said = sp(back.out[0] ?? "");
		assert.match(
			said,
			/^Put back 200 g Poulet, filet, sans peau, cru at lunch; 200 g Poulet, filet, sans peau, cru at lunch yesterday\. Today: .* Yesterday: /,
		);
		assert.equal(c.json(back).days.length, 2);
	} finally {
		await c.close();
	}
});

test("'lait sans lactose' is Ciqual's milk with less lactose", () => {
	assert.deepEqual(sameFoodRewrites("lait sans lactose"), [
		"lait demi ecreme teneur reduite en lactose",
	]);
	assert.ok(
		alternatives("Lait sans lactose").includes(
			"lait demi ecreme teneur reduite en lactose",
		),
	);
	assert.deepEqual(sameFoodRewrites("lait"), []);
	const name =
		"Lait demi-écrémé (ou à teneur en matière grasse légèrement inférieure), UHT, à teneur réduite en lactose";
	const h = hit("ciqual:19060", name, 44, 3.2);
	const r = rateHit(
		queryAlternatives(sameFoodRewrites("lait sans lactose")[0] as string),
		h,
		"raw",
	);
	assert.equal(r.allWords, true);
	assert.ok(r.score >= 0.7, String(r.score));
});

test("a state ends what 'sans' covers in the matcher too", () => {
	const filet = hit(
		"ciqual:36017",
		"Poulet, filet sans peau cru",
		121,
		23,
		"raw",
	);
	const r = rateHit(queryAlternatives("blanc de poulet cru"), filet, "raw");
	assert.equal(r.allWords, true);
	assert.equal(
		rateHit(queryAlternatives("peau de poulet"), filet, "raw").allWords,
		false,
	);
});

test("spoon words match whole words, and the short forms are read", () => {
	const honey = {
		name: "Miel",
		source: "ciqual" as const,
		basis: "100g" as const,
		per100: per100(331, 0.65),
		servings: [],
		defaultServingId: null,
	};
	for (const unit of ["cs", "tbs", "cuil. à soupe"])
		assert.equal(resolveQuantity(honey, 1, unit, speak).quantity, 21, unit);
	assert.equal(resolveQuantity(honey, 2, "cc", speak).quantity, 14, "cc");
	// "casserole" is not "cas": it is asked, never read as a tablespoon
	assert.throws(
		() => resolveQuantity(honey, 1, "casserole", speak),
		/How many grams per casserole/,
	);
});
