import assert from "node:assert/strict";
import { test } from "node:test";

import { FORMAT } from "#/food/engine/test-kit";

import {
	aboutChips,
	bookSearch,
	cardLine,
	defaultLogMeal,
	equipmentWords,
	extrasLine,
	groupRecipes,
	hiddenLine,
	inFilter,
	logDayOptions,
	logToast,
	minutesText,
	missingEquipment,
	needsLine,
	orderCards,
	portionsText,
	reasonsLine,
	recipeGroup,
	scaledQuantity,
	shownFilter,
	showsIdeas,
	tagChips,
	timeLine,
} from "./recipe-logic";

const NB = "\u00a0";
/** a number glued to its unit by a no-break space: "40 min" */
const nb = (s: string) => s.replace(/(\d) (?=kcal|g|min|h)/g, `$1${NB}`);

test("scaledQuantity: whole grams, scaled by servings, never 0 for a used food", () => {
	assert.equal(scaledQuantity(400, 2, 2), 400);
	assert.equal(scaledQuantity(400, 2, 1), 200);
	assert.equal(scaledQuantity(400, 2, 3), 600);
	assert.equal(scaledQuantity(180, 4, 1), 45);
	// 10 g of oil for 4, cooked for 3: 7.5 rounds to 8
	assert.equal(scaledQuantity(10, 4, 3), 8);
	// 1 g for 4 cooked for 1 is 0.25: still 1 g, never "0 g"
	assert.equal(scaledQuantity(1, 4, 1), 1);
	assert.equal(scaledQuantity(0, 2, 2), 0);
});

test("defaultLogMeal: the meal they came for, else the clock's when it fits, else the first", () => {
	assert.equal(defaultLogMeal(["lunch", "dinner"], "dinner"), "dinner");
	assert.equal(defaultLogMeal(["lunch", "dinner"], "breakfast"), "lunch");
	assert.equal(defaultLogMeal(["breakfast"], "snack"), "breakfast");
	assert.equal(defaultLogMeal(["lunch"], "lunch", "snack"), "snack");
	assert.equal(defaultLogMeal([], "snack"), "snack");
});

test("logDayOptions: today and tomorrow, plus the day they came for", () => {
	assert.deepEqual(logDayOptions("2026-12-09"), ["2026-12-09", "2026-12-10"]);
	assert.deepEqual(logDayOptions("2026-12-09", "2026-12-10"), [
		"2026-12-09",
		"2026-12-10",
	]);
	assert.deepEqual(logDayOptions("2026-12-09", "2026-12-07"), [
		"2026-12-07",
		"2026-12-09",
		"2026-12-10",
	]);
	// past the diary's last day: not offered
	assert.deepEqual(logDayOptions("2026-12-09", "2026-12-20"), [
		"2026-12-09",
		"2026-12-10",
	]);
});

test("hiddenLine: how many are hidden and what they need, together", () => {
	const have = ["pan", "pot", "microwave"] as const;
	assert.equal(hiddenLine([], [...have]), null);
	assert.equal(
		hiddenLine([{ equipment: ["oven", "pot"] }], [...have]),
		"1 more needs an oven",
	);
	assert.equal(
		hiddenLine(
			[
				{ equipment: ["oven"] },
				{ equipment: ["air_fryer"] },
				{ equipment: ["oven", "pot"] },
				{ equipment: ["oven"] },
			],
			[...have],
		),
		"4 more need an oven or an air fryer",
	);
	assert.equal(
		hiddenLine([{ equipment: ["pan"] }, { equipment: ["oven"] }], ["pot"]),
		"2 more need a pan or an oven",
	);
	// their kitchen unknown: everything they need
	assert.equal(
		hiddenLine([{ equipment: ["pot", "oven"] }], null),
		"1 more needs a pot or an oven",
	);
});

test("equipment words and the needs line", () => {
	assert.deepEqual(missingEquipment(["oven", "pot"], ["pot"]), ["oven"]);
	assert.deepEqual(missingEquipment(["oven", "pan"], []), ["pan", "oven"]);
	assert.equal(equipmentWords(["oven"], "and"), "an oven");
	assert.equal(
		equipmentWords(["pan", "pot", "oven"], "or"),
		"a pan, a pot or an oven",
	);
	assert.equal(needsLine(["oven"]), "Needs an oven");
	assert.equal(needsLine(["pan", "oven"]), "Needs a pan and an oven");
});

test("filters and groups", () => {
	assert.ok(inFilter(["lunch"], "main"));
	assert.ok(inFilter(["dinner"], "main"));
	assert.ok(!inFilter(["breakfast"], "main"));
	assert.ok(inFilter(["breakfast"], "all"));
	assert.ok(inFilter(["breakfast", "snack"], "snack"));
	assert.equal(recipeGroup(["dinner", "lunch"]), "main");
	assert.equal(recipeGroup(["snack", "breakfast"]), "snack");
	const g = groupRecipes([
		{ id: "a", meals: ["lunch" as const] },
		{ id: "b", meals: ["breakfast" as const] },
		{ id: "c", meals: ["dinner" as const] },
	]);
	assert.deepEqual(
		g.map((x) => [x.group, x.cards.map((c) => c.id)]),
		[
			["breakfast", ["b"]],
			["main", ["a", "c"]],
		],
	);
});

test("lines of a row and a page", () => {
	assert.equal(
		cardLine(FORMAT, {
			perServing: { kcal: 834.4, protein: 65.2 },
			minutes: 40,
		}),
		nb("834 kcal · 65 g protein · 40 min"),
	);
	assert.equal(minutesText(60), nb("1 h"));
	assert.equal(minutesText(75), nb("1 h 15 min"));
	assert.equal(
		timeLine({ prepMinutes: 15, cookMinutes: 25 }),
		nb("Prep 15 min · Cook 25 min"),
	);
	assert.equal(timeLine({ prepMinutes: 5, cookMinutes: 0 }), nb("Prep 5 min"));
	assert.deepEqual(tagChips(["vegetarian", "box"]), [
		"Keeps for a lunch box",
		"Vegetarian",
	]);
	assert.equal(
		extrasLine(["Curry", "Cumin", "Ail", "Sel"]),
		"Also: curry, cumin, ail, sel",
	);
	assert.equal(extrasLine([]), null);
});

test("portions and the toast", () => {
	assert.equal(portionsText(FORMAT, 1), "1 portion");
	assert.equal(portionsText(FORMAT, 1.5), "1.5 portions");
	assert.equal(portionsText(FORMAT, 0.5), "0.5 portions");
	assert.equal(
		logToast(FORMAT, 1, "Dhal de lentilles", "dinner"),
		"Logged 1 portion of Dhal de lentilles to dinner",
	);
});

test("the addresses keep only what they know", () => {
	assert.deepEqual(
		bookSearch({ meal: "dinner", day: "2026-12-09", all: "1", x: 2 }),
		{ meal: "dinner", day: "2026-12-09", all: 1 },
	);
	assert.deepEqual(
		bookSearch({ meal: "brunch", day: "soon", filter: "x" }),
		{},
	);
	assert.equal(shownFilter({}), "all");
	assert.equal(shownFilter({ meal: "dinner" }), "main");
	assert.equal(shownFilter({ meal: "dinner", filter: "all" }), "all");
});

test("their layer: kept first, then their own, not for me last; chips say it", () => {
	const card = (id: string, own: boolean, rating: "keep" | "drop" | null) => ({
		id,
		own,
		rating,
	});
	assert.deepEqual(
		orderCards([
			card("a", false, "drop"),
			card("b", false, null),
			card("c", true, null),
			card("d", false, "keep"),
			card("e", false, null),
		]).map((c) => c.id),
		["d", "c", "b", "e", "a"],
	);
	assert.deepEqual(aboutChips({ own: true, rating: "keep" }), [
		"Yours",
		"Kept",
	]);
	assert.deepEqual(aboutChips({ own: false, rating: null }), []);
});

test("the ideas show for the day on screen, under a meal with nothing logged", () => {
	const meals = [
		{ meal: "lunch" as const, entries: [{}] },
		{ meal: "dinner" as const, entries: [] },
	] as unknown as Parameters<typeof showsIdeas>[1]["meals"];
	const view = { day: "2026-12-09", meals };
	assert.equal(showsIdeas({ day: "2026-12-09", meal: "dinner" }, view), true);
	assert.equal(showsIdeas({ day: "2026-12-09", meal: "lunch" }, view), false);
	assert.equal(showsIdeas({ day: "2026-12-08", meal: "dinner" }, view), false);
	assert.equal(showsIdeas(null, view), false);
	assert.equal(
		reasonsLine(["one you keep", "high in protein"]),
		"One you keep · high in protein",
	);
	// the time is on the line above
	assert.equal(reasonsLine([`ready in 15${NB}min`]), "");
});
