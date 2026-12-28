// What a plan asks besides its days, through the connector: its lighter weeks keep their dates from one
// version to the next, its rule for stalled lifts, and the starting points without what the person refuses.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { connectToolList } from "@lifewright/app/testing";

import { actions } from "#/gym/actions";
import { firstDeloadOf } from "#/gym/logic";
import { testPlan, withPlan } from "#/gym/plan.test-util";
import { planOf } from "#/gym/types";

import module from "../../module.json" with { type: "json" };
import { people } from "./people.test-util";

const { server, start, read, write, call, close } = await people("alice");
after(close);
const { toolsFor } = await import("./mcp.server");
await start("alice", withPlan);
const inUse = async () => {
	const plan = planOf(await read("alice"));
	assert.ok(plan);
	return plan;
};
const revise = async (...operations: object[]) => {
	const r = await call("alice", "revise_plan", { apply: true, operations });
	assert.equal(r.error, false, r.text);
	return r.text;
};
const more = (sets: number) => ({
	op: "update",
	day: "Push",
	exercise: "Floor Press",
	set: { sets },
});

test("the first lighter week keeps its date from one version of the plan to the next", async () => {
	// in use for three weeks, its first lighter week in two
	const made = Date.now() - 21 * 86_400_000;
	const plan = { ...testPlan("five"), deloadEveryWeeks: 5, createdAt: made };
	await write(
		"alice",
		actions.applyPlan(await read("alice"), plan, Date.now()).book,
	);
	const first = firstDeloadOf(plan);
	assert.ok(first);
	for (const sets of [2, 3, 5]) {
		await revise(more(sets));
		const now = await inUse();
		assert.notEqual(now.id, plan.id, "a new version");
		assert.equal(firstDeloadOf(now), first);
	}
	const { text } = await call("alice", "get_plan");
	assert.match(text, /Deload every 5 weeks/);
});

test("lighter weeks and stalled lifts are settings of the plan, off until asked for", async () => {
	await revise({ op: "set_deload", every_weeks: 0 });
	assert.equal((await inUse()).deloadEveryWeeks, undefined);
	assert.match((await call("alice", "get_plan")).text, /No deload planned/);

	await revise(
		{ op: "set_deload", every_weeks: 9, sets_less: 2, load_percent: 65 },
		{ op: "set_stall", stalled_after: 6, stalled_switch: true },
	);
	const now = await inUse();
	assert.equal(now.deloadEveryWeeks, 9);
	assert.equal(now.deloadSetsLess, 2);
	assert.equal(now.deloadLoad, 65);
	assert.equal(now.stallAfter, 6);
	assert.equal(now.stallSwap, true);
	const { text } = await call("alice", "get_plan");
	assert.match(
		text,
		/Deload every 9 weeks \(65 % of the usual weight, 2 sets less/,
	);
	assert.match(text, /stalled after 6 sessions/);
	// another change keeps them
	await revise(more(4));
	assert.equal((await inUse()).stallAfter, 6);
	assert.equal((await inUse()).deloadLoad, 65);
	await revise({ op: "set_stall", stalled_after: 0 });
	assert.equal((await inUse()).stallAfter, undefined);
	assert.equal((await inUse()).stallSwap, undefined);
});

test("a starting plan leaves out what the person refuses, and the tool says so", async () => {
	const me = {
		...(await server.as("alice")),
		answers: {
			daysPerWeek: 1,
			equipment: "none",
			excluded: ["squats", "my left knee"],
		},
	};
	const assistant = await connectToolList(await toolsFor(me), me);
	const { error, out } = await assistant.call("select_plan", {
		plan: "Full body",
		starting: true,
	});
	await assistant.close();
	const text = out.join("\n");
	assert.equal(error, false, text);
	assert.match(text, /Left out, as they said no to them: .*Split Squat/);
	assert.match(text, /my left knee: no exercise here has that name/);
	const plan = await inUse();
	assert.equal(plan.days.length, 1);
	assert.doesNotMatch(JSON.stringify(plan.days), /Squat|Pull-Up/);
	assert.ok(plan.days[0].exercises.every((e) => e.step === 0));
	assert.ok(!("leftOut" in plan), "what was left out is said, not stored");
});

test("the tagline is true of an app that holds no coach yet", () => {
	assert.doesNotMatch(module.tagline, /^In the words|your coach/i);
	assert.match(module.tagline, /a coach you trust, once you add one/);
});

test("a last set to failure is a number of the plan, and new words for the effort drop it", async () => {
	// the test before leaves another plan in use
	await write(
		"alice",
		actions.applyPlan(await read("alice"), testPlan("effort"), Date.now()).book,
	);
	const press = async () =>
		(await inUse()).days
			.flatMap((d) => d.exercises)
			.find((e) => e.name === "Floor Press");
	const set = (what: object) => ({ ...more(3), set: what });
	await revise(
		set({ effort: "1 RIR, last set to failure", rir: 1, rir_last: 0 }),
	);
	assert.deepEqual([(await press())?.rir, (await press())?.rirLast], [1, 0]);
	await revise(set({ sets: 4 }));
	assert.equal((await press())?.rirLast, 0);
	await revise(set({ effort: "2 RIR" }));
	assert.equal((await press())?.rirLast, undefined);
});
