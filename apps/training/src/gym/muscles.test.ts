import assert from "node:assert/strict";
import { test } from "node:test";

import { addDays, type ExerciseSummary, type Session } from "./logic.ts";
import { muscleTrends } from "./muscles.ts";
import { TEST_DAYS } from "./plan.test-util.ts";
import type { Muscle } from "./program.ts";

// an exercise of the plan of the tests, renamed and retagged by each test
const BASE = TEST_DAYS[0].exercises[0];

const TODAY = "2027-03-10";

/** A session `daysAgo` days before TODAY with this best. */
const at = (daysAgo: number, best: number, deload = false): Session => ({
	workoutId: `w${daysAgo}`,
	date: addDays(TODAY, -daysAgo),
	sets: [],
	top: null,
	best,
	volume: 0,
	deload,
});

function lift(
	name: string,
	muscles: Muscle[],
	sessions: Session[],
	sets = 3,
	inPlan = true,
): ExerciseSummary {
	return {
		name,
		ex: { ...BASE, key: name, name, muscles, sets },
		// oldest first, as summaries() gives them
		sessions: [...sessions].sort((a, b) => a.date.localeCompare(b.date)),
		last: sessions.at(-1) ?? null,
		change: null,
		stalled: false,
		flat: false,
		inPlan,
	};
}

const trendOf = (list: ExerciseSummary[], m: Muscle) => {
	const t = muscleTrends(list, TODAY).find((x) => x.muscle === m);
	assert.ok(t);
	return t;
};
const close = (a: number | null, b: number) => {
	assert.ok(a != null, "expected a number");
	assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
};

test("one entry per muscle, in the order of MUSCLE_LABEL", () => {
	const t = muscleTrends([], TODAY);
	assert.equal(t.length, 11);
	assert.equal(t[0].muscle, "shoulders");
	assert.equal(t[10].muscle, "grip");
});

test("a lift up 10% gives its muscle +10% and tone up", () => {
	const t = trendOf(
		[lift("Bench", ["chest"], [at(30, 100), at(2, 110)])],
		"chest",
	);
	close(t.change, 0.1);
	assert.equal(t.percent, 10);
	assert.equal(t.tone, "up");
	close(t.lifts[0].change, 0.1);
});

test("two lifts weighted 3 and 1: a weighted geometric mean", () => {
	const t = trendOf(
		[
			lift("Bench", ["chest"], [at(30, 100), at(2, 110)], 3),
			lift("Fly", ["chest"], [at(30, 100), at(2, 90)], 1),
		],
		"chest",
	);
	close(t.change, Math.exp((3 * Math.log(1.1) + Math.log(0.9)) / 4) - 1);
	assert.deepEqual(
		t.lifts.map((l) => l.summary.name),
		["Bench", "Fly"],
	);
});

test("deload sessions are ignored", () => {
	const t = trendOf(
		[lift("Squat", ["quads"], [at(30, 100), at(9, 105), at(2, 80, true)])],
		"quads",
	);
	close(t.change, 0.05);
});

test("a lift not trained for 5 weeks is left out of the mean", () => {
	const t = trendOf(
		[
			lift("Bench", ["chest"], [at(30, 100), at(2, 106)]),
			lift("Dips", ["chest"], [at(60, 100), at(35, 70)]),
		],
		"chest",
	);
	close(t.change, 0.06);
	const dips = t.lifts.find((l) => l.summary.name === "Dips");
	assert.equal(dips?.change, null);
});

test("a lift newer than 4 weeks is compared to its first session", () => {
	const t = trendOf(
		[lift("Row", ["back"], [at(20, 100), at(13, 102), at(2, 104)])],
		"back",
	);
	close(t.change, 0.04);
});

test("a single session gives no change", () => {
	const t = trendOf([lift("Row", ["back"], [at(2, 100)])], "back");
	assert.equal(t.change, null);
	assert.equal(t.tone, "none");
	assert.equal(t.lifts.length, 1);
});

test("a lift tagged with two muscles counts for both", () => {
	const list = [lift("Bench", ["chest", "triceps"], [at(30, 100), at(2, 105)])];
	close(trendOf(list, "chest").change, 0.05);
	close(trendOf(list, "triceps").change, 0.05);
});

test("a change that rounds to 0% is flat", () => {
	const t = trendOf(
		[lift("Curl", ["biceps"], [at(30, 100), at(2, 100.4)])],
		"biceps",
	);
	assert.equal(t.percent, 0);
	assert.equal(t.tone, "flat");
	const down = trendOf(
		[lift("Curl", ["biceps"], [at(30, 100), at(2, 99.7)])],
		"biceps",
	);
	assert.equal(down.percent, 0);
	assert.ok(Object.is(down.percent, 0), "no negative zero");
	assert.equal(down.tone, "flat");
});

test("a muscle without lifts has tone none and no chart", () => {
	const t = trendOf(
		[lift("Bench", ["chest"], [at(30, 100), at(2, 110)])],
		"calves",
	);
	assert.equal(t.change, null);
	assert.equal(t.percent, null);
	assert.equal(t.tone, "none");
	assert.deepEqual(t.lifts, []);
	assert.deepEqual(t.weeks, []);
});

test("a plan lift never done: planned, with nothing behind it yet", () => {
	const t = trendOf([lift("Dead Hang", ["grip"], [])], "grip");
	assert.equal(t.planned, true);
	assert.equal(t.tone, "none");
	assert.deepEqual(t.lifts, []);
	const old = lift("Old hang", ["grip"], [at(40, 60)], 2, false);
	assert.equal(trendOf([old], "grip").planned, false);
});

test("with a stable set of lifts, the chart's 4-week ratio is 1 + change", () => {
	// trained every week for 9 weeks, on the weekday of TODAY
	const weekly = (start: number, gain: number) =>
		Array.from({ length: 9 }, (_, k) => at(7 * (8 - k), start + gain * k));
	const t = trendOf(
		[
			lift("Bench", ["chest"], weekly(100, 2), 3),
			lift("Fly", ["chest"], weekly(40, -0.5), 2),
		],
		"chest",
	);
	assert.equal(t.weeks.length, 9);
	assert.equal(t.weeks[0].index, 1);
	assert.equal(t.weeks[8].date, TODAY);
	const ratio = t.weeks[8].index / t.weeks[4].index;
	assert.ok(t.change != null);
	close(ratio, 1 + t.change);
});

test("the weekly index holds over a week without training and starts at the first value", () => {
	// sessions 3 weeks ago and today: the value of 3 weeks ago still counts 1 and 2 weeks later
	const t = trendOf(
		[lift("Squat", ["quads"], [at(21, 100), at(0, 110)])],
		"quads",
	);
	assert.deepEqual(
		t.weeks.map((w) => w.date),
		[21, 14, 7, 0].map((d) => addDays(TODAY, -d)),
	);
	assert.deepEqual(
		t.weeks.map((w) => Math.round(w.index * 1000) / 1000),
		[1, 1, 1, 1.1],
	);
});

test("lifts in the plan first, then by planned sets, then by name", () => {
	const t = trendOf(
		[
			lift("Old press", ["shoulders"], [at(5, 50)], 4, false),
			lift("Raise", ["shoulders"], [at(5, 20)], 2),
			lift("Arnold", ["shoulders"], [at(5, 30)], 2),
			lift("Press", ["shoulders"], [at(5, 60)], 3),
			lift("Never done", ["shoulders"], [], 3),
		],
		"shoulders",
	);
	assert.deepEqual(
		t.lifts.map((l) => l.summary.name),
		["Press", "Arnold", "Raise", "Old press"],
	);
});
