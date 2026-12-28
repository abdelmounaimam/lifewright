// The actions shared by the phone and the MCP server: same input, same logbook out, input untouched.

import assert from "node:assert/strict";
import { test } from "node:test";

import { actions, activeWorkout, type Clock } from "./actions";
import { expectedSoFar, nextDay, suggestFor } from "./logic";
import { TEST_DAYS, testPlan } from "./plan.test-util";
import { type StoredPlan, setActivePlan } from "./program";
import { emptyLogbook, type Logbook } from "./types";

const inUse = testPlan();
setActivePlan(inUse, [inUse]);
let n = 0;
const clock = (now = 1_000): Clock => ({
	now,
	today: "2027-03-11",
	uid: () => `id${++n}`,
});
const freeze = <T>(x: T): T => {
	if (x && typeof x === "object") {
		Object.freeze(x);
		for (const v of Object.values(x)) freeze(v);
	}
	return x;
};
const day = TEST_DAYS[0];
const first = day.exercises[0];

function started(book = emptyLogbook()) {
	const r = actions.startWorkout(freeze(book), day.id, clock());
	const w = r.book.workouts[r.id];
	return { book: r.book, w, e: w.entries[0] };
}

test("start opens the plan day with empty sets, and never a second workout", () => {
	const { book, w } = started();
	assert.equal(w.entries.length, day.exercises.length);
	assert.equal(w.entries[0].sets.length, first.sets);
	assert.ok(w.entries[0].sets.every((s) => !s.done && s.w == null));
	const again = actions.startWorkout(freeze(book), day.id, clock(2_000));
	assert.equal(again.id, w.id);
	assert.equal(again.book, book);
});

test("a deload week takes off the sets the plan says, none when it says nothing", () => {
	const b = {
		...emptyLogbook(),
		settings: { updatedAt: 0, deloadUntil: "2027-03-17" },
	};
	assert.equal(started(b).e.sets.length, first.sets);
	const lighter = { ...inUse, deloadSetsLess: 2 };
	setActivePlan(lighter, [lighter]);
	const { w } = started(b);
	setActivePlan(inUse, [inUse]);
	assert.deepEqual(
		w.entries.map((e) => e.sets.length),
		day.exercises.map((e) => Math.max(1, e.sets - 2)),
	);
});

test("assistance keeps its sign: the next workout and a swap start from the last time", () => {
	const chins = TEST_DAYS[1];
	const start = (book: Logbook) => {
		const r = actions.startWorkout(freeze(book), chins.id, clock());
		const w = r.book.workouts[r.id];
		const e = w.entries.find((x) => x.name === "Chin-Up");
		assert.ok(e);
		return { book: r.book, w, e };
	};
	const one = start(emptyLogbook());
	assert.equal(one.e.assisted, undefined, "never done: nothing says it");
	let b = actions.setAssisted(one.book, one.w.id, one.e.id, true, 2_000);
	b = actions.updateSet(
		b,
		one.w.id,
		one.e.id,
		one.e.sets[0].id,
		{ w: -21, reps: 8, done: true },
		3_000,
	);
	b = actions.finishWorkout(b, one.w.id, 4_000);
	const two = start(b);
	assert.equal(two.e.assisted, true);
	// what the field then shows and what a tick writes stays help, not a weight added
	const sug = suggestFor(b, two.e.key, two.e.name, {});
	assert.equal(sug.weight, -21);
	// to the alternative and back: the exercise still knows how it is done
	const away = actions.swapExercise(two.book, two.w.id, two.e.id, clock(5_000));
	const alt = away.workouts[two.w.id].entries[1];
	assert.equal(alt.assisted, undefined);
	const back = actions.swapExercise(away, two.w.id, alt.id, clock(6_000));
	assert.equal(back.workouts[two.w.id].entries[1].assisted, true);
	// done without help since: it starts without
	let free = actions.setAssisted(two.book, two.w.id, two.e.id, false, 5_000);
	free = actions.updateSet(
		free,
		two.w.id,
		two.e.id,
		two.e.sets[0].id,
		{ w: 0, reps: 7, done: true },
		5_001,
	);
	free = actions.finishWorkout(free, two.w.id, 6_000);
	assert.equal(start(free).e.assisted, undefined);
});

test("sets: update, add with the last weight, remove", () => {
	const { book, w, e } = started();
	let b = actions.updateSet(
		freeze(book),
		w.id,
		e.id,
		e.sets[0].id,
		{ w: 34, reps: 9, done: true },
		5_000,
	);
	assert.deepEqual(
		{ ...b.workouts[w.id].entries[0].sets[0] },
		{ ...e.sets[0], w: 34, reps: 9, done: true, at: 5_000 },
	);
	assert.equal(b.workouts[w.id].updatedAt, 5_000);
	b = actions.updateSet(
		b,
		w.id,
		e.id,
		e.sets.at(-1)?.id as string,
		{ w: 37 },
		5_001,
	);
	b = actions.addSet(freeze(b), w.id, e.id, clock(6_000));
	const sets = b.workouts[w.id].entries[0].sets;
	assert.equal(sets.length, e.sets.length + 1);
	assert.equal(sets.at(-1)?.w, 37);
	b = actions.removeSet(
		freeze(b),
		w.id,
		e.id,
		sets.at(-1)?.id as string,
		7_000,
	);
	assert.equal(b.workouts[w.id].entries[0].sets.length, e.sets.length);
});

test("swap keeps done sets with the first exercise and moves the rest to the alternative", () => {
	const { book, w, e } = started();
	const b1 = actions.updateSet(
		book,
		w.id,
		e.id,
		e.sets[0].id,
		{ w: 31, reps: 7, done: true },
		2_000,
	);
	const b2 = actions.swapExercise(freeze(b1), w.id, e.id, clock(3_000));
	const [kept, moved] = b2.workouts[w.id].entries;
	assert.equal(kept.name, first.name);
	assert.equal(kept.sets.length, 1);
	assert.equal(moved.name, first.alt.name);
	assert.equal(moved.swapped, true);
	assert.equal(moved.sets.length, e.sets.length - 1);
});

test("assisted flips the sign of the weights not done, once", () => {
	const { book, w, e } = started();
	let b = actions.updateSet(
		book,
		w.id,
		e.id,
		e.sets[0].id,
		{ w: 14, done: true },
		2_000,
	);
	b = actions.updateSet(b, w.id, e.id, e.sets[1].id, { w: 14 }, 2_001);
	b = actions.setAssisted(freeze(b), w.id, e.id, true, 3_000);
	const sets = b.workouts[w.id].entries[0].sets;
	assert.equal(sets[0].w, 14);
	assert.equal(sets[1].w, -14);
	const same = actions.setAssisted(freeze(b), w.id, e.id, true, 4_000);
	assert.equal(same.workouts[w.id].entries[0].sets[1].w, -14);
});

test("a note is trimmed, and an empty one removed", () => {
	const { book, w, e } = started();
	let b = actions.setEntryNote(
		freeze(book),
		w.id,
		e.id,
		"  Bench on 3 ",
		2_000,
	);
	assert.equal(b.workouts[w.id].entries[0].note, "Bench on 3");
	b = actions.setEntryNote(freeze(b), w.id, e.id, " ", 3_000);
	assert.equal(b.workouts[w.id].entries[0].note, undefined);
});

test("finish drops the sets never done, reopen and delete and restore", () => {
	const { book, w, e } = started();
	let b = actions.updateSet(
		book,
		w.id,
		e.id,
		e.sets[0].id,
		{ w: 31, reps: 7, done: true },
		2_000,
	);
	b = actions.finishWorkout(freeze(b), w.id, 9_000);
	const done = b.workouts[w.id];
	assert.equal(done.endedAt, 9_000);
	assert.equal(done.entries.length, 1);
	assert.equal(done.entries[0].sets.length, 1);
	assert.equal(activeWorkout(b), undefined);
	b = actions.reopenWorkout(freeze(b), w.id, 9_500);
	assert.equal(activeWorkout(b)?.id, w.id);
	const before = b.workouts[w.id];
	b = actions.deleteWorkout(freeze(b), w.id, 10_000);
	const deleted = b.workouts[w.id];
	assert.equal(deleted.deleted, true);
	b = actions.restoreWorkout(freeze(b), before, deleted, 11_000);
	assert.ok(!b.workouts[w.id].deleted);
	assert.equal(b.workouts[w.id].updatedAt, 11_000);
});

test("an action on a workout that does not exist changes nothing", () => {
	const book = freeze(emptyLogbook());
	assert.equal(actions.finishWorkout(book, "nope", 1), book);
	assert.equal(actions.deleteBody(book, "nope", 1), book);
});

test("one weigh-in per date, updated in place; delete and restore", () => {
	let b: Logbook = actions.logBody(
		freeze(emptyLogbook()),
		"2027-03-11",
		{ weight: 66 },
		clock(),
	);
	b = actions.logBody(
		freeze(b),
		"2027-03-11",
		{ weight: 65.3, waist: 77 },
		clock(2_000),
	);
	const recs = Object.values(b.body);
	assert.equal(recs.length, 1);
	assert.equal(recs[0].weight, 65.3);
	assert.equal(recs[0].waist, 77);
	b = actions.deleteBody(freeze(b), recs[0].id, 3_000);
	assert.equal(b.body[recs[0].id].deleted, true);
	b = actions.restoreBody(freeze(b), recs[0].id, 4_000);
	assert.equal(b.body[recs[0].id].deleted, false);
});

test("the undo of a deleted weigh-in leaves the one the assistant logged meanwhile", () => {
	const b = actions.logBody(
		emptyLogbook(),
		"2027-03-11",
		{ weight: 66, waist: 77 },
		clock(),
	);
	const [mine] = Object.keys(b.body);
	const gone = actions.deleteBody(b, mine, 2_000);
	const since = actions.logBody(
		gone,
		"2027-03-11",
		{ weight: 64.8 },
		clock(3_000),
	);
	const undone = actions.restoreBody(freeze(since), mine, 4_000);
	const live = Object.values(undone.body).filter((r) => !r.deleted);
	assert.equal(live.length, 1, "one weigh-in a date");
	assert.equal(live[0].weight, 64.8);
	assert.equal(live[0].waist, 77, "what the new one does not say comes back");
});

test("the undo of a plan put in use leaves the one chosen since", () => {
	const plan = (id: string): StoredPlan => ({
		id,
		name: id,
		days: TEST_DAYS.slice(0, 2),
		createdAt: 1,
		updatedAt: 1,
	});
	const mine = actions.applyPlan(emptyLogbook(), plan("mine"), 2_000);
	const back = actions.undoPlan(freeze(mine.book), "mine", mine.before, 3_000);
	assert.equal(back.settings.planId, undefined);
	const assistant = actions.applyPlan(mine.book, plan("assistant"), 2_500).book;
	const kept = actions.undoPlan(freeze(assistant), "mine", mine.before, 3_000);
	assert.equal(kept, assistant);
});

test("a change that changes nothing gives the same logbook back", () => {
	const { book, w, e } = started();
	const set = actions.updateSet(
		book,
		w.id,
		e.id,
		e.sets[0].id,
		{ w: 34, reps: 9, done: true },
		2_000,
	);
	const again = { w: 34, reps: 9, done: true };
	assert.equal(
		actions.updateSet(set, w.id, e.id, e.sets[0].id, again, 3_000),
		set,
	);
	assert.equal(actions.setEntryNote(set, w.id, e.id, " ", 3_000), set);
	assert.equal(actions.removeSet(set, w.id, e.id, "nope", 3_000), set);
	const body = actions.logBody(set, "2027-03-11", { weight: 66 }, clock());
	assert.equal(
		actions.logBody(body, "2027-03-11", { weight: 66 }, clock(5_000)),
		body,
	);
	const quiet = actions.setRestSound(body, false, 6_000);
	assert.equal(actions.setRestSound(quiet, false, 7_000), quiet);
	assert.equal(actions.selectPlan(quiet, undefined, 7_000), quiet);
});

test("settings: deload and rest sound", () => {
	let b = actions.setDeload(freeze(emptyLogbook()), "2027-03-17", 2_000);
	assert.equal(b.settings.deloadUntil, "2027-03-17");
	b = actions.setDeload(freeze(b), undefined, 3_000);
	assert.equal(b.settings.deloadUntil, undefined);
	b = actions.setRestSound(freeze(b), false, 4_000);
	assert.equal(b.settings.restSound, false);
	assert.equal(b.settings.updatedAt, 4_000);
});

test("plans: apply stores and uses it, the history keeps the plan before; select goes back", () => {
	const plan: StoredPlan = {
		id: "made-1",
		name: "Two days",
		days: TEST_DAYS.slice(0, 2),
		createdAt: 1,
		updatedAt: 1,
	};
	const r = actions.applyPlan(freeze(emptyLogbook()), plan, 5_000);
	assert.equal(r.before, undefined);
	assert.equal(r.book.settings.planId, "made-1");
	assert.equal(r.book.plans?.["made-1"].updatedAt, 5_000);
	assert.deepEqual(r.book.settings.planLog, [
		{ id: null, at: 0 },
		{ id: "made-1", at: 5_000 },
	]);
	const back = actions.selectPlan(freeze(r.book), undefined, 6_000);
	assert.equal(back.settings.planId, undefined);
	assert.equal(back.settings.planLog?.at(-1)?.id, null);
});

test("a session written down the day after moves the plan like one done live", () => {
	const saturday = "2027-03-06";
	const done = (book: Logbook, id: string, now: number) => {
		const [e] = book.workouts[id].entries;
		const patch = { w: 40, reps: 8, done: true };
		return actions.finishWorkout(
			actions.updateSet(book, id, e.id, e.sets[0].id, patch, now),
			id,
			now,
		);
	};
	const at = Date.parse(`${saturday}T12:00:00Z`);
	const live = actions.startWorkout(emptyLogbook(), day.id, {
		...clock(at),
		today: saturday,
	});
	const after = actions.startWorkout(
		emptyLogbook(),
		day.id,
		clock(at + 86_400_000),
		{ date: saturday, startedAt: at },
	);
	for (const { book, id } of [live, after]) {
		const b = done(book, id, at + 3_600_000);
		for (const today of ["2027-03-07", "2027-03-08", "2027-03-09"]) {
			const next = nextDay(b, today);
			assert.deepEqual(
				{ day: next?.day.name, date: next?.date },
				{ day: "Pull", date: "2027-03-10" },
			);
		}
		// Monday's sets are not owed again either
		assert.deepEqual(expectedSoFar(b, "2027-03-08", "2027-03-09"), {});
	}
});
