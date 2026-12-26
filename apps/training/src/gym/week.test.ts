import assert from "node:assert/strict";
import { test } from "node:test";

import { TEST_DAYS } from "./plan.test-util.ts";
import { emptyLogbook, type Workout } from "./types.ts";
import { defaultSlot, nextSession, startedOn, weekSlots } from "./week.ts";

// Monday, Wednesday, Thursday, Friday, and a bonus on Saturday
const DAYS = TEST_DAYS;
let n = 0;
const workout = (dayId: string, date: string, ended = true): Workout => ({
	id: `w${++n}`,
	dayId,
	date,
	startedAt: n,
	endedAt: ended ? n + 1 : undefined,
	entries: [],
	updatedAt: n,
});
const view = (today: string, workouts: Workout[]) => {
	const active = workouts.find((w) => !w.endedAt);
	const slots = weekSlots({
		days: DAYS,
		workouts,
		active,
		today,
	});
	const next = nextSession(slots, today);
	return { slots, next, open: defaultSlot(slots, next) };
};
// the week of Monday 1 to Sunday 7 March 2027
const WEEK = [
	workout("push", "2027-03-01"),
	workout("pull", "2027-03-03"),
	workout("legs", "2027-03-04"),
	workout("whole", "2027-03-05"),
];

test("slots carry this week's dates, today and the optional day", () => {
	const { slots } = view("2027-03-06", []);
	assert.deepEqual(
		slots.map((s) => s.date),
		["2027-03-01", "2027-03-03", "2027-03-04", "2027-03-05", "2027-03-06"],
	);
	assert.deepEqual(
		slots.map((s) => s.today),
		[false, false, false, false, true],
	);
	assert.equal(slots[4].optional, true);
	assert.equal(slots[0].optional, false);
});

test("today done: Today opens on today's done slot, the next session is next week", () => {
	const done = workout("extra", "2027-03-06");
	const { slots, next, open } = view("2027-03-06", [...WEEK, done]);
	assert.equal(open?.day.id, "extra");
	assert.equal(open?.done?.id, done.id);
	assert.equal(open?.today, true);
	assert.deepEqual(
		{ id: next?.day.id, date: next?.date, nextWeek: next?.nextWeek },
		{ id: "push", date: "2027-03-08", nextWeek: true },
	);
	assert.ok(slots.every((s) => !s.missed));
});

test("today done mid-week: the next session is the next day of this week", () => {
	const { next, open } = view("2027-03-04", WEEK.slice(0, 3));
	assert.equal(open?.day.id, "legs");
	assert.ok(open?.done);
	assert.deepEqual(
		{ id: next?.day.id, date: next?.date, nextWeek: next?.nextWeek },
		{ id: "whole", date: "2027-03-05", nextWeek: false },
	);
});

test("week finished on a rest day: no past done day is opened, the next session is next Monday", () => {
	const all = [...WEEK, workout("extra", "2027-03-06")];
	const { next, open } = view("2027-03-07", all);
	assert.equal(open, null);
	assert.deepEqual(
		{ id: next?.day.id, date: next?.date, nextWeek: next?.nextWeek },
		{ id: "push", date: "2027-03-08", nextWeek: true },
	);
});

test("rest day mid-week: Today opens on the next session of this week", () => {
	const { next, open } = view("2027-03-02", WEEK.slice(0, 1));
	assert.equal(open?.day.id, "pull");
	assert.equal(next?.date, "2027-03-03");
	assert.equal(next?.nextWeek, false);
});

test("in progress: Today opens on the workout in progress, which is not next", () => {
	const open = workout("extra", "2027-03-06", false);
	const v = view("2027-03-06", [...WEEK, open]);
	assert.equal(v.open?.day.id, "extra");
	assert.equal(v.open?.active, true);
	assert.equal(v.open?.done, undefined);
	assert.equal(v.next?.day.id, "push");
	assert.equal(v.next?.nextWeek, true);
});

test("an older day trained today stays in progress over today's slot", () => {
	const open = workout("legs", "2027-03-06", false);
	const v = view("2027-03-06", [...WEEK.slice(0, 2), open]);
	assert.equal(v.open?.day.id, "legs");
	// trained now, so not missed
	assert.equal(v.slots[2].missed, false);
});

test("missed day: a past day not done is missed, today and later days are not", () => {
	// Thursday skipped, today is Friday
	const { slots, next, open } = view("2027-03-05", WEEK.slice(0, 2));
	assert.deepEqual(
		slots.map((s) => s.missed),
		[false, false, true, false, false],
	);
	assert.equal(open?.day.id, "whole");
	assert.equal(next?.day.id, "whole");
	assert.equal(next?.date, "2027-03-05");
});

test("a workout logged under a day the plan no longer has fills the same weekday", () => {
	const old = workout("old-plan-day", "2027-03-01");
	const { slots } = view("2027-03-03", [old]);
	assert.equal(slots[0].done?.id, old.id);
});

test("deleted workouts and workouts of other weeks do not count", () => {
	const gone = { ...workout("push", "2027-03-01"), deleted: true };
	const last = workout("pull", "2027-02-24");
	const { slots } = view("2027-03-06", [gone, last]);
	assert.equal(slots[0].done, undefined);
	assert.equal(slots[1].done, undefined);
	assert.equal(slots[0].missed, true);
});

test("trained twice: the latest workout of the day is the one shown", () => {
	const a = workout("push", "2027-03-01");
	const b = workout("push", "2027-03-02");
	const { slots } = view("2027-03-03", [a, b]);
	assert.equal(slots[0].done?.id, b.id);
});

test("an empty plan has no slots and no next session", () => {
	const slots = weekSlots({ days: [], workouts: [], today: "2027-03-06" });
	assert.deepEqual(slots, []);
	assert.equal(nextSession(slots, "2027-03-06"), null);
	assert.equal(defaultSlot(slots, null), null);
});

test("a plan taken on a Thursday: Monday and Wednesday were never missed", () => {
	const book = {
		...emptyLogbook(),
		settings: {
			updatedAt: 1,
			planLog: [
				{ id: null, at: 0 },
				{ id: "first", at: Date.parse("2027-03-04T12:00:00Z") },
			],
		},
	};
	const since = startedOn(book);
	assert.equal(since, "2027-03-04");
	const slots = weekSlots({
		days: DAYS,
		workouts: [],
		today: "2027-03-06",
		since,
	});
	assert.deepEqual(
		slots.filter((s) => s.missed).map((s) => s.date),
		["2027-03-04", "2027-03-05"],
	);
	// a workout logged earlier says they had started before
	const w = workout("push", "2027-03-01");
	assert.equal(startedOn({ ...book, workouts: { [w.id]: w } }), "2027-03-01");
});
