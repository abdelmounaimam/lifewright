import assert from "node:assert/strict";
import { test } from "node:test";

import type { DayPoint, ProgressView } from "#/food/contract";
import { NBSP } from "#/food/engine";
import { FORMAT } from "#/food/engine/test-kit";

import {
	barKind,
	barValue,
	dateTicks,
	legendTarget,
	rangeView,
	shownRange,
	shownTrend,
	stepBar,
	targetGapsLine,
	targetInputsLine,
	todayCounts,
	verdictText,
	weightPoints,
	weightRanges,
} from "./day-bars";

const point = (p: Partial<DayPoint>): DayPoint => ({
	day: "2026-11-18",
	status: "complete",
	targetKcal: 2100,
	targetProtein: 120,
	kcal: 1950,
	protein: 96,
	carbs: 230,
	fat: 70,
	weightKg: null,
	trendKg: null,
	...p,
});

test("a day not logged is a tick, today is outlined, the rest by status", () => {
	const today = "2026-11-21";
	assert.equal(barKind(point({ status: "empty", kcal: 0 }), today), "missing");
	assert.equal(barKind(point({ status: "partial" }), today), "partial");
	assert.equal(barKind(point({}), today), "complete");
	assert.equal(
		barKind(point({ day: today, status: "complete" }), today),
		"today",
	);
	assert.equal(barKind(point({ day: "2026-11-22" }), today), "future");
});

test("bars read against the day's own target", () => {
	assert.deepEqual(barValue(point({}), "kcal"), { value: 1950, target: 2100 });
	assert.deepEqual(barValue(point({}), "protein"), { value: 96, target: 120 });
	assert.deepEqual(barValue(point({ targetProtein: 110 }), "protein"), {
		value: 96,
		target: 110,
	});
	assert.deepEqual(barValue(point({ targetProtein: null }), "protein"), {
		value: 96,
		target: null,
	});
});

test("no trend under 5 weigh-ins, even when a trend value comes", () => {
	const w = (weighIns: number, trendKg: number | null) =>
		({
			latestKg: 63.6,
			trendKg,
			changeKg: null,
			ratePerWeek: null,
			weighIns,
		}) satisfies ProgressView["weight"];
	assert.equal(shownTrend(w(1, 63.6)), null);
	assert.equal(shownTrend(w(4, 63.6)), null);
	assert.equal(shownTrend(w(5, null)), null);
	assert.equal(shownTrend(w(5, 63.4)), 63.4);
});

test("today counts with DayView's rule: outlined until it counts, then a logged bar", () => {
	const today = "2026-11-21";
	// complete by its meals but not marked: does not count yet
	const p = point({ day: today, status: "complete", countsInAverages: false });
	assert.equal(todayCounts(p), false);
	assert.equal(barKind(p, today, todayCounts(p)), "today");
	// marked by hand
	const marked = { ...p, countsInAverages: true };
	assert.equal(barKind(marked, today, todayCounts(marked)), "complete");
	assert.equal(todayCounts(undefined), false);
});

const range = (to: string, n: number) =>
	Array.from({ length: n }, (_, i) => {
		const d = new Date(`${to}T12:00:00Z`);
		d.setUTCDate(d.getUTCDate() - (n - 1 - i));
		return d.toISOString().slice(0, 10);
	});

test("date ticks: Mondays over 4 weeks, every third Monday over 12, months over a year", () => {
	// 21 Nov 2026 is a Saturday
	const m = dateTicks(FORMAT, range("2026-11-21", 28));
	assert.deepEqual(
		m.map((t) => t.label),
		["26 Oct", "2 Nov", "9 Nov", "16 Nov"],
	);
	const q = dateTicks(FORMAT, range("2026-11-21", 84));
	assert.equal(q.length, 4);
	assert.equal(q.at(-1)?.label, "16 Nov");
	assert.deepEqual(
		q.map((t) => t.label),
		["14 Sep", "5 Oct", "26 Oct", "16 Nov"],
	);
	const y = dateTicks(FORMAT, range("2026-11-21", 365));
	assert.deepEqual(
		y.map((t) => t.label),
		["Feb", "May", "Aug", "Nov"],
	);
	const days = range("2026-11-21", 365);
	assert.equal(days[y[0].index], "2026-02-01");
	// a January carries its year
	assert.deepEqual(
		dateTicks(FORMAT, range("2027-01-10", 365)).map((t) => t.label),
		["Apr", "Jul", "Oct", "Jan 2027"],
	);
});

test("weight ranges are the last days of the year view", () => {
	const pts = range("2026-11-21", 365).map((day) => point({ day }));
	assert.equal(weightPoints(pts, "28").length, 28);
	assert.equal(weightPoints(pts, "84")[0].day, "2026-08-30");
	assert.equal(weightPoints(pts, "365").length, 365);
});

test("the long range starts at the first weigh-in and reads All when it is younger than a year", () => {
	const days = range("2026-11-21", 365);
	// weigh-ins over the last 35 days only
	const young = days.map((day, i) =>
		point({ day, weightKg: i >= 330 ? 64 : null }),
	);
	assert.equal(weightPoints(young, "365").length, 35);
	assert.equal(weightPoints(young, "365")[0].day, days[330]);
	// the fixed ranges keep their length
	assert.equal(weightPoints(young, "28").length, 28);
	assert.equal(weightPoints(young, "84").length, 84);
	// weighed for 5 weeks: no "12 weeks" that All would undercut
	assert.deepEqual(
		weightRanges(young).map((r) => r.label),
		["4 weeks", "All"],
	);
	// weighed from the start of the year view: a full year, labelled so
	const old = days.map((day, i) =>
		point({ day, weightKg: i % 3 === 0 ? 64 : null }),
	);
	assert.equal(weightPoints(old, "365").length, 365);
	assert.equal(weightRanges(old)[2].label, "1 year");
	// no weigh-in at all: nothing to cut
	const none = days.map((day) => point({ day }));
	assert.equal(weightPoints(none, "365").length, 365);
	assert.equal(weightRanges(none)[2].label, "1 year");
});

test("never a range longer than their weigh-ins: All is never shorter than 12 weeks", () => {
	const days = range("2026-11-21", 365);
	const since = (n: number) =>
		days.map((day, i) => point({ day, weightKg: i >= 365 - n ? 64 : null }));
	const labels = (n: number) => weightRanges(since(n)).map((r) => r.label);
	assert.deepEqual(labels(20), ["4 weeks"]);
	assert.deepEqual(labels(28), ["4 weeks"]);
	assert.deepEqual(labels(60), ["4 weeks", "All"]);
	assert.deepEqual(labels(84), ["4 weeks", "All"]);
	assert.deepEqual(labels(120), ["4 weeks", "12 weeks", "All"]);
	// All over 120 days is longer than 12 weeks
	assert.equal(weightPoints(since(120), "365").length, 120);
	// a range no longer offered falls back to the longest one offered
	assert.equal(shownRange("84", weightRanges(since(60))), "365");
	assert.equal(shownRange("365", weightRanges(since(20))), "28");
	assert.equal(shownRange("84", weightRanges(since(120))), "84");
});

test("the legend dates the target when it changed inside the window", () => {
	const days = range("2026-11-21", 28);
	const pts = days.map((day, i) =>
		point({ day, targetKcal: i < 20 ? 2100 : 1950, targetProtein: 120 }),
	);
	assert.deepEqual(legendTarget(pts, "kcal"), {
		target: 1950,
		since: days[20],
	});
	// protein did not change: no date
	assert.deepEqual(legendTarget(pts, "protein"), { target: 120, since: null });
	// days with no target are skipped, at the end and inside
	const gaps = pts.map((p, i) =>
		i === 27 || i === 20 ? { ...p, targetKcal: null } : p,
	);
	assert.deepEqual(legendTarget(gaps, "kcal"), {
		target: 1950,
		since: days[21],
	});
	// no target at all (Track only)
	assert.equal(
		legendTarget(
			pts.map((p) => ({ ...p, targetKcal: null })),
			"kcal",
		),
		null,
	);
});

test("arrow keys move one day, never past today", () => {
	assert.equal(stepBar("ArrowLeft", 5, 27), 4);
	assert.equal(stepBar("ArrowLeft", 0, 27), 0);
	assert.equal(stepBar("ArrowRight", 27, 27), 27);
	assert.equal(stepBar("ArrowRight", 3, 27), 4);
	assert.equal(stepBar("Home", 9, 27), 0);
	assert.equal(stepBar("End", 9, 27), 27);
	assert.equal(stepBar("Enter", 9, 27), null);
	assert.equal(stepBar("ArrowLeft", 0, -1), null);
});

test("what the target check rests on, in one line, parts left out when unknown", () => {
	const nb = (x: string) =>
		x
			.replaceAll(" kcal", `${NBSP}kcal`)
			.replaceAll(" kg a week", `${NBSP}kg a week`);
	const line = targetInputsLine(FORMAT, {
		intakeKcal: 1983,
		completeDays: 18,
		windowDays: 21,
		ratePerWeek: -0.36,
		goalRatePerWeek: -0.32,
	});
	assert.ok(line?.startsWith("From 1,983"));
	assert.ok(
		line?.endsWith(nb("days · weight down 0.4 kg a week, goal down 0.3")),
	);
	assert.equal(
		targetInputsLine(FORMAT, {
			intakeKcal: null,
			completeDays: 0,
			windowDays: 21,
			ratePerWeek: 0.1,
			goalRatePerWeek: 0,
		}),
		// within the stable tolerance: words, never "+0.1 kg/week" or "0.0 kg/week"
		"weight stable, goal stable",
	);
	assert.equal(
		targetInputsLine(FORMAT, {
			intakeKcal: null,
			completeDays: 0,
			windowDays: 21,
			ratePerWeek: 0.32,
			goalRatePerWeek: 0.25,
		}),
		nb("weight up 0.3 kg a week, goal up 0.3"),
	);
	assert.equal(
		targetInputsLine(FORMAT, {
			intakeKcal: null,
			completeDays: 0,
			windowDays: 21,
			ratePerWeek: null,
			goalRatePerWeek: null,
		}),
		null,
	);
	assert.equal(targetInputsLine(FORMAT, null), null);
});

test("the target check, not ready: what it has so far over its 21 days", () => {
	const days = range("2026-11-21", 28);
	const pts = days.map((day, i) =>
		point({ day, weightKg: i % 9 === 0 ? 64 : null }),
	);
	const inputs = {
		intakeKcal: 1950,
		completeDays: 9,
		windowDays: 21,
		ratePerWeek: null,
		goalRatePerWeek: null,
	};
	// weigh-ins on days 0, 9, 18, 27: the last 21 days (7 to 27) hold 9, 18 and 27
	assert.equal(
		targetGapsLine(inputs, pts),
		"9 of 21 days complete · 3 weigh-ins",
	);
	assert.equal(
		targetGapsLine({ ...inputs, completeDays: 1 }, pts.slice(-1)),
		"1 of 21 days complete · 1 weigh-in",
	);
	assert.equal(targetGapsLine(null, pts), null);
	// what the message already says is not repeated under it
	assert.equal(
		targetGapsLine(
			inputs,
			pts,
			"9 of 21 days complete, 15 needed. Mark a light day complete or keep logging.",
		),
		"3 weigh-ins",
	);
	assert.equal(
		targetGapsLine(
			inputs,
			pts,
			"Need 8 weigh-ins in the last 21 days (3 so far).",
		),
		"9 of 21 days complete",
	);
	assert.equal(
		targetGapsLine(
			{ ...inputs, completeDays: 0 },
			pts.map((p) => ({ ...p, weightKg: null })),
		),
		null,
	);
});

test("Track only keeps the verdict without a number to eat", () => {
	const msg =
		"Losing slower than planned. Eating ~1,750 kcal would match your goal";
	assert.equal(verdictText(msg, false), msg);
	assert.equal(verdictText(msg, true), "Losing slower than planned.");
	assert.equal(
		verdictText(
			"Weight going up. Eating ~2,400 kcal would keep it stable",
			true,
		),
		"Weight going up.",
	);
	assert.equal(
		verdictText("On pace for your goal", true),
		"On pace for your goal",
	);
	assert.equal(verdictText("Eating ~2,000 kcal would match", true), "");
});

test("12 weeks is the last 84 days with the change over them; 4 weeks has no range line", () => {
	const days = range("2026-11-21", 365);
	// 0.05 kg a day down over the last 100 days, every other day
	const pts = days.map((day, i) =>
		point({
			day,
			weightKg: i >= 265 && i % 2 === 0 ? 70 - (i - 265) * 0.05 : null,
		}),
	);
	const year = {
		range: { from: days[0], to: days[364], days: 365 },
		points: pts,
		weight: {
			latestKg: 65,
			trendKg: 65,
			changeKg: -5,
			ratePerWeek: -0.35,
			weighIns: 50,
		},
	} as unknown as ProgressView;
	assert.equal(rangeView(year, "28"), null);
	assert.equal(rangeView(year, "365"), year);
	const twelve = rangeView(year, "84");
	assert.ok(twelve);
	assert.equal(twelve.points.length, 84);
	assert.equal(twelve.range.days, 84);
	// 82 days between the first and last weigh-in at −0.05 a day
	assert.ok(Math.abs((twelve.weight.changeKg ?? 0) + 4.1) < 0.01);
	// no trend shown (under 5 weigh-ins): no change either
	const few = { ...year, weight: { ...year.weight, weighIns: 4 } };
	assert.equal(rangeView(few, "84")?.weight.changeKg, null);
});
