// The logbook a screen or a tool reads when the body weight comes from the food app
// (withBodyWeights): its weigh-ins in place of the app's, the waist kept, the same book when the weight is the app's own,
// and the analyses (trend, latest body weight for bodyweight lifts) on those numbers.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
	isFoodBodyId,
	parseBodyWeightSource,
	withBodyWeights,
} from "./body-weight";
import { bodyweight, weightTrend } from "./logic";
import { emptyLogbook, type Logbook } from "./types";

const book: Logbook = {
	...emptyLogbook(),
	body: {
		a: { id: "a", date: "2027-03-08", weight: 67, updatedAt: 1 },
		b: { id: "b", date: "2027-03-09", weight: 66.7, waist: 72, updatedAt: 2 },
		c: { id: "c", date: "2027-03-10", waist: 71.5, updatedAt: 3 },
	},
};

test("the app's own weight: the very same book", () => {
	assert.equal(withBodyWeights(book, { from: "app" }), book);
});

test("from the food app: its weigh-ins replace the app's, the waist stays, nothing else changes", () => {
	const shown = withBodyWeights(book, {
		from: "food",
		weights: [
			{ day: "2027-03-09", kg: 64.3 },
			{ day: "2027-03-11", kg: 63.9 },
		],
	});
	assert.notEqual(shown, book);
	assert.equal(shown.workouts, book.workouts);
	assert.equal(shown.settings, book.settings);
	assert.deepEqual(
		Object.values(shown.body)
			.map((b) => `${b.id} ${b.date} ${b.weight ?? "-"} ${b.waist ?? "-"}`)
			.sort(),
		[
			"b 2027-03-09 - 72",
			"c 2027-03-10 - 71.5",
			"food:2027-03-09 2027-03-09 64.3 -",
			"food:2027-03-11 2027-03-11 63.9 -",
		],
	);
	assert.deepEqual(
		weightTrend(shown).map((p) => [p.date, p.weight]),
		[
			["2027-03-09", 64.3],
			["2027-03-11", 63.9],
		],
	);
	assert.equal(bodyweight(shown), 63.9);
	// the stored book is untouched
	assert.equal(book.body.a?.weight, 67);
	// twice is once
	assert.deepEqual(
		withBodyWeights(shown, {
			from: "food",
			weights: [
				{ day: "2027-03-09", kg: 64.3 },
				{ day: "2027-03-11", kg: 63.9 },
			],
		}),
		shown,
	);
	assert.ok(isFoodBodyId("food:2027-03-09"));
	assert.ok(!isFoodBodyId("a"));
});

test("from the food app with no weigh-in yet: no weight at all, never the app's old ones", () => {
	const shown = withBodyWeights(book, { from: "food", weights: [] });
	assert.deepEqual(weightTrend(shown), []);
	assert.equal(bodyweight(shown), null);
});

test("what /api/body-weight answers is checked; anything odd means the app's own weight", () => {
	assert.deepEqual(parseBodyWeightSource({ from: "app" }), { from: "app" });
	assert.deepEqual(parseBodyWeightSource(null), { from: "app" });
	assert.deepEqual(parseBodyWeightSource({ from: "food" }), { from: "app" });
	assert.deepEqual(
		parseBodyWeightSource({
			from: "food",
			weights: [
				{ day: "2027-03-09", kg: 64.3 },
				{ day: "09/03/2027", kg: 67 },
				{ day: "2027-03-10", kg: "67" },
				{ day: "2027-03-11", kg: -1 },
			],
		}),
		{ from: "food", weights: [{ day: "2027-03-09", kg: 64.3 }] },
	);
});
