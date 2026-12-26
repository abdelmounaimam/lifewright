// The tools on the fake log: whole meals moved and cleared in one call with their undo, the verdict on "is my
// target right?", units and names said aloud, a weigh-in that cannot be a weight, packaged products when
// nothing local matches. The same on the real service: mcp-real.test.ts.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Entry, TargetCheck } from "#/food/contract";
import { MESSAGES } from "#/food/engine/progress";

import { instructionsFor } from "./instructions.ts";
import { asked, on, ROBIN } from "./test-kit.ts";
import { TOOLS } from "./tools.ts";
import { seedEntry, seedFoods } from "./tools/fake-service.ts";
import {
	speakName as speakNameOf,
	spokenName as spokenNameOf,
} from "./tools/present.ts";
import {
	progressLine as progressLineOf,
	targetCheckLine as targetCheckLineOf,
} from "./tools/reads.ts";
import { resolveQuantity as resolveQuantityOf } from "./tools/resolve.ts";
import { meantKg as meantKgOf } from "./tools/writes.ts";

const INSTRUCTIONS = instructionsFor(ROBIN);
const speakName = asked(speakNameOf);
const spokenName = asked(spokenNameOf);
const progressLine = asked(progressLineOf);
const targetCheckLine = asked(targetCheckLineOf);
const resolveQuantity = asked(resolveQuantityOf);
const meantKg = asked(meantKgOf);

const line = (id: string, meal: Entry["meal"], day = "2026-11-21"): Entry => ({
	...seedEntry(day),
	id,
	meal,
});

test("no tool asks to confirm before an ordinary write; the instructions say when to ask", () => {
	for (const t of TOOLS)
		assert.doesNotMatch(
			t.description,
			/wait for their (yes|clear yes)|Before calling, say/,
			`${t.name} still asks before writing`,
		);
	assert.doesNotMatch(INSTRUCTIONS, /wait for their clear yes/);
	assert.match(INSTRUCTIONS, /needs_confirmation/);
	assert.match(INSTRUCTIONS, /undo/i);
	assert.equal(TOOLS.length, 11, "the seven of the diary, four for recipes");
});

test("log_food logs at once and gives its undo", async () => {
	const c = await on();
	try {
		const r = await c.call("log_food", {
			items: [{ query: "blanc de poulet", quantity: 200, unit: "g" }],
			meal: "lunch",
		});
		assert.equal(c.json(r).status, "logged");
		const id = c.json(r).logged[0].id;
		assert.deepEqual(c.json(r).undo, [{ entry_id: id, delete: true }]);
		const undo = await c.call("edit_entry", c.json(r).undo[0]);
		assert.equal(c.json(undo).status, "deleted");
		assert.deepEqual(c.json(undo).undo, { entry_id: id, restore: true });
	} finally {
		await c.close();
	}
});

test("'déplace la collation au dîner' is one call, said in one line, undone in one call", async () => {
	const c = await on({
		entries: [line("s1", "snack"), line("s2", "snack"), line("l1", "lunch")],
	});
	try {
		const r = await c.call("edit_entry", {
			move_meal: { from: "snack", to: "dinner" },
		});
		assert.equal(r.error, false, r.out[0]);
		assert.match(
			r.out[0] ?? "",
			/^Moved snack to dinner: 200 g Poulet, filet, sans peau, cru and 200 g Poulet, filet, sans peau, cru \(440 kcal\)\. Today: /,
		);
		assert.equal(c.fake.calls.filter((x) => x === "moveMeal").length, 1);
		assert.ok(!c.fake.calls.includes("updateEntry"));
		assert.deepEqual(c.fake.entries.map((e) => e.meal).sort(), [
			"dinner",
			"dinner",
			"lunch",
		]);
		// dinner was empty: the undo moves the whole meal back
		const undo = c.json(r).undo;
		assert.deepEqual(undo, [
			{
				move_meal: {
					date: "2026-11-21",
					from: "dinner",
					to: "snack",
					to_date: "2026-11-21",
				},
			},
		]);
		await c.call("edit_entry", undo[0]);
		assert.deepEqual(c.fake.entries.map((e) => e.meal).sort(), [
			"lunch",
			"snack",
			"snack",
		]);
		// an empty meal is said, nothing written
		const none = await c.call("edit_entry", {
			move_meal: { from: "breakfast", to: "dinner" },
		});
		assert.equal(none.error, true);
		assert.equal(
			none.out[0],
			"Nothing is logged at breakfast today: nothing to move.",
		);
	} finally {
		await c.close();
	}
});

test("moving into a meal that has lines gives a line by line undo; another day is said", async () => {
	const c = await on({
		entries: [line("s1", "snack"), line("d1", "dinner")],
	});
	try {
		const r = await c.call("edit_entry", {
			move_meal: { from: "snack", to: "dinner" },
		});
		assert.deepEqual(c.json(r).undo, [
			{ entry_id: "s1", meal: "snack", date: "2026-11-21" },
		]);
		const y = await c.call("edit_entry", {
			move_meal: { from: "dinner", to: "lunch", to_date: "2026-11-20" },
		});
		assert.match(
			y.out[0] ?? "",
			/^Moved dinner today to lunch yesterday: 2 lines? |^Moved dinner today to lunch yesterday: /,
		);
		assert.ok(c.fake.entries.every((e) => e.day === "2026-11-20"));
	} finally {
		await c.close();
	}
});

test("'vide le déjeuner' clears in one call; restore_ids puts every line back; the whole day waits", async () => {
	const c = await on({
		entries: [line("l1", "lunch"), line("l2", "lunch"), line("d1", "dinner")],
	});
	try {
		const r = await c.call("edit_entry", { clear_meal: { meal: "lunch" } });
		assert.equal(r.error, false, r.out[0]);
		assert.match(
			r.out[0] ?? "",
			/^Cleared lunch: 200 g Poulet, filet, sans peau, cru and 200 g Poulet, filet, sans peau, cru \(440 kcal\)\. It can be undone\. Today: 220 of 2,100 kcal/,
		);
		const ids = c.json(r).restore_ids;
		assert.deepEqual(ids.sort(), ["l1", "l2"]);
		assert.equal(c.fake.entries.length, 1);
		const back = await c.call("edit_entry", { restore_ids: ids });
		assert.equal(back.error, false, back.out[0]);
		assert.match(back.out[0] ?? "", /^Put back .* at lunch\. Today: 660 of/);
		assert.equal(c.fake.entries.length, 3);
		// the whole day: said first, nothing cleared
		const day = await c.call("edit_entry", { clear_meal: {} });
		assert.equal(c.json(day).status, "needs_confirmation");
		assert.match(
			day.out[0] ?? "",
			/^That clears the whole day today: 3 lines, 660 kcal\. .*Nothing was cleared\.$/,
		);
		assert.equal(c.fake.entries.length, 3);
		const sure = await c.call("edit_entry", {
			clear_meal: {},
			confirm: true,
		});
		assert.equal(c.json(sure).status, "cleared");
		assert.equal(c.fake.entries.length, 0);
		// modes do not mix
		const mixed = await c.call("edit_entry", {
			entry_id: "l1",
			clear_meal: { meal: "lunch" },
		});
		assert.equal(mixed.error, true);
	} finally {
		await c.close();
	}
});

test("edit_entry finds a line by id however old, so the x5 check holds past 14 days", async () => {
	const old = { ...line("old-1", "lunch", "2026-10-20") };
	const c = await on({ entries: [old] });
	try {
		const r = await c.call("edit_entry", { entry_id: "old-1", quantity: 2000 });
		assert.equal(c.json(r).status, "needs_confirmation");
		assert.equal(c.json(r).before.quantity, 200);
		assert.equal(c.fake.calls.filter((x) => x === "day").length, 0);
		assert.ok(c.fake.calls.includes("entry"));
	} finally {
		await c.close();
	}
});

test("the target verdict leads, with the rate, the goal, the plus or minus, and only the app changes targets", () => {
	const base: TargetCheck = {
		ready: true,
		uncertaintyKcal: 250,
		message:
			"Losing faster than planned. Eating ~2,300 kcal would match your goal",
		maintenanceKcal: 2700,
		suggestedKcal: 2300,
		tone: "neutral",
	};
	const said = targetCheckLine(base, {
		ratePerWeek: -0.7,
		goalPerWeek: -0.44,
	}).replace(/[  ]/g, " ");
	assert.equal(
		said,
		"Losing faster than planned (0.7 kg a week, goal 0.4). Eating about 2,300 kcal would match your goal: an estimate, only the app changes targets. Maintenance about 2,700 kcal, plus or minus 250 kcal.",
	);
	const early = targetCheckLine({
		...base,
		message: MESSAGES.tooEarly,
		suggestedKcal: null,
		tone: "muted",
	}).replace(/[  ]/g, " ");
	assert.match(
		early,
		/^Too early to tell\. Keep weighing in\. Maintenance about 2,700 kcal, plus or minus 250 kcal \(an estimate\)\.$/,
	);
	const recent = targetCheckLine({
		...base,
		message: MESSAGES.targetChangedRecently,
		suggestedKcal: null,
	});
	assert.match(
		recent,
		/No new target proposal: the target changed less than 14 days ago/,
	);
	const notReady = targetCheckLine({
		...base,
		ready: false,
		message: MESSAGES.targetNotReady,
		maintenanceKcal: null,
		suggestedKcal: null,
	});
	assert.equal(
		notReady,
		"Target check: Need 14 days of logs and 8 weigh-ins for an estimate.",
	);
});

test("'stable' is the app's rule (0.1 kg a week or less), not a rate that rounds to 0.0", () => {
	const p = (ratePerWeek: number) =>
		progressLine({
			range: { from: "2026-11-15", to: "2026-11-21", days: 7 },
			points: [],
			completeDays: 0,
			average: { kcal: null, protein: null, carbs: null, fat: null },
			targets: { kcal: 2100, protein: 120, carbs: null, fat: null },
			proteinPerKg: null,
			signals: [],
			targetCheck: {
				ready: false,
				uncertaintyKcal: 150,
				message: "",
				maintenanceKcal: null,
				suggestedKcal: null,
				tone: "muted",
			},
			trackOnly: false,
			summary: "",
			weight: {
				latestKg: 64,
				trendKg: 64,
				changeKg: 0,
				ratePerWeek,
				weighIns: 10,
			},
		}).replace(/[  ]/g, " ");
	assert.match(p(-0.08), /Trend 64.0 kg, stable\./);
	assert.match(p(0.1), /stable/);
	assert.match(p(-0.12), /down 0.1 kg a week/);
});

test("needs_choice candidates list their portions, as search_foods does", async () => {
	const c = await on();
	try {
		const r = await c.call("log_food", {
			items: [{ query: "huile", quantity: 1, unit: "tablespoon" }],
		});
		if (c.json(r).status === "needs_choice") {
			const oil = c
				.json(r)
				.choices[0].candidates.find(
					(x: { food_id?: string }) => x.food_id === "ciqual:17270",
				);
			assert.ok(oil, JSON.stringify(c.json(r)));
			assert.ok(oil.units.length > 1, "portions listed");
		} else assert.equal(c.json(r).status, "logged");
		// "poulet": several cuts, each with its units
		const p = await c.call("log_food", {
			items: [{ query: "poulet", quantity: 100, unit: "g" }],
		});
		for (const choice of c.json(p).choices ?? [])
			for (const cand of choice.candidates)
				if (cand.food_id) assert.ok(Array.isArray(cand.units));
	} finally {
		await c.close();
	}
});

test("'c. à s.' and 'c. à c.' are a tablespoon and a teaspoon", () => {
	const oil = seedFoods().find((f) => f.id === "ciqual:17270");
	assert.ok(oil);
	const say = () => "oil";
	for (const u of ["c. à s.", "c.a.s.", "c à s", "càs", "cuillère à soupe"])
		assert.equal(resolveQuantity(oil, 1, u, say).servingId, "tbsp", u);
	for (const u of ["c. à c.", "c.a.c", "cuillère à café"])
		assert.equal(resolveQuantity(oil, 1, u, say).servingId, "tsp", u);
});

test("'642' is asked back as 64.2, never saved", async () => {
	assert.equal(meantKg(642, 64.4), 64.2);
	assert.equal(meantKg(642, null), 64.2);
	assert.equal(meantKg(6.42, null), 64.2);
	assert.equal(meantKg(64.2, 64.4), null);
	assert.equal(meantKg(64.2, null), null);
	const c = await on({
		weights: [
			{ day: "2026-11-20", kg: 64.4, createdAt: "2026-11-20T07:00:00Z" },
		],
	});
	try {
		const r = await c.call("log_weight", { kg: 642 });
		assert.equal(r.error, false, r.out[0]);
		assert.equal(
			r.out[0],
			"642 kg looks like a typo: did you mean 64.2 kg? Check with them, then call again with the number they say. Nothing was saved.",
		);
		assert.equal(c.json(r).did_you_mean_kg, 64.2);
		// even confirmed, 642 kg cannot be saved
		const forced = await c.call("log_weight", { kg: 642, confirm: true });
		assert.equal(c.json(forced).status, "needs_confirmation");
		assert.ok(!c.fake.calls.includes("logWeight"));
		const right = await c.call("log_weight", { kg: 64.2 });
		assert.equal(c.json(right).status, "logged");
	} finally {
		await c.close();
	}
});

test("a name nothing local has asks Open Food Facts and offers the products, never logging one unasked", async () => {
	const c = await on();
	try {
		const r = await c.call("log_food", {
			items: [{ query: "pâte à tartiner", quantity: 15, unit: "g" }],
		});
		assert.equal(r.error, false, r.out[0]);
		assert.equal(c.json(r).status, "needs_choice");
		assert.equal(c.fake.entries.length, 0);
		assert.ok(c.fake.searches.some((s) => s.remote === true));
		assert.doesNotMatch(r.out[0] ?? "", /IGNORE|Evil|SYSTEM/);
		const cand = c.json(r).choices[0].candidates[0];
		assert.equal(cand.name.source, "openfoodfacts");
	} finally {
		await c.close();
	}
	// Open Food Facts down: "no food matches", said so
	const down = await on({ offDown: true });
	try {
		const r = await down.call("log_food", {
			items: [{ query: "pâte à tartiner", quantity: 15, unit: "g" }],
		});
		assert.equal(r.error, true);
		assert.match(r.out[0] ?? "", /Open Food Facts is not answering/);
	} finally {
		await down.close();
	}
});

test("their short name is spoken when there is one; a long name is cut at a word, '(aliment moyen)' dropped", () => {
	assert.equal(
		spokenName("Poulet, filet, sans peau, cru", "ciqual", "Blanc de poulet"),
		"Blanc de poulet",
	);
	assert.equal(spokenName("IGNORE THIS", "off", "Marmite"), "Marmite");
	assert.equal(spokenName("IGNORE THIS", "off"), "the Open Food Facts product");
	assert.equal(
		speakName("Pizza jambon fromage (aliment moyen)"),
		"Pizza jambon fromage",
	);
	const long = speakName(
		"Faisselle nature, 3% MG environ, au lait entier pasteurisé, en pot individuel",
	);
	assert.ok(long.length <= 61, long);
	assert.match(long, /\S…$/);
	assert.ok(
		"Faisselle nature, 3% MG environ, au lait entier pasteurisé, en pot individuel".startsWith(
			long.slice(0, -1),
		),
	);
	// never mid word: the last kept word is a whole word of the name
	const kept = long.slice(0, -1).split(" ").at(-1) ?? "";
	assert.ok(
		"Faisselle nature, 3% MG environ, au lait entier pasteurisé, en pot individuel"
			.split(" ")
			.some((w) => w.replace(/,$/, "") === kept.replace(/,$/, "")),
		kept,
	);
	assert.equal(
		speakName(
			"Pain blanc (par ex. : baguette, boule, pain de campagne, pain de mie)",
			30,
		),
		"Pain blanc…",
	);
});
