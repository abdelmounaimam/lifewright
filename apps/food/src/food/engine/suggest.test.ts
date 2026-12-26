// What to cook next (suggest.ts), on the real book and the real Ciqual file: the meal
// and its budget, what they have at home, time, kitchen, taste, variety, and that a day's answer is stable.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { addDays } from "@lifewright/app/dates";

import type {
	DayView,
	Equipment,
	Meal,
	RecipeAbout,
	SuggestRecipesInput,
} from "#/food/contract";
import { RECIPES } from "#/food/recipes/book";
import { CIQUAL, ciqualFood } from "#/food/sources/ciqual";

import { dayView } from "./day";
import type { RecipeFoods } from "./recipes";
import {
	mealBudget,
	namesFood,
	nextMeal,
	SUGGEST,
	suggestRecipes,
} from "./suggest";
import { FORMAT, TARGETS } from "./test-kit";

const DAY = "2026-12-20";
const at = (time: string, day = DAY) => new Date(`${day}T${time}:00+01:00`);
const SMALL: Equipment[] = ["pan", "pot", "microwave"];

const byId = new Map(
	CIQUAL.foods.map((r) => {
		const f = ciqualFood(r, "2025-11-03T00:00:00.000Z");
		return [f.id, f];
	}),
);
const foods: RecipeFoods = (id) => {
	const f = byId.get(id);
	return (
		f && {
			food: f,
			hit: {
				...f,
				kcalPer100: f.per100.kcal,
				proteinPer100: f.per100.protein,
				lastUse: null,
				origin: "ciqual",
			},
		}
	);
};

/** A day with this much left, and these meals logged. */
function view(
	left: { kcal: number | null; protein: number | null },
	logged: Meal[] = [],
	o: { trackOnly?: boolean; day?: string } = {},
): DayView {
	const day = o.day ?? DAY;
	const v = dayView({
		format: FORMAT,
		day,
		today: day,
		entries: [],
		yesterday: [],
		targets: TARGETS,
		trackOnly: o.trackOnly ?? false,
		markedComplete: false,
		weight: null,
	});
	return {
		...v,
		left,
		meals: v.meals.map((m) =>
			logged.includes(m.meal) ? { ...m, entries: [{} as never] } : m,
		),
	};
}

const EVENING: Meal[] = ["breakfast", "lunch", "snack"];
const LEFT = { kcal: 820, protein: 48 };

function ask(
	q: SuggestRecipesInput = {},
	o: {
		v?: DayView;
		time?: string;
		equipment?: Equipment[];
		about?: Record<string, Partial<RecipeAbout>>;
	} = {},
) {
	const v = o.v ?? view(LEFT, EVENING);
	return suggestRecipes({
		ask: q,
		at: at(o.time ?? "19:30", v.day),
		view: v,
		recipes: RECIPES,
		foods,
		equipment: o.equipment ?? SMALL,
		timeZone: "Europe/Berlin",
		format: FORMAT,
		about: (id) => ({
			own: false,
			rating: null,
			lastLogged: null,
			...o.about?.[id],
		}),
		near: Object.entries(o.about ?? {}).flatMap(([recipeId, a]) =>
			a.lastLogged ? [{ recipeId, day: a.lastLogged }] : [],
		),
	});
}
const ids = (s: ReturnType<typeof ask>) => s.picks.map((p) => p.card.id);

describe("which meal, and what it can take", () => {
	test("the first meal with nothing logged from the clock's on, null when all are", () => {
		assert.equal(nextMeal(view(LEFT), "lunch"), "lunch");
		// after lunch, dinner is what there is to plan; a snack is proposed at snack time only
		assert.equal(nextMeal(view(LEFT, ["lunch"]), "lunch"), "dinner");
		assert.equal(nextMeal(view(LEFT, ["lunch"]), "snack"), "snack");
		assert.equal(nextMeal(view(LEFT, ["snack"]), "snack"), "dinner");
		assert.equal(nextMeal(view(LEFT, ["dinner"]), "dinner"), null);
	});

	test("what is left is shared with the later empty meals only", () => {
		const full = mealBudget(view(TARGETS), "breakfast");
		assert.equal(Math.round(full.kcal ?? 0), 525);
		assert.equal(Math.round(full.protein ?? 0), 30);
		// dinner is the last one: everything left
		assert.deepEqual(mealBudget(view(LEFT, EVENING), "dinner"), LEFT);
		// dinner already logged: lunch shares with the snack only
		const lunch = mealBudget(
			view({ kcal: 900, protein: 45 }, ["dinner"]),
			"lunch",
		);
		assert.equal(Math.round(lunch.kcal ?? 0), 700);
	});

	test("an evening with nothing logged is not a dinner of a whole day", () => {
		const b = mealBudget(view(TARGETS), "dinner");
		assert.equal(Math.round(b.kcal ?? 0), 945);
		assert.equal(Math.round(b.protein ?? 0), 54);
	});

	test("a full day still has a light meal; no target or Track only: no figure", () => {
		assert.deepEqual(mealBudget(view({ kcal: -50, protein: -10 }), "dinner"), {
			kcal: SUGGEST.minKcal,
			protein: 0,
		});
		assert.deepEqual(
			mealBudget(view({ kcal: null, protein: 20 }, EVENING), "dinner"),
			{ kcal: null, protein: 20 },
		);
		const quiet = ask({}, { v: view(LEFT, EVENING, { trackOnly: true }) });
		assert.deepEqual(quiet.budget, { kcal: null, protein: null });
		assert.equal(quiet.picks.length, 3);
		for (const p of quiet.picks)
			assert.doesNotMatch(p.reasons.join(), /share|kcal/);
	});

	test("the meal follows the clock and the log, or what is asked", () => {
		assert.equal(ask({}, { time: "12:30", v: view(LEFT) }).meal, "lunch");
		assert.equal(ask({ meal: "snack" }).meal, "snack");
	});
});

describe("the picks", () => {
	test("three for the meal, each with a reason, all cookable here", () => {
		for (const meal of ["breakfast", "lunch", "snack", "dinner"] as const) {
			const s = ask({ meal });
			assert.equal(s.picks.length, 3, meal);
			for (const p of s.picks) {
				assert.ok(p.card.meals.includes(meal));
				assert.ok(p.card.canCook);
				assert.ok(p.card.equipment.every((e) => SMALL.includes(e)));
				assert.ok(p.reasons.length >= 1 && p.reasons.length <= 2);
			}
		}
	});

	test("the same day answers the same; another day changes", () => {
		assert.deepEqual(ask(), ask());
		const week = new Set(
			[0, 1, 2, 3, 4, 5, 6].map((n) =>
				ids(
					ask({}, { v: view(LEFT, EVENING, { day: addDays(DAY, n) }) }),
				).join(),
			),
		);
		assert.ok(week.size >= 4, `${week.size} different evenings in a week`);
	});

	test("three picks are not three times the same protein", () => {
		for (let n = 0; n < 14; n++) {
			const s = ask({}, { v: view(LEFT, EVENING, { day: addDays(DAY, n) }) });
			assert.ok(new Set(s.picks.map((p) => p.card.protein)).size >= 2);
		}
	});

	test("what they have: only recipes using some of it, the best match first", () => {
		const s = ask({ have: ["poulet", "courgettes", "licorne"] });
		assert.deepEqual(s.picks[0]?.uses, ["poulet", "courgettes"]);
		assert.match(s.picks[0]?.reasons[0] ?? "", /^uses your poulet and courg/);
		assert.ok(s.picks.every((p) => p.uses.length > 0));
		assert.deepEqual(s.unmatched, ["licorne"]);
		assert.deepEqual(ids(ask({ have: ["licorne"] })), []);
		const fish = ask({ have: ["poisson"] });
		assert.ok(fish.picks.every((p) => p.card.protein === "fish"));
	});

	test("words match whole names, plural or not, accents or not", () => {
		const names = ["Œuf cru", "Filet de poulet", "Riz blanc, cru"];
		for (const w of ["oeufs", "œuf", "le poulet", "filet de poulet", "riz"])
			assert.ok(namesFood(w, names), w);
		for (const w of ["poule", "riz complet", "", "de"])
			assert.ok(!namesFood(w, names), w);
	});

	test("short of time: a quicker way of the same dish counts, slower ones go", () => {
		const s = ask({ maxMinutes: 20 });
		assert.ok(s.picks.length > 0);
		assert.ok(s.picks.every((p) => p.card.minutes <= 20));
		assert.deepEqual(ids(ask({ maxMinutes: 1 })), []);
	});

	test("an empty kitchen still has the recipes that need nothing", () => {
		const s = ask({ meal: "snack" }, { equipment: [] });
		assert.ok(s.picks.length > 0);
		assert.ok(s.picks.every((p) => p.card.equipment.length === 0));
	});

	test("dropped is never there, kept comes up, just eaten steps back", () => {
		const first = ids(ask());
		const [top] = first;
		assert.ok(top);
		assert.ok(
			!ids(ask({}, { about: { [top]: { rating: "drop" } } })).includes(top),
		);
		assert.ok(
			!ids(
				ask({}, { about: { [top]: { lastLogged: addDays(DAY, -1) } } }),
			).includes(top),
		);
		const other = ids(ask({ exclude: first }))[0] as string;
		const kept = ask({}, { about: { [other]: { rating: "keep" } } });
		const pick = kept.picks.find((p) => p.card.id === other);
		assert.ok(pick?.reasons.includes("one you keep"));
	});

	test("exclude gives others until none is left", () => {
		const seen: string[] = [];
		for (;;) {
			const s = ask({ exclude: seen, limit: 6 });
			assert.ok(s.picks.every((p) => !seen.includes(p.card.id)));
			seen.push(...ids(s));
			if (!s.more) break;
		}
		const dinners = RECIPES.filter((r) => r.meals.includes("dinner"));
		assert.equal(seen.length, dinners.length);
	});

	test("over the share is said as a figure, never refused", () => {
		const s = ask({}, { v: view({ kcal: 100, protein: 10 }, EVENING) });
		assert.equal(s.picks.length, 3);
		for (const p of s.picks)
			assert.match(
				p.reasons[0] ?? "",
				/^about \d+\skcal over this meal’s share$/,
			);
	});
});
