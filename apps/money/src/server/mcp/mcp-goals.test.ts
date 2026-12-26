// get_goals through MCP: the emergency goal's need, dates from the plan, the loan's payoff date.

import assert from "node:assert/strict";
import { test } from "node:test";

import { at, behind, highFirstLevel, on, onTexts, toolsOf } from "./test-kit";
import { createFakeService } from "./tools/fake-service";

test("get_goals: an emergency goal's needed amount says it is on top of the plan's transfers", async () => {
	const c = await onTexts(highFirstLevel("2026-11-20"));
	const [summary, json] = await c.call("get_goals");
	const first = JSON.parse(json ?? "{}").goals.find(
		(g: { kind: string; name: string }) => g.name === "First level",
	);
	assert.equal(first.needed_per_month, 190);
	assert.equal(
		first.needed_text,
		"£190 a month on top of the plan's transfers",
	);
	assert.match(
		summary ?? "",
		/First level: [^.]*; needs £190 a month on top of the plan's transfers\./,
	);
	const tool = toolsOf(createFakeService()).find((t) => t.name === "get_goals");
	assert.match(tool?.description ?? "", /never compare it to actual_per_month/);
	await c.close();
});

test("get_goals: a date from the plan says so; a purchase due soon needs one amount by its day", async () => {
	const c = await on(at("2026-11-20"));
	const [summary, json] = (await c.call("get_goals")).out;
	assert.match(summary ?? "", /First level: .+, reached in .+ on the plan/);
	assert.doesNotMatch(summary ?? "", /First level[^.;]*at this pace/);
	assert.match(summary ?? "", /Winter coat: .+; needs £87 by Sat 5 Dec\./);
	const goals = JSON.parse(json ?? "{}").goals as {
		name: string;
		projected_basis: string | null;
	}[];
	assert.equal(
		goals.find((g) => g.name === "First level")?.projected_basis,
		"plan",
	);
	await c.close();
});

test("the loan's payoff date from the plan is never 'at this pace'", async () => {
	const plan = await onTexts(at("2026-11-20"));
	const [summary, json] = await plan.call("get_goals");
	assert.match(
		summary ?? "",
		/Loan \(Sam\): .+, paid off in September 2027 on the plan\./,
	);
	assert.doesNotMatch(summary ?? "", /Loan[^.]*at this pace/);
	const b = JSON.parse(json ?? "{}").loan;
	assert.equal(b.payoff_basis, "plan");
	assert.equal(b.months_left_at_pace, null);
	assert.equal(b.months_left_on_plan, 10);
	const [rules] = await plan.call("get_plan_and_rules");
	assert.doesNotMatch(rules ?? "", /loan[^"]*at this pace/i);
	await plan.close();
	// from the pace: said so, with the months at that pace
	const pace = await onTexts(behind("2027-06-10"));
	const [later, laterJson] = await pace.call("get_goals");
	assert.match(
		later ?? "",
		/paid off around August 2027 at this pace \(estimate\)/,
	);
	const lb = JSON.parse(laterJson ?? "{}").loan;
	assert.equal(lb.months_left_at_pace, 2);
	assert.equal(lb.months_left_on_plan, null);
	await pace.close();
});
