// The phone and the assistant on the same data, through the real tools of the connector:
// - both write to the same open workout and every set is kept, whoever sends last;
// - a phone still on a version that cannot merge set by set holds its open workout for 30 minutes;
// - a session told in one message is logged in one call, or not at all;
// - a plan change the person asked for is put in use in one call, and the plan before stays stored.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { actions, activeWorkout, type Clock, uid } from "#/gym/actions";
import { withPlan } from "#/gym/plan.test-util";
import { days, setActivePlan } from "#/gym/program";
import { type Logbook, planOf, type Workout } from "#/gym/types";

import { people } from "./people.test-util";

const {
	server,
	read: readOf,
	write,
	start,
	call: callAs,
	close,
} = await people("alice");
after(close);
const { today } = await server.as("alice");
await start("alice", withPlan);
const call = (name: string, args = {}) => callAs("alice", name, args);

// ---- the phone: the app's own actions on its own copy, sent whole as PUT /api/logbook does ----

const clock = (now = Date.now()): Clock => ({
	now,
	today,
	uid,
});
/** The logbook, and the plan the app reads follows it, as on the phone. */
const read = async () => {
	const book = await readOf("alice");
	setActivePlan(planOf(book), Object.values(book.plans ?? {}));
	return book;
};
const send = (book: Logbook) => write("alice", book);
const open = (book: Logbook): Workout => {
	const w = activeWorkout(book);
	assert.ok(w, "a workout is open");
	return w;
};
/** Ticks the first set not done of an exercise, as the app does. */
function tick(book: Logbook, exercise: number, now = Date.now()) {
	const w = open(book);
	const e = w.entries[exercise];
	const s = e.sets.find((x) => !x.done);
	assert.ok(s, `${e.name} has a set left`);
	return actions.updateSet(
		book,
		w.id,
		e.id,
		s.id,
		{ done: true, w: 31, reps: 9, rir: 1 },
		now,
	);
}
const doneBy = (book: Logbook) =>
	open(book).entries.map((e) => e.sets.filter((s) => s.done).length);
/** The copy a version from before the set-by-set merge would hold: no stamps, a newer updatedAt. */
function asOldVersion(book: Logbook, at: number): Logbook {
	const w = open(book);
	const { stampedAt: _s, metaAt: _m, gone: _g, legacyAt: _l, ...rest } = w;
	const old: Workout = {
		...rest,
		updatedAt: at,
		entries: w.entries.map(({ at: _a, ...e }) => ({
			...e,
			sets: e.sets.map(({ at: _b, ...s }) => s),
		})),
	};
	return { ...book, workouts: { ...book.workouts, [w.id]: old } };
}

test("a workout started on the phone: the assistant and the phone both log to it, every set is kept", async () => {
	// the phone starts the session and ticks a set
	let phone = actions.startWorkout(await read(), days()[0].id, clock()).book;
	phone = await send(tick(phone, 0));
	const names = open(phone).entries.map((e) => e.name);

	// the assistant logs another exercise seconds later: no refusal
	const logged = await call("log_sets", {
		exercise: names[1],
		sets: [{ weight: 26, reps: 11 }, { reps: 9 }],
	});
	assert.equal(logged.error, false, logged.text);
	assert.match(logged.text, /^Logged: /);
	assert.match(logged.text, /\nNext: /);
	const note = await call("set_exercise_note", {
		exercise: names[0],
		note: "Bench on 3",
	});
	assert.equal(note.error, false, note.text);

	// the phone, which has not read since, ticks one more set and sends its whole copy
	const merged = await send(tick(phone, 2, Date.now() + 5));
	assert.deepEqual(doneBy(merged).slice(0, 3), [1, 2, 1]);
	assert.equal(open(merged).entries[0].note, "Bench on 3");

	// and the assistant finishes it while the phone still shows it open
	const done = await call("finish_workout");
	assert.equal(done.error, false, done.text);
	assert.match(done.text, /^Finished: .*4 sets over 3 exercises/);
	assert.equal(activeWorkout(await read()), undefined);
});

test("an older app version holds its open workout for 30 minutes, with the reason and the way out", async () => {
	const started = await call("start_workout", { day: "Push" });
	assert.equal(started.error, false, started.text);
	const fresh = await read();
	const name = open(fresh).entries[0].name;

	// the old version wrote to it a minute ago
	await send(asOldVersion(fresh, open(fresh).updatedAt + 1));
	const refused = await call("log_sets", {
		exercise: name,
		sets: [{ weight: 26, reps: 9 }],
	});
	assert.equal(refused.error, true);
	assert.match(
		refused.text,
		/a version of the app that does not say what it changed/,
	);
	assert.match(refused.text, /tap the update/);
	assert.deepEqual(doneBy(await read())[0], 0, "nothing was logged");
	// reading stays possible
	assert.equal((await call("get_workout")).error, false);

	// the app is updated and ticks a set: both hands again
	await send(tick(await read(), 1));
	const after = await call("log_sets", {
		exercise: name,
		sets: [{ weight: 26, reps: 9 }],
	});
	assert.equal(after.error, false, after.text);
	assert.deepEqual(doneBy(await read()).slice(0, 2), [1, 1]);
	const gone = await call("delete_workout", {
		workout: open(await read()).id,
	});
	assert.equal(gone.error, false, gone.text);
});

test("an old version that stopped writing 30 minutes ago holds nothing", async () => {
	// a workout started 40 minutes ago on an old version, last touched 31 minutes ago
	const t0 = Date.now() - 40 * 60_000;
	const phone = actions.startWorkout(
		await read(),
		days()[0].id,
		clock(t0),
	).book;
	const sent = await send(asOldVersion(phone, t0 + 9 * 60_000));
	const name = open(sent).entries[0].name;
	const logged = await call("log_sets", {
		exercise: name,
		sets: [{ weight: 26, reps: 9 }],
	});
	assert.equal(logged.error, false, logged.text);
	const gone = await call("delete_workout", {
		workout: open(await read()).id,
	});
	assert.equal(gone.error, false, gone.text);
});

test("The assistant and a phone whose clock is wrong: the change made on what was seen wins", async () => {
	for (const minutes of [3, -3, 24 * 60, -24 * 60]) {
		const at = () => Date.now() + minutes * 60_000;
		const where = `the phone ${minutes} minutes off`;
		let phone = actions.startWorkout(
			await read(),
			days()[0].id,
			clock(at()),
		).book;
		phone = await send(tick(phone, 0, at()));
		const { id, entries } = open(phone);
		const [{ id: eid, name, sets }] = entries;
		const first = async () => (await read()).workouts[id].entries[0].sets[0];

		// the assistant corrects the set of the phone
		const edited = await call("edit_set", { exercise: name, set: 1, reps: 6 });
		assert.equal(edited.error, false, edited.text);
		assert.equal((await first()).reps, 6, where);
		// the phone reads it and corrects it again
		phone = await send(
			actions.updateSet(
				await read(),
				id,
				eid,
				sets[0].id,
				{ reps: 8, w: 33 },
				at(),
			),
		);
		assert.equal((await first()).reps, 8, where);
		// the assistant removes it, and the old copy of the phone does not bring it back
		const removed = await call("remove_set", { exercise: name, set: 1 });
		assert.equal(removed.error, false, removed.text);
		await send(phone);
		assert.notEqual((await first()).id, sets[0].id, where);
		// the phone adds one, the assistant deletes the workout, the phone brings it back
		phone = await send(actions.addSet(await read(), id, eid, clock(at())));
		assert.equal(phone.workouts[id].entries[0].sets.length, sets.length, where);
		assert.equal((await call("delete_workout", { workout: id })).error, false);
		const deleted = await read();
		assert.equal(deleted.workouts[id].deleted, true, where);
		await send(
			actions.restoreWorkout(
				deleted,
				phone.workouts[id],
				deleted.workouts[id],
				at(),
			),
		);
		assert.ok(!(await read()).workouts[id].deleted, where);
		assert.equal((await call("delete_workout", { workout: id })).error, false);
	}
});

test("a tool that changed nothing says so, and writes nothing", async () => {
	await call("start_workout", { day: "Push" });
	const name = open(await read()).entries[0].name;
	const again = async (tool: string, args: object) => {
		const one = await call(tool, args);
		assert.equal(one.error, false, one.text);
		assert.doesNotMatch(one.text, /^Nothing was changed/);
		const before = await read();
		const two = await call(tool, args);
		assert.equal(two.error, false, two.text);
		assert.match(two.text, /^Nothing was changed/, tool);
		assert.doesNotMatch(two.text, /^(Changed|Set \d|Logged|Saved)/m, tool);
		assert.deepEqual(await read(), before, tool);
	};
	await call("log_sets", { exercise: name, sets: [{ weight: 31, reps: 9 }] });
	await again("edit_set", { exercise: name, set: 1, reps: 7 });
	await again("set_exercise_note", { exercise: name, note: "seat 4" });
	await again("log_body", { waist: 81 });
	await again("set_settings", { rest_sound: false });
	await again("set_deload", { action: "start", until: today });
	await again("set_deload", { action: "end" });
	const gone = await call("delete_workout", {
		workout: open(await read()).id,
	});
	assert.equal(gone.error, false, gone.text);
});

test("the same day started on two phones offline: the assistant sees one workout, never the empty one", async () => {
	const base = await read();
	const one = actions.startWorkout(
		base,
		days()[0].id,
		clock(Date.now() - 9_000),
	);
	const two = actions.startWorkout(
		base,
		days()[0].id,
		clock(Date.now() - 5_000),
	);
	await send(two.book);
	await send(tick(tick(one.book, 0), 1));
	await send(tick(two.book, 2));
	const book = await read();
	assert.equal(open(book).id, one.id);
	assert.deepEqual(doneBy(book), [1, 1, 1]);
	const seen = await call("get_workout");
	assert.match(seen.text, new RegExp(one.id));
	assert.doesNotMatch(seen.text, new RegExp(two.id));
	assert.doesNotMatch((await call("query_log")).text, new RegExp(two.id));
	// what the assistant logs now is on both phones
	const logged = await call("log_sets", {
		exercise: open(book).entries[0].name,
		sets: [{ weight: 30, reps: 8 }],
	});
	assert.equal(logged.error, false, logged.text);
	const phone = await send(tick(two.book, 2));
	assert.deepEqual(doneBy(phone), [2, 1, 1]);
	// a tool given the id of the other one works on the one it became
	const gone = await call("delete_workout", { workout: two.id });
	assert.equal(gone.error, false, gone.text);
	assert.equal(activeWorkout(await read()), undefined);
});

test("The assistant logs to a lift started as assisted because the last time was", async () => {
	const session = async (weight: number) => {
		await call("start_workout", { day: "Pull" });
		const entry = async () =>
			open(await read()).entries.find((x) => x.name === "Chin-Up");
		const before = Boolean((await entry())?.assisted);
		const logged = await call("log_sets", {
			exercise: "Chin-Up",
			sets: [{ weight, reps: 6 }],
		});
		assert.equal(logged.error, false, logged.text);
		const e = await entry();
		assert.equal(e?.sets[0].w, weight);
		assert.equal((await call("finish_workout")).error, false);
		return [before, Boolean(e?.assisted)];
	};
	assert.deepEqual(await session(-20), [false, true]);
	assert.deepEqual(await session(-15), [true, true]);
	// added weight this time: the field of the phone must not read it as help
	assert.deepEqual(await session(5), [true, false]);
});

test("a session told in one message: several exercises in one call, or nothing", async () => {
	const started = await call("start_workout", { day: "Push" });
	assert.equal(started.error, false, started.text);
	assert.match(
		(await call("start_workout", { day: "Push" })).text,
		/^Already open/,
	);
	const names = open(await read()).entries.map((e) => e.name);

	const wrong = await call("log_sets", {
		exercises: [
			{ exercise: names[0], sets: [{ weight: 43, reps: 9 }] },
			{ exercise: "no such lift at all", sets: [{ reps: 5 }] },
		],
	});
	assert.equal(wrong.error, true);
	assert.match(wrong.text, /^Nothing was logged/);
	assert.deepEqual(doneBy(await read())[0], 0);

	const all = await call("log_sets", {
		exercises: [
			{
				exercise: names[0],
				sets: [{ weight: 43, reps: 9 }, { reps: 7 }, { reps: 6 }, { reps: 6 }],
			},
			{ exercise: names[1], sets: [{ weight: 18, reps: 13 }], note: "easy" },
		],
		finish: true,
	});
	assert.equal(all.error, false, all.text);
	assert.match(all.text, /^Logged: .* \| .*Finished: /s);
	const book = await read();
	assert.equal(activeWorkout(book), undefined);
	const w = Object.values(book.workouts)
		.filter((x) => !x.deleted)
		.sort((a, b) => b.updatedAt - a.updatedAt)[0];
	// more sets than planned are added, the weight left out repeats the last one
	assert.deepEqual(
		w.entries[0].sets.map((s) => `${s.w}x${s.reps}`),
		["43x9", "43x7", "43x6", "43x6"],
	);
	assert.equal(w.entries[1].note, "easy");
	// a finished workout only keeps what was done
	assert.ok(w.entries.every((e) => e.sets.every((s) => s.done)));
});

test("a session of an earlier day is logged after the fact, never one in the future", async () => {
	const future = await call("start_workout", { date: "2999-01-01" });
	assert.equal(future.error, true);
	assert.match(future.text, /in the future/);

	const day = days()[1];
	const past = await call("start_workout", {
		day: day.name,
		date: "2026-02-10",
	});
	assert.equal(past.error, false, past.text);
	assert.match(past.text, /^Opened for 2026-02-10/);
	const done = await call("log_sets", {
		exercise: day.exercises[0].name,
		sets: [{ weight: 34, reps: 9 }],
		finish: true,
	});
	assert.equal(done.error, false, done.text);
	const w = Object.values((await read()).workouts).find(
		(x) => x.date === "2026-02-10",
	);
	assert.ok(w?.endedAt, "finished");
	assert.equal(w.endedAt, w.startedAt, "no duration is made up");
	assert.ok(!w.deload, "a past day takes no deload from this week");
	// the same day twice is refused, with the way to add to it
	const twice = await call("start_workout", {
		day: day.name,
		date: "2026-02-10",
	});
	assert.equal(twice.error, true);
	assert.match(twice.text, /reopen_workout/);
});

const stored = (book: Logbook) =>
	Object.values(book.plans ?? {}).filter((p) => !p.deleted).length;

test("a plan change asked for is in use in one call; the plan before stays; a draft waits", async () => {
	const ex = days()[0].exercises[2];
	const now = await call("revise_plan", {
		apply: true,
		operations: [
			{
				op: "update",
				day: days()[0].name,
				exercise: ex.name,
				set: { sets: ex.sets + 1 },
			},
		],
	});
	assert.equal(now.error, false, now.text);
	assert.match(now.text, /in use/i);
	let book = await read();
	assert.equal(
		stored(book),
		2,
		"stored as a new version, beside the one before",
	);
	assert.ok(book.settings.planId, "and in use");

	// without apply: a draft, the plan in use does not move
	const draft = await call("revise_plan", {
		operations: [
			{
				op: "update",
				day: days()[0].name,
				exercise: ex.name,
				set: { sets: ex.sets + 2 },
			},
		],
	});
	assert.equal(draft.error, false, draft.text);
	assert.match(draft.text, /draft/i);
	assert.equal(stored(await read()), 2);
	assert.match((await call("get_plan")).text, /DRAFT/);

	// a change asked for meanwhile goes to the plan in use; the draft is left alone, and said so
	const over = await call("revise_plan", {
		apply: true,
		operations: [
			{
				op: "update",
				day: days()[0].name,
				exercise: ex.name,
				set: { sets: ex.sets + 3 },
			},
		],
	});
	assert.equal(over.error, false, over.text);
	assert.match(over.text, /draft is still waiting/);
	assert.equal(
		stored(await read()),
		3,
		"one more version, the one before is kept",
	);
	const plan = await call("get_plan");
	assert.match(plan.text, new RegExp(`${ex.name}: ${ex.sets + 3} × `));
	assert.match(plan.text, /DRAFT/);
	// the versions are told apart: each with its date and id
	assert.match(plan.text, /Other stored plans.*id coach-/);

	// the draft got the same change: applying it later would not undo it
	assert.match(over.text, /it got the same change/);
	const draftNow = await call("get_plan");
	assert.doesNotMatch(
		draftNow.text.slice(draftNow.text.indexOf("DRAFT")),
		new RegExp(`${ex.name}: ${ex.sets + 3} → `),
	);

	// three more changes in a row: the versions in between do not pile up in the app
	for (const n of [1, 2, 3]) {
		const r = await call("revise_plan", {
			apply: true,
			operations: [
				{
					op: "update",
					day: days()[0].name,
					exercise: ex.name,
					set: { sets: n },
				},
			],
		});
		assert.equal(r.error, false, r.text);
	}
	// kept: the plan they started from, the one in use and the one just before it (one step back)
	assert.equal(stored(await read()), 3);

	const dropped = await call("discard_draft");
	assert.equal(dropped.error, false, dropped.text);
	assert.match((await call("get_plan")).text, /No draft waiting/);
	assert.match((await call("discard_draft")).text, /no draft/);

	// an operation that does not exist is named, with the ones that do
	const bad = await call("revise_plan", { operations: [{ op: "explode" }] });
	assert.equal(bad.error, true);

	// back to the plan they started from
	const back = await call("select_plan", { plan: "test-plan" });
	assert.equal(back.error, false, back.text);
	book = await read();
	assert.equal(stored(book), 3, "the changed versions are still stored");
	assert.equal(book.settings.planId, "test-plan");
});

test("without a plan a workout has nothing to start from, and the answer says how to get one", async () => {
	const none = await call("select_plan", { plan: "none" });
	assert.equal(none.error, false, none.text);
	const refused = await call("start_workout");
	assert.equal(refused.error, true);
	assert.match(refused.text, /propose_plan/);
	assert.match(refused.text, /starting: true/);
	const listed = await call("get_plan");
	assert.match(listed.text, /Full body/);

	const plain = await call("select_plan", {
		plan: "Full body",
		starting: true,
	});
	assert.equal(plain.error, false, plain.text);
	assert.equal((await read()).settings.planId, "start-full-body");
	const started = await call("start_workout", { day: "Full body A" });
	assert.equal(started.error, false, started.text);
});
