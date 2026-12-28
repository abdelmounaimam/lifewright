// Two copies of one open workout (the phone's and the server's, where the assistant writes through the MCP
// server) merge set by set: nothing logged on one side is lost to the other, whatever the order.

import assert from "node:assert/strict";
import { test } from "node:test";

import { actions, type Clock } from "./actions";
import { TEST_DAYS, testPlan, withPlan } from "./plan.test-util";
import { setActivePlan } from "./program";
import {
	emptyLogbook,
	type Logbook,
	mergeLogbooks,
	sameLogbook,
	type Workout,
} from "./types";
import { legacyWriteAt, mergeWorkouts, unstamped } from "./workout-merge";

const inUse = testPlan();
setActivePlan(inUse, [inUse]);
let n = 0;
const clock = (now: number): Clock => ({
	now,
	today: "2027-03-10",
	uid: () => `id${++n}`,
});
const day = TEST_DAYS[0];

/** A workout started at t=1000, as both sides know it. */
function started() {
	const r = actions.startWorkout(
		withPlan(emptyLogbook()),
		day.id,
		clock(1_000),
	);
	return { book: r.book, id: r.id, w: r.book.workouts[r.id] };
}
const tick = (b: Logbook, wid: string, e: number, s: number, at: number) => {
	const entry = b.workouts[wid].entries[e];
	return actions.updateSet(
		b,
		wid,
		entry.id,
		entry.sets[s].id,
		{ w: 32 + s, reps: 9, done: true },
		at,
	);
};
const done = (w: Workout) =>
	w.entries.map((e) => e.sets.map((s) => (s.done ? "x" : "-")).join(""));
/** The same content, whatever the key order. */
const plain = (x: unknown): unknown =>
	Array.isArray(x)
		? x.map(plain)
		: x && typeof x === "object"
			? Object.fromEntries(
					Object.entries(x)
						.filter(([, v]) => v !== undefined)
						.sort(([p], [q]) => (p < q ? -1 : 1))
						.map(([k, v]) => [k, plain(v)]),
				)
			: x;
const both = (a: Workout, b: Workout) => {
	const ab = mergeWorkouts(a, b);
	const ba = mergeWorkouts(b, a);
	assert.deepEqual(plain(ab), plain(ba), "the merge depends on the order");
	return ab;
};

test("a set ticked on the phone and a set logged by the assistant are both kept", () => {
	const { book, id } = started();
	// the phone ticks the first set of the first exercise; it has not seen the assistant's set
	const phone = tick(book, id, 0, 0, 2_000);
	// the assistant, on the server's copy, logs the first set of the second exercise a moment later
	const server = tick(book, id, 1, 0, 3_000);
	const m = both(phone.workouts[id], server.workouts[id]);
	assert.equal(done(m)[0][0], "x");
	assert.equal(done(m)[1][0], "x");
	assert.equal(m.updatedAt, 3_000);
	// the phone's push arriving after the assistant's write changes nothing to that
	const late = mergeLogbooks(server, phone).workouts[id];
	assert.deepEqual(plain(late), plain(m));
});

test("the same set changed on both sides: the latest change wins, the rest of each copy stays", () => {
	const { book, id } = started();
	const phone = tick(tick(book, id, 0, 0, 2_000), id, 0, 1, 2_500);
	const e = book.workouts[id].entries[0];
	const server = actions.updateSet(
		book,
		id,
		e.id,
		e.sets[0].id,
		{ w: 45, reps: 4, done: true },
		3_000,
	);
	const m = both(phone.workouts[id], server.workouts[id]);
	assert.equal(m.entries[0].sets[0].w, 45);
	assert.equal(m.entries[0].sets[1].done, true);
});

test("a removed set does not come back from a copy that still has it; a set changed after it does", () => {
	const { book, id } = started();
	const e = book.workouts[id].entries[0];
	const last = e.sets.at(-1)?.id as string;
	const server = actions.removeSet(book, id, e.id, last, 2_000);
	// the phone never saw the removal and ticks another set
	const phone = tick(book, id, 1, 0, 3_000);
	const m = both(phone.workouts[id], server.workouts[id]);
	assert.equal(m.entries[0].sets.length, e.sets.length - 1);
	assert.equal(done(m)[1][0], "x");
	// the phone fills the very set the assistant removed, after the removal: it is there again
	const refilled = actions.updateSet(
		book,
		id,
		e.id,
		last,
		{ w: 27, reps: 6, done: true },
		4_000,
	);
	const back = both(refilled.workouts[id], server.workouts[id]);
	assert.equal(back.entries[0].sets.length, e.sets.length);
	assert.equal(back.entries[0].sets.at(-1)?.reps, 6);
});

test("sets added on both sides are all there, each after the one it followed", () => {
	const { book, id } = started();
	const e = book.workouts[id].entries[0];
	const phone = actions.addSet(book, id, e.id, clock(2_000));
	const server = actions.addSet(book, id, e.id, clock(3_000));
	const m = both(phone.workouts[id], server.workouts[id]);
	assert.equal(m.entries[0].sets.length, e.sets.length + 2);
	assert.deepEqual(
		m.entries[0].sets.slice(0, e.sets.length).map((s) => s.id),
		e.sets.map((s) => s.id),
	);
});

test("The assistant finishes the workout while the phone ticks a set it had not sent", () => {
	const { book, id } = started();
	const base = tick(book, id, 0, 0, 1_500);
	const server = actions.finishWorkout(base, id, 2_000);
	assert.equal(server.workouts[id].entries.length, 1);
	// before the finish: the set is kept, the workout stays finished
	const before = tick(base, id, 1, 0, 1_800);
	const m1 = both(before.workouts[id], server.workouts[id]);
	assert.equal(m1.endedAt, 2_000);
	assert.equal(m1.entries.length, 2);
	assert.deepEqual(done(m1), ["x", "x"]);
	// after the finish, on a phone that had not heard of it: the set and its exercise come back,
	// the other sets never done stay dropped, the workout stays finished
	const after = tick(base, id, 2, 1, 3_000);
	const m2 = both(after.workouts[id], server.workouts[id]);
	assert.equal(m2.endedAt, 2_000);
	assert.deepEqual(done(m2), ["x", "x"]);
	assert.equal(m2.entries[1].key, book.workouts[id].entries[2].key);
});

test("a note and an assisted flag written on one side survive sets ticked on the other", () => {
	const { book, id } = started();
	const e = book.workouts[id].entries[1];
	const server = actions.setEntryNote(book, id, e.id, "Bench on 3", 2_000);
	const phone = tick(tick(book, id, 1, 0, 2_500), id, 1, 1, 3_000);
	const m = both(phone.workouts[id], server.workouts[id]);
	assert.equal(m.entries[1].note, "Bench on 3");
	assert.deepEqual(done(m)[1].slice(0, 2), "xx");
});

test("a swap on one side keeps the sets done on the other for the first exercise", () => {
	const { book, id } = started();
	const e = book.workouts[id].entries[0];
	// the phone swaps to the alternative with nothing done; the assistant had logged a set first
	const server = tick(book, id, 0, 0, 2_000);
	const phone = actions.swapExercise(book, id, e.id, clock(3_000));
	const m = both(phone.workouts[id], server.workouts[id]);
	// the swap is the later change: the first exercise went with its sets, the alternative is there
	assert.equal(m.entries[0].swapped, true);
	// Undo of the swap on the phone (a snapshot from before it) brings the first exercise back
	const undone = actions.restoreWorkout(
		phone,
		book.workouts[id],
		phone.workouts[id],
		4_000,
	);
	const m2 = both(undone.workouts[id], server.workouts[id]);
	assert.equal(m2.entries[0].name, e.name);
	assert.equal(m2.entries.length, book.workouts[id].entries.length);
});

test("a set added to an exercise removed since goes with it, whichever copies meet first", () => {
	const { book, id } = started();
	const e = book.workouts[id].entries[0];
	// one device adds a set, another swaps the exercise away, a third ticks a set of it after that
	const added = actions.addSet(book, id, e.id, clock(2_000)).workouts[id];
	const swapped = actions.swapExercise(book, id, e.id, clock(3_000));
	const ticked = tick(book, id, 0, 0, 4_000).workouts[id];
	const left = mergeWorkouts(
		mergeWorkouts(added, swapped.workouts[id]),
		ticked,
	);
	const right = mergeWorkouts(
		added,
		mergeWorkouts(swapped.workouts[id], ticked),
	);
	const of = (w: Workout) => w.entries.find((x) => x.id === e.id)?.sets.length;
	assert.equal(of(left), 1);
	assert.equal(of(right), 1);
});

test("the caller gets its own copy back when it already holds everything", () => {
	const { book, id } = started();
	const newer = tick(book, id, 0, 0, 2_000);
	const a = newer.workouts[id];
	assert.equal(mergeWorkouts(a, book.workouts[id]), a);
	assert.equal(mergeWorkouts(book.workouts[id], a), a);
	// the same workout through JSON (a device's copy): still the stored object
	const copy = JSON.parse(JSON.stringify(a)) as Workout;
	assert.equal(mergeWorkouts(a, copy), a);
	// and a whole logbook keeps its records
	const merged = mergeLogbooks(newer, JSON.parse(JSON.stringify(newer)));
	assert.equal(merged.workouts[id], a);
});

test("two copies changed at the same time are told apart, so the phone still sends its own", () => {
	const { book, id } = started();
	const phone = tick(book, id, 0, 0, 2_000);
	const server = tick(book, id, 1, 0, 3_000);
	const merged = mergeLogbooks(server, phone);
	assert.equal(merged.workouts[id].updatedAt, server.workouts[id].updatedAt);
	assert.equal(sameLogbook(merged, server), false);
	assert.equal(sameLogbook(merged, merged), true);
});

// ---- clocks that differ ----

const MINUTE = 60_000;
const NOON = Date.UTC(2027, 2, 10, 12);
const OFF = [3, -3, 24 * 60, -24 * 60].map((m) => m * MINUTE);

test("a change made after another was seen wins, whatever the clock of the device says", () => {
	for (const off of OFF) {
		// two hands on one workout, `off` apart: each makes a change on what the other sent
		const at = { phone: (t: number) => t + off, assistant: (t: number) => t };
		for (const [one, two] of [
			["phone", "assistant"],
			["assistant", "phone"],
		] as const) {
			const where = `${two} after ${one}, the phone ${off / MINUTE} minutes off`;
			const r = actions.startWorkout(
				withPlan(emptyLogbook()),
				day.id,
				clock(at[one](NOON)),
			);
			const { id } = r;
			const own = (b: Logbook) => b.workouts[id].entries[0];
			const base = tick(r.book, id, 0, 0, at[one](NOON + MINUTE));
			const { id: eid, sets } = own(base);
			const t = at[two](NOON + 2 * MINUTE);
			const after: Record<string, [Logbook, (w: Workout) => boolean]> = {
				edit: [
					actions.updateSet(base, id, eid, sets[0].id, { w: 41, reps: 5 }, t),
					(w) => w.entries[0].sets[0].w === 41,
				],
				untick: [
					actions.updateSet(base, id, eid, sets[0].id, { done: false }, t),
					(w) => !w.entries[0].sets[0].done,
				],
				remove: [
					actions.removeSet(base, id, eid, sets[0].id, t),
					(w) => w.entries[0].sets.every((s) => s.id !== sets[0].id),
				],
				add: [
					actions.addSet(base, id, eid, clock(t)),
					(w) => w.entries[0].sets.length === sets.length + 1,
				],
				swap: [
					actions.swapExercise(base, id, eid, clock(t)),
					(w) => w.entries[1].swapped === true,
				],
				note: [
					actions.setEntryNote(base, id, eid, "seat 4", t),
					(w) => w.entries[0].note === "seat 4",
				],
				finish: [
					actions.finishWorkout(base, id, t),
					(w) => w.endedAt != null && w.endedAt >= w.startedAt,
				],
				delete: [actions.deleteWorkout(base, id, t), (w) => w.deleted === true],
			};
			for (const [what, [changed, holds]] of Object.entries(after)) {
				const m = both(base.workouts[id], changed.workouts[id]);
				assert.ok(holds(m), `${what}: ${where}`);
				// and the first hand, which has seen it, takes it back
				const undone = actions.restoreWorkout(
					changed,
					base.workouts[id],
					changed.workouts[id],
					at[one](NOON + 3 * MINUTE),
				);
				const back = both(changed.workouts[id], undone.workouts[id]);
				assert.ok(!holds(back), `undo of ${what}: ${where}`);
			}
		}
	}
});

test("a weigh-in, a setting and a plan changed after they were seen win too", () => {
	for (const off of OFF) {
		const t = NOON + off;
		const put = (b: Logbook, weight: number, now: number) =>
			actions.logBody(b, "2027-03-10", { weight }, clock(now));
		const base = actions.setRestSound(
			put(withPlan(emptyLogbook()), 66, NOON),
			false,
			NOON,
		);
		let next = actions.setRestSound(put(base, 65, t), true, t);
		next = actions.selectPlan(next, undefined, t);
		for (const m of [mergeLogbooks(base, next), mergeLogbooks(next, base)]) {
			assert.equal(Object.values(m.body)[0].weight, 65);
			assert.equal(m.settings.restSound, true);
			assert.equal(m.settings.planId, undefined);
		}
	}
});

// ---- Undo ----

test("Undo takes back one change, and what the assistant logged meanwhile stays", () => {
	const { book, id } = started();
	const [e] = book.workouts[id].entries;
	const changes: Record<string, (b: Logbook) => Logbook> = {
		swap: (b) => actions.swapExercise(b, id, e.id, clock(2_000)),
		"a set removed": (b) => actions.removeSet(b, id, e.id, e.sets[3].id, 2_000),
		delete: (b) => actions.deleteWorkout(b, id, 2_000),
	};
	for (const [what, change] of Object.entries(changes)) {
		const phone = change(book);
		// the assistant logs a set of the second exercise and a note, and the phone hears of it
		let assistant = tick(book, id, 1, 0, 3_000);
		assistant = actions.setEntryNote(
			assistant,
			id,
			assistant.workouts[id].entries[2].id,
			"seat 4",
			3_100,
		);
		const synced = mergeLogbooks(phone, assistant);
		const undone = actions.restoreWorkout(
			synced,
			book.workouts[id],
			phone.workouts[id],
			4_000,
		).workouts[id];
		const m = both(undone, assistant.workouts[id]);
		for (const w of [undone, m]) {
			assert.ok(!w.deleted, what);
			assert.deepEqual(
				w.entries.map((x) => x.name),
				day.exercises.map((x) => x.name),
				what,
			);
			assert.equal(w.entries[0].sets.length, e.sets.length, what);
			assert.equal(done(w)[1][0], "x", what);
			assert.equal(w.entries[2].note, "seat 4", what);
		}
	}
});

test("Undo of a swap leaves a set the assistant ticked in the exercise it brought", () => {
	const { book, id } = started();
	const [e] = book.workouts[id].entries;
	const phone = actions.swapExercise(book, id, e.id, clock(2_000));
	const since = tick(phone, id, 0, 1, 3_000);
	const undone = actions.restoreWorkout(
		since,
		book.workouts[id],
		phone.workouts[id],
		4_000,
	).workouts[id];
	const sets = Object.fromEntries(
		undone.entries.map((x) => [x.name, x.sets.length]),
	);
	assert.equal(sets[day.exercises[0].alt.name], 1);
	assert.equal(sets[e.name], e.sets.length);
});

test("Undo of an untick on a finished workout brings the set back", () => {
	const { book, id } = started();
	let b = tick(tick(book, id, 0, 0, 1_500), id, 0, 1, 1_600);
	b = actions.finishWorkout(b, id, 2_000);
	const [e] = b.workouts[id].entries;
	const off = actions.updateSet(
		b,
		id,
		e.id,
		e.sets[0].id,
		{ done: false },
		3_000,
	);
	// the server merged it: a finished workout holds only what was done
	const synced: Logbook = {
		...off,
		workouts: { [id]: both(off.workouts[id], b.workouts[id]) },
	};
	assert.equal(synced.workouts[id].entries[0].sets.length, 1);
	const undone = actions.restoreWorkout(
		synced,
		b.workouts[id],
		off.workouts[id],
		4_000,
	);
	assert.deepEqual(done(undone.workouts[id]), ["xx"]);
	assert.deepEqual(done(both(undone.workouts[id], synced.workouts[id])), [
		"xx",
	]);
});

// ---- the same day started on two devices ----

const live = (b: Logbook) =>
	Object.values(b.workouts).filter((w) => !w.deleted);
const startOn = (book: Logbook, at: number, dayId = day.id) => {
	const r = actions.startWorkout(book, dayId, clock(at));
	return { book: r.book, id: r.id };
};

test("the same day started on two devices offline is one workout with the sets of both", () => {
	const empty = withPlan(emptyLogbook());
	const a = startOn(empty, 1_000);
	const b = startOn(empty, 1_500);
	const phone = tick(tick(a.book, a.id, 0, 0, 2_000), a.id, 1, 0, 2_100);
	const tablet = tick(tick(b.book, b.id, 0, 0, 2_050), b.id, 2, 1, 2_200);
	for (const m of [
		mergeLogbooks(phone, tablet),
		mergeLogbooks(tablet, phone),
	]) {
		const [w, ...more] = live(m);
		assert.equal(more.length, 0);
		assert.equal(w.id, a.id, "the first one started");
		assert.equal(actions.startWorkout(m, day.id, clock(3_000)).id, a.id);
		assert.equal(m.workouts[b.id].into, a.id);
		assert.deepEqual(
			w.entries.map((e) => e.name),
			day.exercises.map((e) => e.name),
			"no exercise twice",
		);
		assert.deepEqual(
			w.entries.map((e) => e.sets.filter((s) => s.done).length),
			[2, 1, 1],
		);
		// as many sets as planned: a set done takes the place of an empty one
		assert.deepEqual(
			w.entries.map((e) => e.sets.length),
			day.exercises.map((e) => e.sets),
		);
		// nothing moves any more when the copies meet again
		assert.equal(sameLogbook(mergeLogbooks(m, tablet), m), true);
		assert.equal(sameLogbook(mergeLogbooks(m, phone), m), true);
	}
});

test("a device still on its own start keeps logging: its sets and its finish arrive", () => {
	const empty = withPlan(emptyLogbook());
	const a = startOn(empty, 1_000);
	const b = startOn(empty, 1_500);
	const server = mergeLogbooks(tick(a.book, a.id, 0, 0, 2_000), b.book);
	// the tablet has not read since: one more set, then Finish
	let tablet = tick(b.book, b.id, 1, 0, 9_000);
	const mid = mergeLogbooks(server, tablet);
	assert.equal(live(mid).length, 1);
	assert.deepEqual(
		live(mid)[0].entries.map((e) => e.sets.filter((s) => s.done).length),
		[1, 1, 0],
	);
	tablet = actions.finishWorkout(tablet, b.id, 10_000);
	const end = mergeLogbooks(mid, tablet);
	assert.equal(live(end).length, 1);
	assert.deepEqual(done(live(end)[0]), ["x", "x"]);
	assert.equal(live(end)[0].endedAt, 10_000);
	// a removal on the workout they share stays one, whatever the old copy still holds
	const w = live(mid)[0];
	const gone = actions.removeSet(
		mid,
		w.id,
		w.entries[1].id,
		w.entries[1].sets.find((s) => s.done)?.id as string,
		11_000,
	);
	assert.equal(done(live(mergeLogbooks(gone, tablet))[0]).join(""), "x");
});

test("three devices end on the same workout, and two sessions stay two", () => {
	const empty = withPlan(emptyLogbook());
	const all = [1_000, 1_200, 1_400].map((at, i) => {
		const s = startOn(empty, at);
		return tick(s.book, s.id, i, 0, 2_000 + i);
	});
	const [x, y, z] = all;
	for (const m of [
		mergeLogbooks(mergeLogbooks(x, y), z),
		mergeLogbooks(mergeLogbooks(z, y), x),
		mergeLogbooks(mergeLogbooks(z, x), y),
	]) {
		assert.equal(live(m).length, 1);
		assert.deepEqual(
			live(m)[0].entries.map((e) => e.sets.filter((s) => s.done).length),
			[1, 1, 1],
		);
	}
	// one finished in the morning and one opened again in the evening are two sessions
	const s = startOn(empty, 1_000);
	const morning = actions.finishWorkout(
		tick(s.book, s.id, 0, 0, 1_100),
		s.id,
		1_200,
	);
	const evening = startOn(morning, 5_000);
	assert.equal(live(evening.book).length, 2);
	assert.equal(live(mergeLogbooks(evening.book, morning)).length, 2);
});

// ---- copies written by a version from before the stamps ----

/** What the previous version of the app did to a workout: the change, and only `updatedAt`. */
const legacyTick = (w: Workout, e: number, s: number, at: number): Workout => ({
	...w,
	entries: w.entries.map((x, i) =>
		i === e
			? {
					...x,
					sets: x.sets.map((y, j) =>
						j === s ? { ...y, w: 38, reps: 7, done: true } : y,
					),
				}
			: x,
	),
	updatedAt: at,
});
const strip = (w: Workout): Workout => ({
	id: w.id,
	dayId: w.dayId,
	date: w.date,
	startedAt: w.startedAt,
	planId: w.planId,
	deload: w.deload,
	updatedAt: w.updatedAt,
	entries: w.entries.map((e) => ({
		id: e.id,
		key: e.key,
		name: e.name,
		sets: e.sets.map((s) => ({
			id: s.id,
			w: s.w,
			reps: s.reps,
			rir: s.rir,
			done: s.done,
		})),
	})),
});

test("two copies from before the stamps merge as before: the most recent wins whole", () => {
	const { w } = started();
	const old = strip(w);
	const a = legacyTick(old, 0, 0, 2_000);
	const b = legacyTick(old, 1, 0, 3_000);
	assert.equal(unstamped(a), true);
	assert.equal(mergeWorkouts(a, b), b);
	assert.equal(mergeWorkouts(b, a), b);
	assert.equal(mergeWorkouts(a, { ...a }), a);
});

test("an old version's copy counts whole as of its last change; what the assistant wrote later stays", () => {
	const { book, id, w } = started();
	// the assistant logs a set at 2000 and another at 4000 (stamped); an old phone, which saw neither,
	// ticks a set at 3000 and sends its whole workout
	let server = tick(book, id, 1, 0, 2_000);
	server = tick(server, id, 2, 0, 4_000);
	const phone = legacyTick(strip(w), 0, 0, 3_000);
	const m = both(phone, server.workouts[id]);
	assert.equal(done(m)[0][0], "x", "the old phone's set");
	assert.equal(done(m)[1][0], "-", "written before the old copy: overwritten");
	assert.equal(done(m)[2][0], "x", "written after it: kept");
	assert.equal(unstamped(m), false);
	assert.equal(m.legacyAt, 3_000);
	// its write arrived under newer parts and it now holds the merged copy: nothing to wait for
	assert.equal(legacyWriteAt(m), 0);
});

test("an old version holds a workout until the app is updated, and again if it writes again", () => {
	const { book, id, w } = started();
	const old = legacyTick(strip(w), 0, 0, 3_000);
	assert.equal(legacyWriteAt(old), 3_000, "the old version's own copy");
	// the server merges it with what it held: still the old version's write
	const onServer = both(old, book.workouts[id]);
	assert.equal(legacyWriteAt(onServer), 3_000);
	// the app is updated and ticks a set: the hold is over
	const one: Logbook = { ...emptyLogbook(), workouts: { [id]: onServer } };
	const updated = tick(one, id, 1, 0, 5_000).workouts[id];
	assert.equal(legacyWriteAt(updated), 0);
	// another device still on the old version writes after that: held again
	const again = legacyTick(updated, 2, 0, 6_000);
	assert.equal(legacyWriteAt(again), 6_000);
	assert.equal(legacyWriteAt(both(again, updated)), 6_000);
});

test("the first change by the new version on an old copy keeps the copy's weight", () => {
	const { w } = started();
	const old = legacyTick(strip(w), 0, 0, 3_000);
	const book: Logbook = { ...emptyLogbook(), workouts: { [old.id]: old } };
	const next = tick(book, old.id, 1, 0, 5_000).workouts[old.id];
	assert.equal(unstamped(next), false);
	assert.equal(next.entries[0].sets[0].at, 3_000);
	assert.equal(next.entries[1].sets[0].at, 5_000);
	assert.equal(next.legacyAt, 3_000);
});

// ---- any sequence of changes on two sides ends the same on both ----

test("three copies (two devices and the server) end the same whatever pair merges first", () => {
	let seed = 7;
	const rnd = (k: number) => {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		return seed % k;
	};
	for (let round = 0; round < 200; round++) {
		const { book, id } = started();
		const sides: Logbook[] = [book, book, book];
		let t = 2_000;
		for (let step = 0; step < 14; step++) {
			const i = rnd(3);
			const b = sides[i];
			const w = b.workouts[id];
			const e = w.entries[rnd(w.entries.length)];
			t += 1 + rnd(50);
			if (!e) continue;
			const s = e.sets[rnd(Math.max(1, e.sets.length))];
			const pick = rnd(9);
			if (pick < 5 && s)
				sides[i] = actions.updateSet(
					b,
					id,
					e.id,
					s.id,
					{ w: rnd(100), reps: rnd(12), done: rnd(3) > 0 },
					t,
				);
			else if (pick === 5) sides[i] = actions.addSet(b, id, e.id, clock(t));
			else if (pick === 6 && s)
				sides[i] = actions.removeSet(b, id, e.id, s.id, t);
			else if (pick === 7)
				sides[i] = actions.swapExercise(b, id, e.id, clock(t));
			// no reopening here: the sets left undone that come back with it depend on which copy still
			// had them, the one thing a pair of copies decides and three do not
			else if (pick === 8 && !w.endedAt)
				sides[i] = actions.finishWorkout(b, id, t);
		}
		const [a, b, c] = sides.map((x) => x.workouts[id]);
		const left = mergeWorkouts(mergeWorkouts(a, b), c);
		const right = mergeWorkouts(a, mergeWorkouts(b, c));
		const other = mergeWorkouts(mergeWorkouts(c, a), b);
		// the same sets and exercises whatever the path. Their order and the record of removals can
		// follow the copies that met first: devices only ever merge with the server, where the pair
		// is exact (the test below)
		const content = (w: Workout) =>
			plain({
				...w,
				gone: undefined,
				entries: [...w.entries]
					.sort((p, q) => (p.id < q.id ? -1 : 1))
					.map((e) => ({
						...e,
						sets: [...e.sets].sort((p, q) => (p.id < q.id ? -1 : 1)),
					})),
			});
		assert.deepEqual(content(left), content(right), `round ${round}`);
		assert.deepEqual(content(left), content(other), `round ${round}`);
	}
});

test("random changes on a phone and a server always converge, in any order of exchange", () => {
	let seed = 42;
	const rnd = (k: number) => {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		return seed % k;
	};
	for (let round = 0; round < 200; round++) {
		const { book, id } = started();
		const sides: Logbook[] = [book, book];
		let t = 2_000;
		for (let step = 0; step < 12; step++) {
			const i = rnd(2);
			const b = sides[i];
			const w = b.workouts[id];
			const e = w.entries[rnd(w.entries.length)];
			t += 1 + rnd(50);
			const pick = rnd(10);
			if (!e) continue;
			const s = e.sets[rnd(Math.max(1, e.sets.length))];
			if (pick < 5 && s)
				sides[i] = actions.updateSet(
					b,
					id,
					e.id,
					s.id,
					{ w: rnd(100), reps: rnd(12), done: rnd(3) > 0 },
					t,
				);
			else if (pick === 5) sides[i] = actions.addSet(b, id, e.id, clock(t));
			else if (pick === 6 && s)
				sides[i] = actions.removeSet(b, id, e.id, s.id, t);
			else if (pick === 7)
				sides[i] = actions.setEntryNote(b, id, e.id, `n${t}`, t);
			else if (pick === 8)
				sides[i] = actions.swapExercise(b, id, e.id, clock(t));
			else if (pick === 9)
				sides[i] = w.endedAt
					? actions.reopenWorkout(b, id, t)
					: actions.finishWorkout(b, id, t);
			// now and then the two sides exchange copies
			if (rnd(4) === 0) {
				const m = mergeLogbooks(sides[0], sides[1]);
				sides[rnd(2)] = m;
			}
		}
		const ab = mergeLogbooks(sides[0], sides[1]).workouts[id];
		const ba = mergeLogbooks(sides[1], sides[0]).workouts[id];
		assert.deepEqual(plain(ab), plain(ba), `round ${round}`);
		// merging again changes nothing, and each side keeps its own object when it holds it all
		assert.equal(mergeWorkouts(ab, sides[0].workouts[id]), ab);
		assert.equal(mergeWorkouts(ab, sides[1].workouts[id]), ab);
		const ids = ab.entries.flatMap((e) => e.sets.map((s) => s.id));
		assert.equal(new Set(ids).size, ids.length, "a set is there once");
	}
});
