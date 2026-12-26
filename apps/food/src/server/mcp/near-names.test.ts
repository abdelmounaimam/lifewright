// Which food a name means, on the fake log and plain values: the plain food before its variants, "ou" in a
// name, brands with or without their apostrophe, the same food in two states, null for a value nobody
// gave, and the target check asked alone.

import assert from "node:assert/strict";
import { test } from "node:test";

import { addDays } from "@lifewright/app/dates";

import type { Entry, FoodHit, WeightEntry } from "#/food/contract";
import { stateRank } from "#/food/text";

import { on, sp } from "./test-kit.ts";
import { seedEntry } from "./tools/fake-service.ts";
import { per100Json, unknownMacros } from "./tools/present.ts";
import {
	brandMatches,
	type Candidate,
	decide,
	queryAlternatives,
	rateHit,
} from "./tools/resolve.ts";

const TODAY = "2026-11-21";

/** Each test food its own numbers (60 kcal apart): a near tie stays a question, never "the same
 * numbers" (plainestOf), unless a test sets the values. */
let made = 0;
const hit = (
	id: string,
	name: string,
	state: FoodHit["state"] = null,
	origin: FoodHit["origin"] = "ciqual",
): FoodHit => ({
	id,
	source: "ciqual",
	name,
	brand: null,
	basis: "100g",
	kcalPer100: 100 + 60 * (made++ % 10),
	proteinPer100: 3,
	imageUrl: null,
	complete: true,
	state,
	lastUse: null,
	origin,
});

/** Candidates scored as findFood does, `pos` their place in the search's results. */
const scoredAs = (
	query: string,
	hits: FoodHit[],
	mode: "raw" | "cooked" = "raw",
) => {
	const alts = queryAlternatives(query);
	return hits.map((h, pos): Candidate => ({
		hit: h,
		pos,
		...rateHit(alts, h, mode),
	}));
};
const raw = (h: FoodHit) => stateRank(h.state, "raw");

test("'yaourt nature' offers the plain yoghurt first, in search_foods order", () => {
	// the service's order (search_foods), Ciqual's real names
	const hits = [
		hit("ciqual:19860", "Yaourt à la grecque nature"),
		hit("ciqual:19593", "Yaourt ou lait fermenté, nature"),
		hit("ciqual:19599", "Yaourt ou lait fermenté, nature, sucré"),
		hit("ciqual:19594", "Yaourt ou lait fermenté, nature, 0% MG"),
		hit("ciqual:19550", "Yaourt à la grecque nature, au lait de brebis"),
		hit(
			"ciqual:19591",
			"Yaourt ou lait fermenté, nature ou aux fruits (aliment moyen)",
		),
	];
	const scored = scoredAs("yaourt nature", hits);
	const s = (id: string) => scored.find((c) => c.hit.id === id)?.score ?? 0;
	// "ou lait fermenté" is the other side of an alternative: the head is all said; "nature" is
	// the only other word, and they said it: the plain item
	assert.ok(s("ciqual:19593") > s("ciqual:19860"));
	assert.ok(s("ciqual:19593") > s("ciqual:19599"), "sucré is not said");
	assert.ok(s("ciqual:19593") > s("ciqual:19594"), "0% MG is another yoghurt");
	// the average's "ou aux fruits" is a flavour they did not say: the plain one is logged
	assert.ok(Math.round((s("ciqual:19593") - s("ciqual:19591")) * 1000) >= 100);
	const d = decide(scored, false, raw);
	assert.equal(d.kind === "found" && d.hit.id, "ciqual:19593");
});

test("'chocolat noir' offers the plain 50% and 70% bars, numbers and 'environ' neutral", () => {
	const hits = [
		hit("ciqual:31080", "Chocolat noir fourré praliné, tablette"),
		hit("ciqual:31005", "Chocolat noir 50 % de cacao environ, tablette"),
		hit("ciqual:31072", "Chocolat noir fourrage confiseur à la menthe"),
		hit(
			"ciqual:31069",
			"Chocolat noir aux fruits (orange, framboise, poire), tablette",
		),
		hit(
			"ciqual:31074",
			"Chocolat noir 70 % de cacao environ, de dégustation, tablette",
		),
		hit(
			"ciqual:31007",
			"Chocolat noir 40% de cacao et plus, à pâtisser, tablette",
		),
	];
	const d = decide(scoredAs("chocolat noir", hits), false, raw);
	assert.equal(d.kind, "choose");
	assert.deepEqual(d.kind === "choose" ? d.candidates.map((h) => h.id) : [], [
		"ciqual:31005",
		"ciqual:31074",
		"ciqual:31007",
	]);
});

test("'ou' takes the side they said: 'Riz thaï ou basmati' is a basmati", () => {
	const alts = queryAlternatives("riz basmati");
	const r = rateHit(alts, hit("x", "Riz thaï ou basmati, cru", "dry"), "raw");
	assert.equal(r.allWords, true);
	assert.equal(r.key, "riz basmati");
	const cooked = rateHit(
		alts,
		hit("y", "Riz basmati, cuit, sans sel ajouté", "cooked"),
		"raw",
	);
	assert.equal(cooked.key, "riz basmati", "cooking notes are not another food");
});

test("brands match with or without the apostrophe, never across names", () => {
	assert.equal(brandMatches("Siggi", "Siggi's"), true);
	assert.equal(brandMatches("siggis", "Siggi's"), true);
	assert.equal(brandMatches("St Hubert", "St-Hubert"), true);
	assert.equal(brandMatches("Danone", "Siggi's"), false);
	assert.equal(brandMatches("Siggi", null), false);
});

test("'skyr' of Siggi after create_food logs their skyr without asking", async () => {
	const c = await on();
	try {
		const made = await c.call("create_food", {
			name: "Skyr nature",
			brand: "Siggi's",
			kcal: 63,
			protein: 11,
			carbs: 4,
			fat: 0.2,
			portion_size: 140,
			portion_label: "1 pot",
		});
		assert.equal(made.error, false, made.out[0]);
		const r = await c.call("log_food", {
			items: [{ query: "skyr", brand: "Siggi", quantity: 1, unit: "pot" }],
			meal: "snack",
		});
		assert.equal(c.json(r).status, "logged", r.out[0]);
		assert.match(
			sp(r.out[0] ?? ""),
			/^Logged 1 pot \(140 g\) Skyr nature at snack/,
		);
		assert.equal(c.json(r).recognised[0].from, "my foods");
	} finally {
		await c.close();
	}
});

test("two of their foods of that brand still ask", () => {
	const mine = (id: string, name: string): Candidate => ({
		hit: { ...hit(id, name, null, "mine"), source: "custom", brand: "Siggi's" },
		score: 0.65,
		allWords: true,
		branded: true,
	});
	const d = decide(
		[mine("custom:1", "Skyr nature"), mine("custom:2", "Skyr vanille")],
		true,
		raw,
	);
	assert.equal(d.kind, "choose");
});

test("the same food in two states, in a near tie: the raw one when they weigh raw", () => {
	const cuit = hit(
		"ciqual:9125",
		"Riz basmati, cuit, sans sel ajouté",
		"cooked",
	);
	const cru = hit("ciqual:9119", "Riz thaï ou basmati, cru", "dry");
	const near: Candidate[] = [
		{ hit: cuit, score: 0.9, allWords: true, key: "riz basmati", pos: 1 },
		{ hit: cru, score: 0.88, allWords: true, key: "riz basmati", pos: 0 },
	];
	const d = decide(near, false, raw, "raw");
	assert.equal(d.kind, "found");
	if (d.kind !== "found") return;
	assert.equal(d.hit.id, "ciqual:9119");
	assert.deepEqual(
		d.byState?.others.map((h) => h.id),
		["ciqual:9125"],
	);
	// weighing cooked: the cooked one
	const c = decide(near, false, (h) => stateRank(h.state, "cooked"), "cooked");
	assert.equal(c.kind === "found" && c.hit.id, "ciqual:9125");
	// two different foods (keys differ) still ask
	const other = decide(
		[near[0] as Candidate, { ...(near[1] as Candidate), key: "riz thai" }],
		false,
		raw,
	);
	assert.equal(other.kind, "choose");
	// the query names a state: no state order, a question
	assert.equal(decide(near, false, undefined).kind, "choose");
});

test("log_food says 'raw' and the other state, with the undo", async () => {
	// the fake's chicken fillet is a Ciqual food once their saved meals are gone
	const c = await on({ noSavedMeals: true });
	try {
		const r = await c.call("log_food", {
			items: [{ query: "poulet filet", quantity: 200, unit: "g" }],
			meal: "lunch",
		});
		const said = sp(r.out[0] ?? "");
		assert.equal(c.json(r).status, "logged", said);
		assert.match(
			said,
			/^Logged 200 g Poulet, filet, sans peau, cru \(raw\) at lunch/,
		);
		assert.match(
			said,
			/Note: raw, as they weigh raw; if it was cooked, undo and log Poulet, filet, sans peau, grillé\/poêlé\./,
		);
		const j = c.json(r);
		assert.equal(j.recognised[0].chosen_by_state.because, "they weigh raw");
		assert.equal(j.undo.length, 1);
	} finally {
		await c.close();
	}
});

test("an incomplete product says null for what it lacks, never 0", async () => {
	assert.deepEqual(
		unknownMacros({
			complete: false,
			per100: {
				kcal: 300,
				protein: 0,
				carbs: 50,
				fat: 0,
				fiber: null,
				sugars: null,
				satFat: null,
				salt: null,
			},
		}),
		["protein", "fat"],
	);
	const full = per100Json({
		complete: true,
		per100: {
			kcal: 63,
			protein: 11,
			carbs: 4,
			fat: 0,
			fiber: null,
			sugars: null,
			satFat: null,
			salt: null,
		},
	});
	assert.equal(full.fat_g, 0, "a complete food's 0 is a value");
	const c = await on();
	try {
		const r = await c.call("search_foods", { barcode: "3270190000001" });
		const j = c.json(r);
		assert.equal(j.status, "incomplete");
		assert.equal(j.food.complete, false);
		assert.equal(j.food.per_100.protein_g, null);
		assert.equal(j.food.per_100.fat_g, null);
		assert.equal(j.food.per_100.kcal, 480);
		assert.deepEqual(j.food.missing, ["protein", "fat"]);
	} finally {
		await c.close();
	}
});

/** Two quick add lines a day over `days` days to `to`. */
function loggedDays(to: string, days: number): Entry[] {
	const out: Entry[] = [];
	for (let i = 0; i < days; i++) {
		const day = addDays(to, -i);
		for (const meal of ["lunch", "dinner"] as const)
			out.push({
				...seedEntry(day),
				id: `q-${day}-${meal}`,
				meal,
				foodId: null,
				name: "Quick add",
				source: "quick",
				state: null,
				unit: "serving",
				quantity: 1,
				amount: null,
				basis: null,
				nutrients: {
					kcal: 1200,
					protein: 80,
					carbs: 100,
					fat: 40,
					fiber: null,
					sugars: null,
					satFat: null,
					salt: null,
				},
			});
	}
	return out;
}
const weighIns = (n: number): WeightEntry[] =>
	Array.from({ length: n }, (_, i) => {
		const day = addDays(TODAY, -i);
		return { day, kg: 64 + i * 0.05, createdAt: `${day}T07:00:00.000Z` };
	});
const sentences = (s: string) =>
	s.split(/(?<=[.?!])\s+(?=[A-Z])/).filter((x) => x.trim() !== "");

test("focus target, ready: the verdict and its inputs first, in 2 to 4 sentences", async () => {
	const c = await on({
		entries: loggedDays(addDays(TODAY, -1), 27),
		weights: weighIns(10),
	});
	try {
		const r = await c.call("get_summary", { focus: "target" });
		const said = sp(r.out[0] ?? "");
		assert.equal(c.json(r).range.days, 28, "focus defaults to 28 days");
		assert.match(said, /^Losing faster than planned/);
		const n = sentences(said).length;
		assert.ok(n >= 2 && n <= 4, `${n} sentences: ${said}`);
		assert.doesNotMatch(said, /^Last 28 days/);
	} finally {
		await c.close();
	}
});

test("focus target, not ready: the engine's reason as is, then what it will rest on", async () => {
	const c = await on({ entries: loggedDays(addDays(TODAY, -1), 3) });
	try {
		const r = await c.call("get_summary", { focus: "target" });
		const said = sp(r.out[0] ?? "");
		assert.match(
			said,
			/^Target check: Need 14 days of logs and 8 weigh-ins for an estimate\. Last 28 days to Fri 20 Nov: 3 complete days, too few for an average \(4 needed\)\. No weigh-in yet\.$/,
		);
		assert.ok(sentences(said).length <= 4);
	} finally {
		await c.close();
	}
});

test("28 days and more without focus: the verdict before the trend", async () => {
	const c = await on({
		entries: loggedDays(addDays(TODAY, -1), 27),
		weights: weighIns(10),
	});
	try {
		const said = sp((await c.call("get_summary", { days: 28 })).out[0] ?? "");
		assert.ok(said.indexOf("Losing faster") < said.indexOf("Trend "), said);
		const week = sp((await c.call("get_summary", { days: 7 })).out[0] ?? "");
		// a week: the trend, then the target check (not ready over 7 days in the fake)
		assert.ok(week.indexOf("Trend ") > 0, week);
		assert.ok(week.indexOf("Trend ") < week.indexOf("Target check"), week);
	} finally {
		await c.close();
	}
});

test("progressBundle of the fake: week, month and year from the same rows", async () => {
	const c = await on({ entries: loggedDays(addDays(TODAY, -1), 10) });
	try {
		const b = await c.fake.service.progressBundle();
		assert.deepEqual(
			[b.week.range.days, b.month.range.days, b.year.range.days],
			[7, 28, 365],
		);
	} finally {
		await c.close();
	}
});
