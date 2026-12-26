// The leaderboards' pure rules: a week's sessions done out of planned, DOTS against OpenPowerlifting's
// numbers, shared ranks, the rows anyone may see (never the last), and the strength pages.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
	cleanBoardName,
	type DisciplineEntry,
	disciplinePage,
	dots,
	dotsDenominator,
	liftBests,
	publicRows,
	rankBy,
	type StrengthEntry,
	strengthPages,
	suggestName,
	weekDiscipline,
} from "./board.ts";
import { exercise, testPlan, withPlan } from "./plan.test-util.ts";
import { type PlanDay, setActivePlan, type StoredPlan } from "./program.ts";
import {
	emptyLogbook,
	type EntryLog,
	type Logbook,
	type Workout,
} from "./types.ts";

let n = 0;
const set = (w: number, reps: number, done = true) => ({
	id: `s${++n}`,
	w,
	reps,
	rir: 1,
	done,
});
const entry = (
	key: string,
	name: string,
	sets: EntryLog["sets"],
): EntryLog => ({ id: `e${++n}`, key, name, sets });
const workout = (
	date: string,
	opts: Partial<Workout> & { entries?: EntryLog[] } = {},
): Workout => ({
	id: `w${++n}`,
	dayId: "push",
	date,
	startedAt: n,
	endedAt: n + 1,
	entries: [],
	updatedAt: n,
	...opts,
});
const bookOf = (
	workouts: Workout[],
	extra: Partial<Logbook> = {},
): Logbook => ({
	...withPlan(emptyLogbook()),
	workouts: Object.fromEntries(workouts.map((w) => [w.id, w])),
	...extra,
});

// weeks run Monday to Sunday here: 2027-03-01 is a Monday
const WEEK = "2027-03-01";
const AFTER = "2027-03-09";

test("discipline: the plan asks 4 sessions, the optional day only counts once done", () => {
	const four = bookOf(
		["2027-03-01", "2027-03-03", "2027-03-04", "2027-03-05"].map((d) =>
			workout(d),
		),
	);
	assert.deepEqual(weekDiscipline(four, WEEK, AFTER), {
		planned: 4,
		done: 4,
		sets: 0,
	});
	const five = bookOf(
		["2027-03-01", "2027-03-03", "2027-03-04", "2027-03-05", "2027-03-06"].map(
			(d) => workout(d),
		),
	);
	assert.equal(weekDiscipline(five, WEEK, AFTER).planned, 5);
	assert.equal(weekDiscipline(five, WEEK, AFTER).done, 5);
	const three = bookOf(
		["2027-03-01", "2027-03-03", "2027-03-04"].map((d) => workout(d)),
	);
	assert.deepEqual(weekDiscipline(three, WEEK, AFTER), {
		planned: 4,
		done: 3,
		sets: 0,
	});
});

test("discipline: one day counts once, deleted and unfinished workouts do not count as done", () => {
	const book = bookOf([
		workout("2027-03-01"),
		workout("2027-03-01"),
		workout("2027-03-03", { deleted: true }),
		workout("2027-03-04", { endedAt: undefined }),
	]);
	assert.equal(weekDiscipline(book, WEEK, AFTER).done, 1);
});

test("discipline: nothing is owed before the first finished workout", () => {
	const book = bookOf([workout("2027-03-08")]);
	assert.equal(weekDiscipline(book, WEEK, AFTER).planned, 0);
	assert.equal(weekDiscipline(book, "2027-03-08", AFTER).planned, 4);
	assert.equal(weekDiscipline(emptyLogbook(), WEEK, AFTER).planned, 0);
	// nor without a plan: the sessions logged are not measured against anything
	const free = {
		...bookOf([workout("2027-03-01")]),
		settings: { updatedAt: 1 },
	};
	assert.deepEqual(weekDiscipline(free, WEEK, AFTER), {
		planned: 0,
		done: 0,
		sets: 0,
	});
});

test("discipline: the week of the first workout owes only the plan days from it on, at least 1", () => {
	const on = (...dates: string[]) =>
		weekDiscipline(bookOf(dates.map((d) => workout(d))), WEEK, AFTER);
	// Saturday 6 is the plan's optional day: Monday to Friday are not owed
	assert.deepEqual(on("2027-03-06"), { planned: 1, done: 1, sets: 0 });
	assert.deepEqual(on("2027-03-07"), { planned: 1, done: 1, sets: 0 });
	assert.deepEqual(on("2027-03-06", "2027-03-07"), {
		planned: 2,
		done: 2,
		sets: 0,
	});
	// Thursday 4: Thursday and Friday are owed
	assert.deepEqual(on("2027-03-04"), { planned: 2, done: 1, sets: 0 });
	// the week after owes the whole plan
	const book = bookOf([workout("2027-03-06")]);
	assert.equal(weekDiscipline(book, "2027-03-08", "2027-03-09").planned, 4);
});

test("discipline: hard sets of the week, finished or in progress, warm ups and unticked left out", () => {
	const book = bookOf([
		workout("2027-03-01", {
			entries: [
				entry("bench-press", "Bench Press", [
					set(57, 9),
					set(57, 8),
					{ ...set(23, 12), warm: true },
					set(57, 0),
					set(57, 5, false),
				]),
			],
		}),
		workout("2027-03-02", {
			endedAt: undefined,
			entries: [entry("squat", "Squat", [set(71, 6)])],
		}),
		workout("2027-03-08", { entries: [entry("squat", "Squat", [set(1, 1)])] }),
	]);
	assert.equal(weekDiscipline(book, WEEK, AFTER).sets, 3);
});

const plan = (id: string, days: PlanDay[]): StoredPlan => ({
	id,
	name: id,
	days,
	createdAt: 0,
	updatedAt: 0,
});
const day = (id: string, weekday: number): PlanDay => ({
	id,
	name: id,
	short: id,
	weekday,
	focus: "",
	exercises: [],
});

test("discipline: the plan of the week is the one in use on its last day, or today", () => {
	const three = plan("three", [day("a", 1), day("b", 3), day("c", 5)]);
	const book = bookOf([workout("2027-02-22"), workout("2027-03-02")], {
		plans: { three, "test-plan": testPlan() },
		settings: {
			updatedAt: 1,
			planId: "three",
			// the three day plan from Friday 5 March
			planLog: [
				{ id: "test-plan", at: 1 },
				{ id: "three", at: new Date("2027-03-05T10:00:00").getTime() },
			],
		},
	});
	// the week before: the plan the history starts with (4 required)
	assert.equal(weekDiscipline(book, "2027-02-22", AFTER).planned, 4);
	// the week of the switch: the plan on its last day, Sunday 7
	assert.equal(weekDiscipline(book, WEEK, AFTER).planned, 3);
	// a plan without an optional day: every day is required
	const five = plan(
		"five",
		[0, 1, 2, 3, 4].map((d) => day(`d${d}`, d)),
	);
	const noHistory = bookOf([workout("2027-03-01")], {
		plans: { five },
		settings: { updatedAt: 1, planId: "five" },
	});
	assert.equal(weekDiscipline(noHistory, WEEK, AFTER).planned, 5);
	// the current week: the plan in use today
	assert.equal(weekDiscipline(book, "2027-03-08", "2027-03-08").planned, 3);
});

test("DOTS: the men's and women's curves of OpenPowerlifting, clamped", () => {
	assert.ok(Math.abs(dotsDenominator(74, "m") - 690.94) < 0.01);
	assert.ok(Math.abs(dots(130, 74, "m") - 94.07) < 0.01);
	// clamped to 40..210 kg for men, 40..150 kg for women
	assert.equal(dotsDenominator(30, "m"), dotsDenominator(40, "m"));
	assert.equal(dotsDenominator(250, "m"), dotsDenominator(210, "m"));
	assert.equal(dotsDenominator(180, "f"), dotsDenominator(150, "f"));
	assert.notEqual(dotsDenominator(160, "m"), dotsDenominator(150, "m"));
	// women score more for the same lift at the same body weight
	assert.ok(dots(100, 60, "f") > dots(100, 60, "m"));
	// a lighter lifter scores more for the same lift
	assert.ok(dots(100, 70, "m") > dots(100, 90, "m"));
});

test("ranking: equal scores share a rank, the tie order only orders rows", () => {
	const ranked = rankBy(
		[
			{ name: "c", score: 1 },
			{ name: "a", score: 1 },
			{ name: "b", score: 0.5 },
			{ name: "d", score: 2 },
		],
		(x, y) => x.name.localeCompare(y.name),
	);
	assert.deepEqual(
		ranked.map((r) => [r.name, r.rank]),
		[
			["d", 1],
			["a", 2],
			["c", 2],
			["b", 4],
		],
	);
});

test("public rows: the top 3 ranks, never the last rank unless everyone is tied", () => {
	const rows = (...ranks: number[]) => ranks.map((rank) => ({ rank }));
	const pub = (...ranks: number[]) =>
		publicRows(rows(...ranks)).map((r) => r.rank);
	assert.deepEqual(pub(1), [1]);
	assert.deepEqual(pub(1, 2), [1]);
	assert.deepEqual(pub(1, 2, 3), [1, 2]);
	assert.deepEqual(pub(1, 2, 3, 4), [1, 2, 3]);
	assert.deepEqual(pub(1, 2, 3, 4, 5, 6), [1, 2, 3]);
	assert.deepEqual(pub(1, 1, 1), [1, 1, 1]);
	assert.deepEqual(pub(1, 1, 3), [1, 1]);
	assert.deepEqual(pub(1, 2, 2), [1]);
	assert.deepEqual(pub(1, 1, 3, 3), [1, 1]);
	assert.deepEqual(pub(), []);
});

const member = (
	key: string,
	done: number,
	planned: number,
	sets = 10,
): DisciplineEntry => ({ key, name: key.toUpperCase(), done, planned, sets });

test("discipline page: 3/3 beats 5/6, the viewer always gets their own rank", () => {
	const entries = [
		member("ana", 5, 6),
		member("ben", 3, 3),
		member("cyd", 2, 4),
		member("dan", 4, 4),
		member("eve", 0, 0),
	];
	const page = disciplinePage(WEEK, entries, "cyd");
	// eve had nothing planned: not ranked
	assert.equal(page.ranked, true);
	assert.deepEqual(
		page.rows.map((r) => [r.rank, r.name, r.you]),
		[
			[1, "DAN", false],
			[1, "BEN", false],
			[3, "ANA", false],
		],
	);
	assert.deepEqual(page.you, {
		rank: 4,
		name: "CYD",
		done: 2,
		planned: 4,
		sets: 10,
		you: true,
	});
	// the viewer in the public list is marked there
	const top = disciplinePage(WEEK, entries, "dan");
	assert.equal(top.rows.find((r) => r.you)?.name, "DAN");
	assert.equal(top.you?.rank, 1);
	// nothing planned for the viewer: no row of their own
	assert.equal(disciplinePage(WEEK, entries, "eve").you, null);
	// the rows never carry a member's key
	assert.ok(!JSON.stringify(page.rows).includes("ana"));
});

test("discipline page: nobody is ranked while no session is done", () => {
	const page = disciplinePage(
		WEEK,
		[member("ana", 0, 4, 0), member("ben", 0, 3, 0)],
		"ana",
	);
	assert.deepEqual(page, { week: WEEK, ranked: false, rows: [], you: null });
	// the first session starts the board, for those who have done none too
	const started = disciplinePage(
		WEEK,
		[member("ana", 0, 4, 0), member("ben", 1, 3)],
		"ana",
	);
	assert.deepEqual(
		started.rows.map((r) => [r.rank, r.name]),
		[[1, "BEN"]],
	);
	assert.equal(started.you?.rank, 2);
});

const strong = (
	key: string,
	bodyweight: number,
	lifts: Record<string, number>,
	sex: "m" | "f" = "m",
): StrengthEntry => ({ key, name: key.toUpperCase(), sex, bodyweight, lifts });

test("strength pages: Overall then lifts two members share, by members then name, in points", () => {
	const entries = [
		strong("ana", 86, { Squat: 131, "Bench Press": 88, Row: 74, Curl: 23 }),
		strong("ben", 68, { Squat: 117, "Bench Press": 79, Row: 66 }),
		strong("cyd", 57, { Squat: 84, "Bench Press": 46 }, "f"),
		strong("dan", 104, { Row: 91, Curl: 34 }),
	];
	const pages = strengthPages(entries, "ben");
	assert.deepEqual(
		pages.map((p) => p.title),
		["Overall", "Bench Press", "Row", "Squat", "Curl"],
	);
	const squat = pages.find((p) => p.id === "Squat");
	assert.ok(squat);
	assert.equal(squat.ranked, true);
	const expected = (kg: number, bw: number, sex: "m" | "f") =>
		Math.round(dots(kg, bw, sex));
	const scores = [
		{ name: "ANA", points: expected(131, 86, "m") },
		{ name: "BEN", points: expected(117, 68, "m") },
		{ name: "CYD", points: expected(84, 57, "f") },
	].sort((a, b) => b.points - a.points);
	assert.deepEqual(
		squat.rows.map((r) => r.points),
		scores.slice(0, 2).map((s) => s.points),
	);
	assert.ok(squat.you);
	assert.equal(squat.you.name, "BEN");
	// Overall: members on at least 3 lift pages (ana, ben); the best on every page gets 100
	const overall = pages[0];
	assert.equal(overall.kind, "overall");
	assert.equal(overall.rows.length, 1);
	assert.ok(overall.rows[0].points <= 100);
	assert.equal(overall.you?.rank, overall.rows[0].you ? 1 : 2);
	// cyd is on 2 pages only: not on Overall
	assert.equal(strengthPages(entries, "cyd")[0].you, null);
});

test("strength pages: at most 12 lifts, and Overall needs as many pages as there are when fewer than 3", () => {
	const many = Object.fromEntries(
		Array.from({ length: 15 }, (_, i) => [
			`Lift ${String(i).padStart(2, "0")}`,
			50,
		]),
	);
	const pages = strengthPages(
		[strong("ana", 80, many), strong("ben", 80, many)],
		"ana",
	);
	assert.equal(pages.length, 13);
	const one = strengthPages(
		[strong("ana", 80, { Squat: 100 }), strong("ben", 80, { Squat: 90 })],
		"ben",
	);
	assert.equal(one[0].ranked, true);
	assert.equal(one[0].you?.rank, 2);
	// no lift shared: Overall ranks nobody
	const none = strengthPages(
		[strong("ana", 80, { Squat: 100 }), strong("ben", 80, { Row: 90 })],
		"ana",
	);
	assert.equal(none.length, 1);
	assert.equal(none[0].ranked, false);
	assert.deepEqual(none[0].rows, []);
});

test("lift bests: the best estimated 1-rep max of the last 56 days, deloads and holds left out", () => {
	const custom = plan("custom", [
		{
			...day("a", 6),
			exercises: [
				exercise("bench", "Bench Press", ["chest"], { progression: "double" }),
				exercise("plank", "Plank", ["abs"], {
					unit: "secs",
					progression: "time",
				}),
			],
		},
	]);
	setActivePlan(custom, [custom]);
	try {
		const today = "2027-03-09";
		const book = bookOf([
			// too old: 57 days before today
			workout("2027-01-11", {
				entries: [entry("bench", "Bench Press", [set(170, 4)])],
			}),
			workout("2027-02-18", {
				entries: [entry("bench", "Bench Press", [set(77, 6)])],
			}),
			workout("2027-02-26", {
				deload: true,
				entries: [entry("bench", "Bench Press", [set(120, 5)])],
			}),
			workout("2027-03-01", {
				entries: [entry("plank", "Plank", [set(0, 75)])],
			}),
		]);
		const bests = liftBests(book, today);
		assert.deepEqual(Object.keys(bests), ["Bench Press"]);
		assert.ok(Math.abs(bests["Bench Press"] - 77 * (1 + 6 / 30)) < 1e-9);
	} finally {
		setActivePlan(null, []);
	}
});

test("names: trimmed, 1 to 20 characters, no control characters; the label suggested with a capital", () => {
	assert.equal(cleanBoardName("  Sam  "), "Sam");
	assert.equal(cleanBoardName("Big   Sam"), "Big Sam");
	assert.equal(cleanBoardName("   "), null);
	assert.equal(cleanBoardName("x".repeat(21)), null);
	assert.equal(cleanBoardName("x".repeat(20)), "x".repeat(20));
	assert.equal(cleanBoardName("Sam\u0007"), null);
	assert.equal(cleanBoardName("Sam\u202e"), null);
	assert.equal(cleanBoardName("Zoé 💪"), "Zoé 💪");
	assert.equal(suggestName("sam"), "Sam");
	assert.equal(suggestName("kim.r"), "Kim r");
});
