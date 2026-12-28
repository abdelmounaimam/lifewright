// The leaderboards as the assistant reads them: the top places and the person's own row, nothing about how
// many are ranked or who is last.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
	type DisciplineEntry,
	disciplinePage,
	strengthPages,
} from "#/gym/board";

import { boardText } from "./board-text.server";

const week = "2027-03-08";
const entry = (
	key: string,
	name: string,
	done: number,
	planned: number,
): DisciplineEntry => ({ key, name, done, planned, sets: done * 10 });
const people = [
	entry("k1", "Ana", 3, 3),
	entry("k2", "Ben", 5, 6),
	entry("k3", "Cleo", 2, 4),
	entry("k4", "Dan", 1, 4),
	entry("k5", "Eve", 0, 4),
];
const strong = [
	{
		key: "k1",
		name: "Ana",
		sex: "f" as const,
		bodyweight: 57.68,
		lifts: { Squat: 74.36 },
	},
	{
		key: "k4",
		name: "Dan",
		sex: "m" as const,
		bodyweight: 88.29,
		lifts: { Squat: 126.43 },
	},
];
const view = (viewer: string, name: string) =>
	boardText({
		member: { name, sex: null },
		today: "2027-03-09",
		discipline: [disciplinePage(week, people, viewer)],
		strength: { needs: "curve", pages: strengthPages(strong, viewer) },
	});

test("someone who has not joined gets no board", () => {
	const text = boardText({ member: null, suggestedName: "Dan" });
	assert.match(text, /has not joined/);
	assert.doesNotMatch(text, /DISCIPLINE|STRENGTH/);
});

test("the top places and the person's own row, once each", () => {
	const text = view("k4", "Dan");
	assert.match(text, /1\. Ana: 3\/3 sessions, 30 hard sets/);
	assert.match(text, /2\. Ben: 5\/6/);
	assert.match(text, /4\. Dan \(the person\): 1\/4/);
	assert.equal(text.match(/Dan \(the person\): 1\/4/g)?.length, 1);
	// a person in the top places is not repeated under them
	assert.equal(view("k1", "Ana").match(/Ana \(the person\): 3\/3/g)?.length, 1);
});

test("the last place is never named to others, nor a body weight or kilos", () => {
	const text = view("k1", "Ana");
	assert.doesNotMatch(text, /Eve/);
	assert.doesNotMatch(text, /Dan/);
	for (const secret of ["57.68", "88.29", "74.36", "126.43", "k1", "k4"])
		assert.ok(!text.includes(secret), `leaks ${secret}`);
	assert.match(text, /have not chosen a DOTS curve/);
});
