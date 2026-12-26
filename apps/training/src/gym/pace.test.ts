import assert from "node:assert/strict";
import { after, test } from "node:test";

import { expectedSoFar } from "./logic.ts";
import { TEST_DAYS } from "./plan.test-util.ts";
import { type Muscle, type StoredPlan, setActivePlan } from "./program.ts";
import type { Logbook } from "./types.ts";

const BASE = TEST_DAYS[0].exercises[0];

/** A plan with one Tuesday session: these sets of one exercise per muscle. */
const plan = (id: string, sets: Partial<Record<Muscle, number>>): StoredPlan =>
	({
		id,
		name: id,
		days: [
			{
				...TEST_DAYS[0],
				id: `${id}-tue`,
				weekday: 2,
				exercises: Object.entries(sets).map(([m, n]) => ({
					...BASE,
					key: `${id}-${m}`,
					name: `${id} ${m}`,
					muscles: [m as Muscle],
					sets: n,
				})),
			},
		],
	}) as unknown as StoredPlan;

after(() => setActivePlan(null, []));

test("a switch to a lighter plan mid-week never leaves more due than the new week asks", () => {
	const old = plan("old", { quads: 6, chest: 2 });
	const now = plan("now", { quads: 3, chest: 5 });
	setActivePlan(now, [old, now]);
	const book = {
		workouts: {
			w1: {
				id: "w1",
				dayId: "old-tue",
				date: "2027-03-02",
				startedAt: 1,
				endedAt: 2,
				entries: [],
				updatedAt: 2,
			},
		},
		body: {},
		plans: { old, now },
		settings: {
			planId: "now",
			planLog: [
				{ id: "old", at: new Date("2027-02-15T12:00:00").getTime() },
				{ id: "now", at: new Date("2027-03-14T12:00:00").getTime() },
			],
		},
	} as unknown as Logbook;
	// Tuesday 9 March was owed under the old plan
	const due = expectedSoFar(book, "2027-03-08", "2027-03-14");
	assert.equal(due.quads, 3); // 6 under the old plan, capped at the new week's 3
	assert.equal(due.chest, 2); // below the new total: kept as it was owed
});
