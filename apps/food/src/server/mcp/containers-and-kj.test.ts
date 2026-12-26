// The tools on the fake log and plain values: a container asks its weight with the last one offered, a word
// that is not a unit of the food asks grams, a past day has nothing "left", equal scores keep the order of
// search_foods, the state a food is stored in and the kJ they typed are said, protein per kg is the week's.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Entry, FoodHit } from "#/food/contract";

import { asked, on, sp } from "./test-kit.ts";
import { seedEntry } from "./tools/fake-service.ts";
import {
	type Candidate,
	decide,
	resolveQuantity as resolveQuantityOf,
} from "./tools/resolve.ts";

const resolveQuantity = asked(resolveQuantityOf);

const speak = (f: { name: string }) => f.name;
const message = (f: () => unknown) => {
	try {
		f();
	} catch (err) {
		return sp((err as Error).message);
	}
	return "";
};

test("'un pot' of a food without a pot: its grams asked, the last weight offered, and the app's unit said once", async () => {
	const c = await on();
	try {
		const first = await c.call("log_food", {
			items: [{ food_id: "custom:faisselle", quantity: 1, unit: "pot" }],
		});
		assert.equal(first.error, true);
		// no last use yet: no figure offered, the save sentence with their answer
		assert.match(
			first.out[0] ?? "",
			/^How many grams per pot of Faisselle 4 % MG\? Ask them, then call again in g\. Once logged, tell them once: "You can save 1 pot = N g in the app \(food sheet, Save as a unit\)\.", N being their answer Nothing was logged\.$/,
		);
		// they said 125 g
		const grams = await c.call("log_food", {
			items: [{ food_id: "custom:faisselle", quantity: 125, unit: "g" }],
		});
		assert.equal(c.json(grams).status, "logged");
		// next time: "last time 125 g", and the exact sentence to say once
		const again = await c.call("log_food", {
			items: [{ food_id: "custom:faisselle", quantity: 1, unit: "pot" }],
		});
		assert.match(
			again.out[0] ?? "",
			/^How many grams per pot of Faisselle 4 % MG\? Last time 125 g\. Ask them, then call again in g\. Once logged, tell them once: "You can save 1 pot = 125 g in the app \(food sheet, Save as a unit\)\."/,
		);
		// by query too, and two pots say the weight is per pot
		const two = await c.call("log_food", {
			items: [{ query: "faisselle", quantity: 2, unit: "pots" }],
		});
		assert.match(
			two.out[0] ?? "",
			/^How many grams per pot of Faisselle 4 % MG\? Last time 125 g\. Ask them, then call again in g \(2 × the weight of one\)\./,
		);
		// nothing is written by a question, and no house unit is saved for them
		assert.ok(!c.fake.calls.includes("saveFood"));
	} finally {
		await c.close();
	}
});

test("tasse, verre and bol are containers too; a portion of that name still answers", () => {
	const yaourt = {
		name: "Yaourt nature",
		source: "ciqual" as const,
		basis: "100g" as const,
		per100: {
			kcal: 50,
			protein: 4,
			carbs: 5,
			fat: 1,
			fiber: null,
			sugars: null,
			satFat: null,
			salt: null,
		},
		servings: [],
		defaultServingId: null,
	};
	const last = {
		quantity: 250,
		unit: "g" as const,
		servingId: null,
		at: "2026-11-20T08:00:00.000Z",
		count: 3,
	};
	for (const [said, word] of [
		["tasse", "cup"],
		["verre", "glass"],
		["bol", "bowl"],
		["part", "portion"],
	])
		assert.match(
			message(() => resolveQuantity(yaourt, 1, said, speak, last)),
			new RegExp(
				`^How many grams per ${word} of Yaourt nature\\?( A ${word} is usually \\d+ ml \\(about \\d+ g, \\d+ kcal\\)\\.)? Last time 250 g\\.`,
			),
		);
	// a last use by a portion is not a weight to offer
	assert.doesNotMatch(
		message(() =>
			resolveQuantity(yaourt, 1, "pot", speak, {
				...last,
				unit: "serving",
				servingId: "x",
			}),
		),
		/Last time/,
	);
	// a bowl they saved answers without a question
	assert.deepEqual(
		resolveQuantity(
			{
				...yaourt,
				servings: [{ id: "bowl", label: "1 bowl (300 g)", amount: 300 }],
			},
			1,
			"bol",
			speak,
			last,
		),
		{ quantity: 1, unit: "serving", servingId: "bowl", note: null },
	);
});

const beef = {
	name: "Boeuf haché 10 % MG",
	source: "custom" as const,
	basis: "100g" as const,
	per100: {
		kcal: 125,
		protein: 21.9,
		carbs: 0.3,
		fat: 4.6,
		fiber: null,
		sugars: null,
		satFat: null,
		salt: null,
	},
	servings: [{ id: "portion", label: "1 portion (150 g)", amount: 150 }],
	defaultServingId: "portion",
};

test("'1 steak' of minced beef asks the grams, never their 150 g portion", () => {
	const msg = message(() => resolveQuantity(beef, 1, "steak", speak));
	assert.match(
		msg,
		/^How many grams per steak of Boeuf haché 10 % MG\? Ask them, then call again in g\. Its portions: 1 portion \(150 g\) \(id portion\)\.$/,
	);
	// a word in its name, or in their name for it (aka), is the food itself: its only portion
	assert.equal(
		resolveQuantity({ ...beef, name: "Steak haché 10 % MG" }, 1, "steak", speak)
			.servingId,
		"portion",
	);
	assert.equal(
		resolveQuantity({ ...beef, aka: "Steak haché" }, 1, "steaks", speak)
			.servingId,
		"portion",
	);
	// a translated word still names the food ("banana" for "Banane")
	assert.equal(
		resolveQuantity(
			{
				...beef,
				name: "Banane, pulpe, crue",
				servings: [{ id: "piece", label: "1 banana (90 g)", amount: 90 }],
				defaultServingId: null,
			},
			1,
			"banana",
			speak,
		).servingId,
		"piece",
	);
	// "portion" and "serving" are still their default portion
	assert.equal(resolveQuantity(beef, 1, "portion", speak).servingId, "portion");
});

test("log_food with unit 'steak' on the fake's beef asks grams, nothing logged", async () => {
	const c = await on();
	try {
		const r = await c.call("log_food", {
			items: [{ food_id: "custom:boeuf-5", quantity: 1, unit: "steak" }],
		});
		assert.equal(r.error, true);
		assert.match(
			r.out[0] ?? "",
			/^How many grams per steak of Boeuf haché 10 % MG\?.*Nothing was logged\.$/,
		);
		assert.ok(!c.fake.calls.includes("logFood"));
	} finally {
		await c.close();
	}
});

test("get_day on a past day says what they ate against the targets, nothing 'left'", async () => {
	const c = await on({ entries: [seedEntry("2026-11-20"), seedEntry()] });
	try {
		const past = await c.call("get_day", { date: "2026-11-20" });
		assert.match(
			past.out[0] ?? "",
			/^Yesterday: \d+ of 2,100 kcal, \d+ of 120 g protein\. Lunch/,
		);
		assert.doesNotMatch(past.out[0] ?? "", /left|over/);
		assert.equal(c.json(past).is_today, false);
		// the JSON keeps its numbers
		assert.ok(c.json(past).left);
		// today still says what is left
		const today = await c.call("get_day");
		assert.match(today.out[0] ?? "", /^Today: .* left\./);
	} finally {
		await c.close();
	}
});

test("candidates of the same score are offered in search_foods order, even when the floats differ", () => {
	const hit = (id: string, name: string): FoodHit => ({
		id,
		source: "ciqual",
		name,
		brand: null,
		basis: "100g",
		// numbers 20 % apart: a tie of names, not of values (plainestOf)
		kcalPer100: 100 * 1.2 ** Number(id.slice(-2)),
		proteinPer100: 3,
		imageUrl: null,
		complete: true,
		state: null,
		lastUse: null,
		origin: "ciqual",
	});
	// the same score reached by other sums (0,908 3 and 0,908,299 99): a tie
	const c = (id: string, score: number, pos: number): Candidate => ({
		hit: hit(id, id),
		pos,
		score,
		allWords: true,
		key: "yaourt",
	});
	const d = decide(
		[
			c("ciqual:10", 0.9083333333, 2),
			c("ciqual:11", 0.9083332999, 0),
			c("ciqual:12", 0.9083333334, 1),
			c("ciqual:13", 0.85, 3),
		],
		false,
		() => 0,
	);
	assert.equal(d.kind, "choose");
	assert.deepEqual(d.kind === "choose" ? d.candidates.map((h) => h.id) : [], [
		"ciqual:11",
		"ciqual:12",
		"ciqual:10",
	]);
	// the score stays first: a higher one leads whatever its place
	const e = decide(
		[c("ciqual:10", 0.85, 0), c("ciqual:11", 0.9, 1), c("ciqual:12", 0.9, 2)],
		false,
		() => 0,
	);
	assert.deepEqual(e.kind === "choose" ? e.candidates.map((h) => h.id) : [], [
		"ciqual:11",
		"ciqual:12",
		"ciqual:10",
	]);
});

test("the rice chosen by their weighing is said in its stored state, 'dry'", async () => {
	// no saved meals: the rice is not one of their foods, so their weighing chooses its state
	const c = await on({ noSavedMeals: true });
	try {
		const r = await c.call("log_food", {
			items: [{ query: "riz blanc", quantity: 70, unit: "g" }],
			meal: "lunch",
		});
		const j = c.json(r);
		assert.equal(j.status, "logged", r.out[0]);
		assert.match(
			r.out[0] ?? "",
			/^Logged 70 g Riz blanc, cru \(dry\) at lunch/,
		);
		assert.match(
			r.out[0] ?? "",
			/Note: dry, as they weigh raw; if it was cooked/,
		);
		assert.equal(j.recognised[0].state, "dry");
		assert.doesNotMatch(r.out[0] ?? "", /\(raw\)/);
	} finally {
		await c.close();
	}
});

test("kJ typed per bar is quoted per bar, with the per 100 g figure and both in kcal", async () => {
	const c = await on();
	try {
		const r = await c.call("create_food", {
			name: "Barre céréales",
			values_per: "portion",
			portion_size: 60,
			portion_label: "1 bar",
			kcal: 880,
			protein: 5,
			carbs: 30,
			fat: 8,
		});
		assert.equal(r.error, false, r.out[0]);
		const said = r.out[0] ?? "";
		assert.match(
			said,
			/880 per bar looks like kJ \(1,467 per 100 g\): saved as 351 kcal per 100 g, 210 kcal per bar \(÷ 4\.184\)\./,
		);
		assert.doesNotMatch(said, /^.*1,467 looks like kJ/);
		const check = c.json(r).label_check;
		assert.equal(check.typed_kcal, 880);
		assert.equal(check.typed_per, "portion");
		assert.equal(check.typed_kcal_per_100, 1466.7);
		assert.equal(check.read_as, "kJ");
		// per 100 g as typed: the figure itself, as before
		const per100 = await c.call("create_food", {
			name: "Barre 2",
			kcal: 1500,
			protein: 8,
			carbs: 50,
			fat: 13,
		});
		assert.match(
			per100.out[0] ?? "",
			/1,500 looks like kJ: saved as 358.5 kcal|1,500 looks like kJ: saved as 359 kcal/,
		);
		assert.equal(c.json(per100).label_check.typed_per, "100 g");
	} finally {
		await c.close();
	}
});

function loggedDays(to: string, days: number): Entry[] {
	const out: Entry[] = [];
	for (let i = 0; i < days; i++) {
		const day = new Date(Date.parse(`${to}T12:00:00Z`) - i * 86_400_000)
			.toISOString()
			.slice(0, 10);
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
					kcal: 950,
					protein: 55,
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

test("protein per kg is the week's, said 'this week' on 28 days and plain on 7", async () => {
	const weights = Array.from({ length: 10 }, (_, i) => {
		const day = `2026-11-${String(12 + i).padStart(2, "0")}`;
		return { day, kg: 65 - i * 0.05, createdAt: `${day}T07:00:00.000Z` };
	});
	const c = await on({ entries: loggedDays("2026-11-21", 28), weights });
	try {
		const month = await c.call("get_summary", { days: 28 });
		assert.match(
			month.out[0] ?? "",
			/110 g protein a day.*Protein 1.7 g\/kg this week\./,
		);
		const week = await c.call("get_summary", { days: 7 });
		assert.match(week.out[0] ?? "", /Protein 1.7 g\/kg\./);
		assert.doesNotMatch(week.out[0] ?? "", /this week/);
	} finally {
		await c.close();
	}
});
