// get_month, get_recurring and get_trends through MCP: days, cover advice, groceries, later months,
// replaced charges and net worth against plan.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { EnvelopeId } from "#/finance/contract";
import { ctxOf } from "#/finance/engine/context";
import { engine, moveRefusal } from "#/finance/engine/index";

import { at, moved, on, onTexts, toolsOf } from "./test-kit";
import { createFakeService } from "./tools/fake-service";

test("get_month: day N of T and the days after it add up; a moved provision shows its plan, never a negative share", async () => {
	const base = at("2026-11-17");
	const month = engine.monthOf(base, base.today).month;
	const inForce = ctxOf(base).plan(month);
	const line = (id: EnvelopeId) =>
		inForce.lines.find((l) => l.envelope === id)?.amountCents ?? 0;
	const s = at("2026-11-17", {
		plans: [
			...base.plans,
			{
				...inForce,
				id: "plan-move",
				effectiveMonth: month,
				lines: inForce.lines.map((l) =>
					l.envelope === "family_travel"
						? { ...l, amountCents: l.amountCents - 15_000 }
						: l.envelope === "personal"
							? { ...l, amountCents: l.amountCents + 15_000 }
							: l,
				),
				reason: `Moved £150 from Family, travel & gifts to Personal & shopping for ${month}`,
				kind: "move" as const,
				createdAt: "2026-11-17T09:00:00.000Z",
			},
		],
	});
	const c = await onTexts(s);
	const [summary, json] = await c.call("get_month");
	const m = JSON.parse(json ?? "{}");
	// one day count: days left include today, as days_left and the nudges say
	const days =
		/day (\d+) of (\d+), (\d+) days left until payday, today included/.exec(
			summary ?? "",
		);
	assert.ok(days, summary);
	assert.equal(Number(days[1]) + Number(days[3]), Number(days[2]) + 1, summary);
	assert.equal(m.days_left, Number(days[3]), summary);
	const family = m.envelopes.find(
		(e: { envelope: string }) => e.envelope === "family_travel",
	);
	assert.equal(family.plan, line("family_travel") / 100);
	assert.equal(family.moved_this_month, -150);
	assert.ok(family.plan_after_moves < 0);
	assert.match(family.note, /^Moved out £150 this month/);
	for (const e of m.envelopes)
		assert.ok(
			e.spent_share === null || (e.spent_share >= 0 && e.spent_share < 20),
			`${e.envelope}: ${e.spent_share}`,
		);
	assert.ok(family.spent_share > 0 && family.spent_share < 1);
	await c.close();
});

test("a short month: get_month.cover_from is never one the move rule refuses", async () => {
	for (const d of ["2026-11-20", "2026-08-08", "2026-12-15", "2027-03-28"]) {
		const c = await on(at(d));
		const r = await c.call("get_month");
		assert.equal(r.error, false);
		const json = JSON.parse(r.out[1] ?? "{}") as {
			short?: boolean;
			envelopes: { envelope: EnvelopeId; cover_from?: EnvelopeId }[];
		};
		assert.equal(typeof json.short, "boolean", d);
		for (const e of json.envelopes)
			if (e.cover_from)
				assert.equal(
					moveRefusal(e.cover_from, e.envelope, { short: json.short }),
					null,
					`${d} ${e.envelope} <- ${e.cover_from}`,
				);
		await c.close();
	}
	// 20 Nov 2026 is short: Personal is over and nothing may cover it, so no cover_from, and its note says why
	const c = await on(at("2026-11-20"));
	const json = JSON.parse((await c.call("get_month")).out[1] ?? "{}") as {
		short: boolean;
		envelopes: { envelope: string; cover_from?: string; note?: string }[];
	};
	assert.equal(json.short, true);
	const personal = json.envelopes.find((e) => e.envelope === "personal");
	assert.equal(personal?.cover_from, undefined);
	assert.match(personal?.note ?? "", /after payday/i);
	await c.close();
});

test("get_month for a later month says it has not started, no savings rate", async () => {
	const c = await on(at("2026-11-20"));
	const r = await c.call("get_month", { month: "2026-12" });
	assert.equal(r.error, false);
	assert.match(r.out[0] ?? "", /^December 2026 has not started yet: it starts/);
	assert.doesNotMatch(r.out[0] ?? "", /Savings rate/);
	await c.close();
});

test("groceries: get_month shows the meal vouchers inside, the plan tools the line alone", async () => {
	const c = await on(at("2026-12-05"));
	const month = JSON.parse((await c.call("get_month")).out[1] ?? "{}");
	const g = month.envelopes.find(
		(e: { envelope: string }) => e.envelope === "groceries",
	);
	assert.equal(g.plan, 380);
	assert.equal(g.meal_vouchers.plan, 120);
	assert.equal(g.meal_vouchers.line_on_main_account, 260);
	assert.ok(g.meal_vouchers.estimated_spent > 0);
	assert.match(g.meal_vouchers.note, /included in plan and spent/);
	const plan = JSON.parse((await c.call("get_plan_and_rules")).out[1] ?? "{}");
	const line = plan.plan_in_force.envelopes.find(
		(e: { envelope: string }) => e.envelope === "groceries",
	);
	assert.equal(line.amount, 260);
	assert.equal(line.meal_vouchers, 120);
	assert.equal(line.with_meal_vouchers, 380);
	// "groceries at £350": the line goes to £350, the answer says £470 in all and asks
	const lower = await c.call("update_plan", {
		envelopes: [{ envelope: "groceries", amount: 350 }],
		reason: "less groceries",
	});
	assert.equal(lower.error, false, lower.out[0]);
	assert.match(
		lower.out[0] ?? "",
		/Groceries on the main account £260 → £350 \(£470 with the £120 meal vouchers\)/,
	);
	assert.match(
		lower.out[0] ?? "",
		/If they meant £350 in all, the line should be £230/,
	);
	assert.equal(
		JSON.parse(lower.out[1] ?? "{}").groceries_check.line_if_total_meant,
		230,
	);
	// an amount well under the plan with the vouchers is taken as the line, no question
	const plain = await c.call("update_plan", {
		envelopes: [{ envelope: "groceries", amount: 275 }],
		reason: "a bit more",
	});
	assert.doesNotMatch(plain.out[0] ?? "", /in all/);
	assert.equal(JSON.parse(plain.out[1] ?? "{}").groceries_check, undefined);
	const desc = toolsOf(createFakeService()).find(
		(t) => t.name === "update_plan",
	);
	assert.match(
		JSON.stringify(desc),
		/groceries amount is the main account's line, without the meal vouchers/,
	);
	await c.close();
});

test("get_recurring says what replaced a stopped charge, as bank text, and frees nothing", async () => {
	const c = await on(moved("2026-11-20"));
	const r = await c.call("get_recurring");
	const v = JSON.parse(r.out[1] ?? "{}");
	const rent = v.items.find(
		(i: { bank_text: { merchant?: string } }) =>
			i.bank_text.merchant === "Old Mill Lettings",
	);
	assert.ok(rent);
	assert.equal(rent.stopped, true);
	assert.equal(rent.replaced, true);
	assert.equal(rent.bank_text.replaced_by, "Northside Lettings");
	assert.match(r.out[0] ?? "", /replaced by another charge/);
	await c.close();
});

test("get_trends: net worth against plan reads ahead in November (the bonus of the closing payday)", async () => {
	const c = await on(at("2026-12-05"));
	const [summary, json] = (await c.call("get_trends")).out;
	assert.match(
		summary ?? "",
		/Net worth £228\.32 in November 2026, against £120 planned \(£108\.32 ahead;/,
	);
	const nov = JSON.parse(json ?? "{}").months.find(
		(x: { month: string }) => x.month === "2026-11",
	);
	assert.ok(nov.net_worth > nov.planned_net_worth);
	await c.close();
});
