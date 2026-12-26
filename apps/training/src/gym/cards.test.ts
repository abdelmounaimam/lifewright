import assert from "node:assert/strict";
import { test } from "node:test";

import { allDone, nextTodo, openIndex } from "./cards.ts";
import type { Workout } from "./types.ts";

/** A workout from one string per exercise: "x" a ticked set, "." a set to do. */
const workout = (rows: string[], ended = false): Workout => {
	const sets = rows.map((row) =>
		Array.from({ length: row.length }, (_, j) => row.charAt(j) === "x"),
	);
	return build(sets, ended);
};
const build = (sets: boolean[][], ended: boolean): Workout => ({
	id: "w",
	dayId: "d",
	date: "2027-03-10",
	startedAt: 1,
	endedAt: ended ? 2 : undefined,
	updatedAt: 1,
	entries: sets.map((row, i) => ({
		id: `e${i}`,
		key: `k${i}`,
		name: `Exercise ${i}`,
		sets: row.map((done, j) => ({
			id: `s${i}-${j}`,
			w: null,
			reps: null,
			rir: null,
			done,
		})),
	})),
});

test("a fresh workout and a saved one open on the first exercise", () => {
	assert.equal(openIndex(workout(["..", ".."])), 0);
	assert.equal(openIndex(workout(["xx", "x."], true)), 0);
});

test("a workout in progress opens on the first exercise with a set to do", () => {
	assert.equal(openIndex(workout(["xx", "x.", ".."])), 1);
	// everything ticked, not finished yet: the first card
	assert.equal(openIndex(workout(["xx", "xx"])), 0);
});

test("after an exercise comes the next one with a set to do", () => {
	const w = workout(["xx", "xx", "xx", ".."]);
	assert.equal(nextTodo(w, "e1"), 3);
	assert.equal(allDone(w.entries[1]), true);
	assert.equal(allDone(w.entries[3]), false);
});

test("after the last one comes an exercise skipped before, and nothing once all is ticked", () => {
	assert.equal(nextTodo(workout(["xx", "..", "xx"]), "e2"), 1);
	assert.equal(nextTodo(workout(["xx", "xx"]), "e1"), null);
	assert.equal(nextTodo(workout(["xx", ".."]), "gone"), null);
	assert.equal(nextTodo(undefined, "e0"), null);
});
