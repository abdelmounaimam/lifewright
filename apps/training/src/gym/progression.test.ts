// What to lift next, whatever the exercise is done with, what one tap saves, and what a plan asks besides
// its days: its lighter weeks and its stalled lifts.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { actions, type Clock } from "./actions";
import {
	addDays,
	deloadInfo,
	firstDeloadOf,
	hintsFor,
	isStalled,
	lastSession,
	moveDeload,
	sessionsOf,
	suggestFor,
	tickSet,
	weekStart,
} from "./logic";
import { exercise, TEST_DAYS, testPlan, withPlan } from "./plan.test-util";
import {
	type PlanDay,
	type PlanExercise,
	planFor,
	planSettings,
	setActivePlan,
	settingsText,
	type StoredPlan,
} from "./program";
import { asPlan, type Equipment, startingPlans } from "./templates";
import { emptyLogbook, type Logbook } from "./types";

const using = (plan: StoredPlan) => {
	setActivePlan(plan, [plan]);
	return plan;
};
afterEach(() => using(testPlan()));
using(testPlan());

let n = 0;
const clock = (now: number, today = "2027-03-10"): Clock => ({
	now,
	today,
	uid: () => `id${++n}`,
});

const only = (more: Partial<PlanExercise>, plan: Partial<StoredPlan> = {}) => {
	const day: PlanDay = {
		...TEST_DAYS[0],
		exercises: [exercise("it", "It", ["chest"], { sets: 2, ...more })],
	};
	return using({ ...testPlan("one", [day]), ...plan });
};
/** A finished session of the one exercise: [weight, reps] a set. */
let at = 0;
function session(
	book: Logbook,
	sets: [number | null, number][],
	{ name = "It", deload = false } = {},
): Logbook {
	const t = ++at * 1_000_000;
	const r = actions.startWorkout(book, TEST_DAYS[0].id, clock(t));
	const w = r.book.workouts[r.id];
	return {
		...r.book,
		workouts: {
			...r.book.workouts,
			[r.id]: {
				...w,
				deload,
				endedAt: t + 1,
				entries: [
					{
						...w.entries[0],
						name,
						sets: sets.map(([weight, reps], i) => ({
							id: `${r.id}-${i}`,
							w: weight,
							reps,
							rir: null,
							done: true,
						})),
					},
				],
			},
		},
	};
}
const next = (book: Logbook, name = "It", deload = false) =>
	suggestFor(book, "it", name, { deload });

test("nothing to add: a harder variant at the top of the range, never kilos", () => {
	const body = { progression: "bodyweight", step: 0 } as const;
	only({ ...body, repMin: 8, repMax: 20, harder: "It, feet up" });
	const top = session(emptyLogbook(), [
		[0, 20],
		[0, 20],
	]);
	const up = next(top);
	assert.equal(up.weight, 0);
	assert.equal(up.swapTo, "It, feet up");
	assert.doesNotMatch(up.reason, /add|kg/);
	// and the harder one is counted the same way
	assert.equal(planFor("it", "It, feet up")?.step, 0);
	assert.equal(planFor("it", "It, feet up")?.progression, "bodyweight");
	const below = next(
		session(emptyLogbook(), [
			[0, 14],
			[0, 12],
		]),
	);
	assert.equal(below.swapTo, undefined);
	assert.match(below.reason, /one more rep/);
	only({ ...body, repMin: 8, repMax: 20 });
	assert.match(next(top).target, /slower/);
});

test("assistance goes down with progress and never turns into added weight in one step", () => {
	only({ progression: "bodyweight", step: 5 });
	const after = (w: number, reps = 11) =>
		next(
			session(emptyLogbook(), [
				[w, reps],
				[w, reps],
			]),
		);
	assert.equal(after(-20).weight, -15);
	assert.match(after(-20).reason, /less assistance/);
	assert.equal(after(-3).weight, 0);
	assert.equal(after(0).weight, 5);
	assert.equal(after(-20, 9).weight, -20, "not at the top: the same help");
	assert.match(after(-20, 5).reason, /more assistance/);
	// one done with help by its name, in a slot that is loaded
	only({ alt: { name: "Assisted It" } });
	assert.equal(planFor("it", "Assisted It")?.progression, "bodyweight");
	const helped = session(
		emptyLogbook(),
		[
			[-20, 11],
			[-20, 11],
		],
		{ name: "Assisted It" },
	);
	assert.equal(next(helped, "Assisted It").weight, -17.5);
});

test("no plan has lighter weeks or a rule for stalled lifts unless it says so", () => {
	only({});
	assert.equal(deloadInfo("2030-01-01"), null);
	assert.equal(settingsText(testPlan()), "No deload planned.");
	let book = emptyLogbook();
	for (let i = 0; i < 9; i++)
		book = session(book, [
			[40, 9],
			[40, 8],
		]);
	assert.equal(isStalled(sessionsOf(book, "It")), false);
	assert.equal(next(book).swapTo, undefined);
	for (const plan of startingPlans({
		daysPerWeek: 3,
		equipment: "gym",
		minutes: null,
		excluded: [],
	})) {
		const { goal: _g, priority: _p, ...settings } = planSettings(plan);
		assert.deepEqual(
			Object.values(settings).filter((x) => x !== undefined),
			[],
		);
	}
	// the plan says after how many sessions, and whether it then switches
	only({}, { stallAfter: 5 });
	assert.equal(isStalled(sessionsOf(book, "It")), true);
	assert.equal(next(book).swapTo, undefined, "said, not switched");
	only({}, { stallAfter: 5, stallSwap: true });
	assert.equal(next(book).swapTo, "It on a machine");
	only({}, { stallAfter: 9, stallSwap: true });
	assert.equal(isStalled(sessionsOf(book, "It")), false);
});

test("a lighter week takes off what the plan says, and the week after starts from the real weights", () => {
	only({}, { deloadEveryWeeks: 5, deloadLoad: 70 });
	const book = session(emptyLogbook(), [
		[40, 9],
		[40, 9],
	]);
	assert.equal(next(book, "It", true).weight, 28);
	const light = session(
		book,
		[
			[28, 9],
			[28, 9],
		],
		{ deload: true },
	);
	assert.equal(lastSession(light, "It")?.top?.w, 40);
	assert.equal(next(light).weight, 40);
});

test("the first lighter week keeps its date in every version of a plan", () => {
	const made = Date.UTC(2027, 0, 6, 12);
	const plan = { ...testPlan(), deloadEveryWeeks: 5, createdAt: made };
	const first = firstDeloadOf(plan);
	assert.equal(first, addDays(weekStart("2027-01-06"), 35));
	// a version made three weeks later carries it: the count does not start again
	const later = {
		...plan,
		firstDeload: first,
		createdAt: made + 21 * 86_400_000,
	};
	assert.equal(firstDeloadOf(later), first);
	assert.notEqual(firstDeloadOf({ ...later, firstDeload: undefined }), first);
	using(later);
	assert.equal(deloadInfo("2027-01-28")?.next, first);
	// another interval counts from the last one there was
	assert.equal(moveDeload(first, 5, 6, "2027-01-28"), addDays(first ?? "", 7));
	assert.equal(
		moveDeload(first, 5, 6, addDays(first ?? "", 10)),
		addDays(first ?? "", 42),
	);
});

// WHY.md promises two taps at most. "Done" is the first; the second is left for a repetition more or less.
test("one tap saves a set that went as planned", () => {
	const plans = (["gym", "dumbbells", "bar", "none"] as Equipment[])
		.flatMap((equipment) =>
			startingPlans({
				daysPerWeek: 3,
				equipment,
				minutes: null,
				excluded: [],
			}),
		)
		.map((p) => asPlan(p, 1));
	for (const plan of [testPlan(), ...plans]) {
		using(plan);
		for (const day of plan.days) {
			let book = withPlan(emptyLogbook(), plan);
			for (const visit of [1, 2, 3]) {
				const t = visit * 1_000_000;
				const r = actions.startWorkout(book, day.id, clock(t));
				book = r.book;
				for (const { id } of book.workouts[r.id].entries) {
					const entry = () =>
						book.workouts[r.id].entries.find((e) => e.id === id) ??
						assert.fail();
					const { key, name, sets } = entry();
					const ex = planFor(key, name) ?? assert.fail();
					const last = lastSession(book, name, r.id);
					const sug = suggestFor(book, key, name, { exclude: r.id });
					for (const [i, s] of sets.entries()) {
						let saved = tickSet(entry(), i, ex, sug, last?.sets);
						// the first time ever, nobody knows the weight: it is typed once, for every set
						if (saved === "weight" && visit === 1 && i === 0) {
							book = actions.updateSet(book, r.id, id, s.id, { w: 30 }, t);
							saved = tickSet(entry(), i, ex, sug, last?.sets);
						}
						if (typeof saved === "string")
							assert.fail(`${name}, set ${i + 1}: asks for the ${saved}`);
						book = actions.updateSet(book, r.id, id, s.id, saved, t + 1);
						assert.ok((saved.reps ?? 0) >= ex.repMin, name);
						if (sug.weight != null) assert.equal(saved.w, sug.weight, name);
					}
				}
				book = actions.finishWorkout(book, r.id, t + 2);
			}
		}
	}
});

test("a last set that goes further than the others is prefilled so, and only the last one", () => {
	const three = session(emptyLogbook(), [
		[50, 8],
		[50, 8],
		[50, 8],
	]);
	const entry = Object.values(three.workouts)[0].entries[0];
	const efforts = () => {
		const ex = planFor("it", "It");
		assert.ok(ex);
		return entry.sets.map(
			(_, i) => hintsFor(entry, i, ex, next(three), null).rir,
		);
	};
	only({ rir: 1, rirLast: 0 });
	assert.deepEqual(efforts(), [1, 1, 0]);
	only({ rir: 1 });
	assert.deepEqual(efforts(), [1, 1, 1]);
	only({});
	assert.deepEqual(efforts(), [2, 2, 2]);
});
