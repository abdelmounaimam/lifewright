import assert from "node:assert/strict";
import { test } from "node:test";

import { evenSchedule, monthlyOf } from "./loan-schedule";

test("the same amount each month, then the rest", () => {
	const plan = evenSchedule(100_000, 30_000, "2027-11");
	assert.deepEqual(plan, [
		{ month: "2027-11", amountCents: 30_000 },
		{ month: "2027-12", amountCents: 30_000 },
		{ month: "2028-01", amountCents: 30_000 },
		{ month: "2028-02", amountCents: 10_000 },
	]);
	assert.equal(monthlyOf(plan ?? []), 30_000);
});

test("nothing a month is no schedule, too little a month is refused", () => {
	assert.deepEqual(evenSchedule(100_000, 0, "2027-01"), []);
	assert.equal(evenSchedule(100_000, 10, "2027-01"), null);
	assert.equal(monthlyOf([]), 0);
});
