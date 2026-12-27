import assert from "node:assert/strict";
import { test } from "node:test";

import {
	byDate,
	inWeek,
	monthOf,
	monthsBetween,
	monthWeeks,
	openDay,
	openOn,
	WEEK_ROWS,
} from "./calendar.ts";
import { NEUTRAL, setMeasure } from "./measure.ts";

test("months run from the first workout to today, across a year end", () => {
	assert.deepEqual(monthsBetween("2027-11-09", "2028-02-14"), [
		"2027-11",
		"2027-12",
		"2028-01",
		"2028-02",
	]);
	assert.deepEqual(monthsBetween("2027-04-20", "2027-04-01"), ["2027-04"]);
});

test("a month page is whole weeks, from the week of the 1st", () => {
	// 1 April 2027 is a Thursday: its week starts on Monday 29 March
	const weeks = monthWeeks("2027-04");
	assert.equal(weeks.length, WEEK_ROWS);
	assert.equal(weeks[0].start, "2027-03-29");
	assert.deepEqual(weeks[0].days, [
		"2027-03-29",
		"2027-03-30",
		"2027-03-31",
		"2027-04-01",
		"2027-04-02",
		"2027-04-03",
		"2027-04-04",
	]);
	assert.equal(weeks[5].days[6], "2027-05-09");
	for (const w of weeks) assert.equal(new Date(w.start).getUTCDay(), 1);
});

test("every day of a month is on its page, whatever weekday the 1st is", () => {
	for (const month of ["2026-08", "2027-01", "2027-02", "2027-05", "2028-02"]) {
		const shown = new Set(monthWeeks(month).flatMap((w) => w.days));
		const last = new Date(
			Number(month.slice(0, 4)),
			Number(month.slice(5)),
			0,
		).getDate();
		for (let d = 1; d <= last; d++)
			assert.ok(shown.has(`${month}-${String(d).padStart(2, "0")}`), month);
	}
});

test("a week counts its workouts the same on both months that show it", () => {
	const days = byDate([
		{ date: "2027-03-29", id: "a" },
		{ date: "2027-04-01", id: "b" },
		{ date: "2027-04-01", id: "c" },
		{ date: "2027-04-05", id: "d" },
	]);
	const inMarch = monthWeeks("2027-03").find((w) => w.start === "2027-03-29");
	const inApril = monthWeeks("2027-04")[0];
	assert.ok(inMarch);
	assert.deepEqual(
		inWeek(inMarch, days).map((w) => w.id),
		["a", "b", "c"],
	);
	assert.equal(inWeek(inApril, days).length, 3);
	assert.equal(inWeek(monthWeeks("2027-04")[1], days).length, 1);
});

test("a month opens on today, else on its last trained day, else on the 1st", () => {
	const days = byDate([{ date: "2027-03-04" }, { date: "2027-03-23" }]);
	assert.equal(openDay("2027-04", "2027-04-15", days), "2027-04-15");
	assert.equal(openDay("2027-03", "2027-04-15", days), "2027-03-23");
	assert.equal(openDay("2027-02", "2027-04-15", days), "2027-02-01");
	assert.equal(monthOf("2027-03-23"), "2027-03");
});

test("the weeks of a month start on the day the person's weeks start on", () => {
	for (const [weekStartsOn, first] of [
		[7, "2027-03-28"],
		[6, "2027-03-27"],
	] as const) {
		setMeasure({ ...NEUTRAL, weekStartsOn });
		assert.equal(monthWeeks("2027-04")[0].start, first);
	}
	setMeasure(NEUTRAL);
});

test("a view opens on this week when it was trained, else on the last workout", () => {
	assert.equal(openOn("2027-03-07", []), "2027-03-07");
	assert.equal(
		openOn("2027-03-09", ["2027-03-01", "2027-03-08"]),
		"2027-03-09",
	);
	assert.equal(
		openOn("2027-03-09", ["2027-02-10", "2027-03-06"]),
		"2027-03-06",
	);
});
