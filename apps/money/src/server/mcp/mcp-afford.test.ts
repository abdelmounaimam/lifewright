// can_i_afford through MCP: the summary from the fields, the shortfall first, the hours once, the takes,
// dated yeses and savings cuts; on the real engine and the mock snapshot through the fake service.

import assert from "node:assert/strict";
import { test } from "node:test";

import { at, on, onTexts } from "./test-kit";

test("can_i_afford: the summary comes from the fields, the shortfall first, the hours once", async () => {
	const c = await onTexts(at("2026-11-17"));
	const [summary, json] = await c.call("can_i_afford", {
		amount: 90,
		envelope: "going_out",
	});
	const a = JSON.parse(json ?? "{}");
	assert.match(summary ?? "", /^You are still £194 short this month\. /);
	assert.equal((summary ?? "").match(/short this month/g)?.length, 1, summary);
	assert.equal((summary ?? "").match(/hours of work/g)?.length, 1, summary);
	assert.match(summary ?? "", /Safe to spend if paid today: /);
	assert.equal(a.short_this_month, 194.26);
	assert.match(a.shortfall.lead, /^You are still £194 short this month\.$/);
	assert.match(
		a.shortfall.option,
		/^What closes it: take £194 from the Family, travel & gifts envelope/,
	);
	for (const r of a.reasons as string[])
		assert.ok(!/hours|short this month/.test(r), r);
	assert.deepEqual(
		a.effects.map((e: { kind: string }) => e.kind),
		["safe_to_spend", "envelope", "emergency"],
	);
	await c.close();
});

test("can_i_afford names every envelope it takes from, with the takes in the JSON", async () => {
	const c = await onTexts(at("2027-01-05"));
	const [summary, json] = await c.call("can_i_afford", {
		amount: 120,
		envelope: "giving",
	});
	assert.match(
		summary ?? "",
		/^Yes, if the £120 comes out of Unexpected & health £48\.60 and Personal & shopping £51\.40, plus the £20 left in Giving\./,
	);
	assert.deepEqual(JSON.parse(json ?? "{}").takes, [
		{ envelope: "unexpected", amount: 48.6, month: "2027-01" },
		{ envelope: "personal", amount: 51.4, month: "2027-01" },
	]);
	await c.close();
});

test("short this month: the summary leads with the shortfall", async () => {
	const c = await onTexts(at("2026-11-17"));
	for (const [amount, envelope] of [
		[4, "groceries"],
		[30, "family_travel"],
	] as const) {
		const [summary] = await c.call("can_i_afford", { amount, envelope });
		assert.match(
			summary ?? "",
			/^You are still £194 short this month\. /,
			summary,
		);
	}
	await c.close();
});

test("can_i_afford on a date before payday while short: the summary still leads with the shortfall", async () => {
	const c = await onTexts(at("2026-11-17"));
	const [inMonth] = await c.call("can_i_afford", {
		amount: 4,
		envelope: "groceries",
		date: "2026-11-25",
	});
	assert.match(
		inMonth ?? "",
		/^You are still £194 short this month\. /,
		inMonth,
	);
	const [april] = await c.call("can_i_afford", {
		amount: 30,
		envelope: "personal",
		date: "2027-04-10",
	});
	assert.doesNotMatch(april ?? "", /short this month/, april);
	await c.close();
});

test("can_i_afford: no envelope named, the row says it was a default", async () => {
	const c = await onTexts(at("2026-12-02"));
	const [, json] = await c.call("can_i_afford", { amount: 20 });
	const row = JSON.parse(json ?? "{}").effects.find(
		(e: { kind: string }) => e.kind === "envelope",
	);
	assert.equal(row.defaulted, true);
	await c.close();
});

test("a wait that delays nothing never says 'does not fit before then'", async () => {
	const c = await onTexts(at("2026-11-20"));
	const [summary] = await c.call("can_i_afford", {
		amount: 300,
		envelope: "personal",
	});
	assert.doesNotMatch(summary ?? "", /does not fit before then/);
	// months of setting aside: no day can be promised, so none is said
	assert.match(
		summary ?? "",
		/Better to wait: about a month of setting £485 aside \(estimate\)\./,
	);
	assert.doesNotMatch(summary ?? "", /wait until/);
	// a wait that counts on a smaller savings transfer says so instead
	const [pot] = await c.call("can_i_afford", {
		amount: 400,
		envelope: "family_travel",
	});
	assert.match(
		pot ?? "",
		/Better to wait until Mon 30 Nov: from then £400 fits, with £20 less to savings this month, which delays the emergency fund\./,
	);
	await c.close();
});

test("can_i_afford: a dated yes says what it leans on, never that it fits in a pot that holds less", async () => {
	const c = await onTexts(at("2026-11-20"));
	const [summary, json] = await c.call("can_i_afford", {
		amount: 400,
		envelope: "family_travel",
		date: "2026-12-05",
	});
	assert.match(
		summary ?? "",
		/^Yes by Sat 5 Dec, with £126\.16 from the December 2026 envelopes \(Personal & shopping £85 and Unexpected & health £41\.16\) and £20 less to savings in November 2026, which delays the emergency fund\./,
		summary,
	);
	assert.doesNotMatch(summary ?? "", /fits in Family/);
	assert.deepEqual(JSON.parse(json ?? "{}").takes, [
		{ envelope: "personal", amount: 85, month: "2026-12" },
		{ envelope: "unexpected", amount: 41.16, month: "2026-12" },
		{ envelope: "savings", amount: 20, month: "2026-11" },
	]);
	await c.close();
});

test("can_i_afford: a yes from a pot that shrinks the savings transfer says what it costs", async () => {
	const c = await on(at("2026-11-17"));
	const r = await c.call("can_i_afford", {
		amount: 220,
		envelope: "family_travel",
	});
	const [summary, json] = r.out;
	assert.match(
		summary ?? "",
		/Yes, £220 fits in Family, travel & gifts, and £9\.93 less to savings this month, which delays the emergency fund\./,
	);
	const a = JSON.parse(json ?? "{}");
	assert.equal(a.verdict, "yes");
	assert.equal(a.less_to_savings_this_month, 9.93);
	assert.equal(a.less_to_savings_delays, "the emergency fund");
	assert.equal(a.for_now, true);
	assert.deepEqual(a.takes, [
		{ envelope: "savings", amount: 9.93, month: "2026-11" },
	]);
	const fund = a.effects.find((e: { kind: string }) => e.kind === "emergency");
	assert.equal(fund.label, "Emergency fund after this month's transfer");
	assert.equal(Math.round((fund.before - fund.after) * 100), 993);
	// a small one leaves the pot's share of the gap whole: nothing less to savings, nothing said
	const small = await c.call("can_i_afford", {
		amount: 50,
		envelope: "family_travel",
	});
	assert.doesNotMatch(small.out[0] ?? "", /less to savings/);
	assert.equal(JSON.parse(small.out[1] ?? "{}").less_to_savings_this_month, 0);
	// a later date: forNow is false, and the summary does not open on paying today
	const later = await c.call("can_i_afford", {
		amount: 50,
		envelope: "personal",
		date: "2026-12-10",
	});
	assert.equal(JSON.parse(later.out[1] ?? "{}").for_now, false);
	assert.doesNotMatch(later.out[0] ?? "", /Safe to spend/);
	// the last day of the month is still for now
	const lastDay = await c.call("can_i_afford", {
		amount: 5,
		envelope: "personal",
		date: "2026-11-29",
	});
	assert.equal(JSON.parse(lastDay.out[1] ?? "{}").for_now, true);
	await c.close();
});

test("groceries while short, hours said once, one day count in get_month", async () => {
	const c = await onTexts(at("2026-11-20"));
	const [groceries] = await c.call("can_i_afford", {
		amount: 60,
		envelope: "groceries",
	});
	assert.match(groceries ?? "", /Buy only what the days until Mon 30 Nov need/);
	assert.doesNotMatch(groceries ?? "", /Better to wait/);
	const [big, bigJson] = await c.call("can_i_afford", {
		amount: 400,
		envelope: "family_travel",
	});
	const answer = JSON.parse(bigJson ?? "{}");
	const reasons: string[] = answer.reasons;
	const said = /That is (\S+) hours of work/.exec(big ?? "")?.[1];
	assert.ok(said, big);
	// the hours come from hours_of_work, said once in the summary, never as a reason
	assert.equal((big ?? "").match(/hours of work/g)?.length, 1, big);
	assert.ok(
		Math.abs(Number(said) - answer.hours_of_work) <= 0.5,
		`${said} vs ${answer.hours_of_work}`,
	);
	assert.ok(
		!reasons.some((r) => /hours/.test(r)),
		`${said} vs ${reasons.join(" | ")}`,
	);
	const [month, monthJson] = await c.call("get_month");
	const left = JSON.parse(monthJson ?? "{}").days_left;
	assert.match(month ?? "", new RegExp(`${left} days left until payday`));
	await c.close();
});
