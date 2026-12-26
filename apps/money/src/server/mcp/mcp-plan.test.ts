// update_plan and get_plan_and_rules through MCP: moves and the move rule, plan changes after a one-off
// move, never a negative line, the over-budget warning; on the fake service.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { PlanVersion } from "#/finance/contract";
import { donorLeft } from "#/finance/engine";
import { engine } from "#/finance/engine/index";
import { monthMovesRefusal, potsOf } from "#/server/finance/plans";

import { at, connect, connectTexts, kitFor, on, sp, toolsOf } from "./test-kit";
import { createFakeService } from "./tools/fake-service";

const gbp = (cents: number) => sp(kitFor(createFakeService()).money(cents));
/** Every number under a key naming an amount, anywhere in a JSON value. */
function amounts(v: unknown, path = ""): { path: string; value: number }[] {
	if (Array.isArray(v)) return v.flatMap((x, i) => amounts(x, `${path}[${i}]`));
	if (v && typeof v === "object")
		return Object.entries(v).flatMap(([k, x]) =>
			typeof x === "number" && /amount/.test(k)
				? [{ path: `${path}.${k}`, value: x }]
				: amounts(x, `${path}.${k}`),
		);
	return [];
}

test("update_plan move: the donor rule is enforced, with a reason in words", async () => {
	// 2 Dec: safe to spend above zero; 17 Nov: the month is short
	const calm = await on(at("2026-12-02"));
	const move = (c: typeof calm, from: string, to: string, amount: number) =>
		c.call("update_plan", { move: { from, to, amount }, reason: "cover" });
	const refused = async (
		c: typeof calm,
		from: string,
		to: string,
		why: RegExp,
	) => {
		const r = await move(c, from, to, 10);
		assert.equal(r.error, true, `${from} → ${to} passed`);
		assert.match(r.out[0] ?? "", /^Could not change the plan: /);
		assert.match(r.out[0] ?? "", why);
		assert.match(r.out[0] ?? "", /Nothing was changed\.$/);
		assert.doesNotMatch(r.out[0] ?? "", /family_travel|going_out|_/);
	};
	await refused(
		calm,
		"family_travel",
		"personal",
		/The Family, travel & gifts pot never pays for Personal & shopping/,
	);
	await refused(
		calm,
		"going_out",
		"personal",
		/Eating out & fun never pays for another envelope/,
	);
	await refused(calm, "groceries", "personal", /Groceries never pays/);
	await refused(calm, "housing", "personal", /Housing is a fixed charge/);
	await refused(calm, "personal", "bills", /Bills & subscriptions is a fixed/);
	await refused(calm, "unexpected", "other", /Uncategorised has no budget/);
	// Unexpected may cover Personal, within what it has left (£60 on 2 Dec)
	const ok = await move(calm, "unexpected", "personal", 40);
	assert.equal(ok.error, false, ok.out[0]);
	assert.match(
		ok.out[0] ?? "",
		/£40 moved from Unexpected & health to Personal & shopping/,
	);
	await calm.close();

	const short = await on(at("2026-11-17"));
	assert.ok(
		engine.today(at("2026-11-17")).safeToSpend.periodCents < 0,
		"17 Nov is short",
	);
	await refused(
		short,
		"family_travel",
		"personal",
		/The Family, travel & gifts pot never pays for Personal & shopping/,
	);
	// short: no reserved pot pays for another envelope, even one it could cover otherwise
	await refused(
		short,
		"unexpected",
		"personal",
		/The month is short: until payday, Unexpected & health's money goes to closing the gap/,
	);
	await refused(short, "family_travel", "giving", /The month is short/);
	await short.close();

	// the rule is in the tool's description
	const desc =
		toolsOf(createFakeService()).find((t) => t.name === "update_plan")
			?.description ?? "";
	assert.match(desc, /never from Eating out & fun or Groceries/);
	assert.match(desc, /while the month is short/);
});

test("update_plan after a one-off move keeps the move; unallocated is checked on every version", async () => {
	const fake = createFakeService();
	const c = await connect(fake);
	// canned November: Personal £90, Unexpected £65; December is a planned version (Personal £90)
	const moved = await c.call("update_plan", {
		move: { from: "unexpected", to: "personal", amount: 47.2 },
		reason: "cover personal overspend",
	});
	assert.equal(moved.error, false, moved.out[0]);
	const r = await c.call("update_plan", {
		from_month: "2026-11",
		envelopes: [{ envelope: "personal", amount: 110 }],
		reason: "personal up",
	});
	const [summary, json] = r.out;
	// compared with the plan, not with the plan plus the move
	assert.match(summary ?? "", /Personal & shopping £90 → £110/);
	assert.match(
		summary ?? "",
		/The one-off moves of November 2026 stay on top of the new amounts that month: Personal & shopping holds £157\.20 in November 2026 with the £47\.20 moved in this month; from December 2026 the new amount alone\./,
	);
	const inForce = (month: string) =>
		fake.state.plans
			.filter((p) => p.effectiveMonth <= month)
			.sort(
				(a, b) =>
					a.effectiveMonth.localeCompare(b.effectiveMonth) ||
					a.createdAt.localeCompare(b.createdAt),
			)
			.at(-1);
	const line = (month: string, env: string) =>
		inForce(month)?.lines.find((l) => l.envelope === env)?.amountCents;
	assert.equal(line("2026-11", "personal"), 15_720);
	assert.equal(line("2026-11", "unexpected"), 6_500 - 4_720);
	assert.equal(line("2026-12", "personal"), 11_000);
	const v = JSON.parse(json ?? "{}");
	// the moves net to zero: November and December leave the same as before minus the £20 raise
	assert.equal(v.unallocated, 300);
	assert.deepEqual(
		v.unallocated_by_version.map(
			(x: { effective_from: string }) => x.effective_from,
		),
		["2026-11", "2026-12"],
	);
	assert.equal(v.over_promised, undefined);

	// a raise that fits November but not December (its own Eating out of £210): the worst month warns
	const over = await c.call("update_plan", {
		from_month: "2026-11",
		envelopes: [{ envelope: "personal", amount: 385 }],
		reason: "big month",
	});
	assert.match(
		over.out[0] ?? "",
		/Warning: from December 2026 the plan promises £5 more than the expected net pay of £2,300\./,
	);
	const o = JSON.parse(over.out[1] ?? "{}");
	assert.equal(o.over_promised, true);
	assert.equal(o.over_promised_from, "2026-12");
	assert.ok(o.unallocated >= 0, "November itself still fits");
	await c.close();
});

test("update_plan after a one-off move: the way back takes the new amount, and the answer says so", async () => {
	const fake = createFakeService();
	// no version starts in December: the move writes the way back
	const dec = fake.state.plans.findIndex((p) => p.effectiveMonth === "2026-12");
	fake.state.plans.splice(dec, 1);
	const c = await connectTexts(fake);
	await c.call("update_plan", {
		move: { from: "personal", to: "going_out", amount: 50 },
		reason: "Dinner with friends",
	});
	const back = fake.state.plans.find((p) => p.effectiveMonth === "2026-12");
	assert.equal(back?.kind, "move_revert");
	const [summary, json] = await c.call("update_plan", {
		from_month: "2026-11",
		envelopes: [{ envelope: "going_out", amount: 260 }],
		reason: "Eating out up from this month",
	});
	assert.match(
		summary ?? "",
		/The one-off move of November 2026 stays in that month only: from December 2026 the plan goes back to the new amounts, not the old ones\./,
	);
	const carried = JSON.parse(json ?? "{}").carried_into_later_versions;
	assert.deepEqual(carried, [
		{
			effective_from: "2026-12",
			changes: [{ what: "going_out", from: 180, to: 260 }],
			after_move: true,
		},
	]);
	await c.close();
});

test("a plan change never stores a negative line after the month's moves", async () => {
	const s = at("2026-12-02");
	const c = await on(s);
	const moved = await c.call("update_plan", {
		move: { from: "personal", to: "going_out", amount: 60 },
		reason: "cover",
	});
	assert.equal(moved.error, false, moved.out.join(" "));
	const r = await c.call("update_plan", {
		envelopes: [{ envelope: "personal", amount: 0 }],
		reason: "no more personal",
	});
	assert.equal(r.error, true);
	assert.match(
		r.out[0] ?? "",
		/Personal & shopping had £60 moved out this month: set it to at least £60\./,
	);
	const ok = await c.call("update_plan", {
		envelopes: [{ envelope: "personal", amount: 60 }],
		reason: "less personal",
	});
	assert.equal(ok.error, false, ok.out.join(" "));
	await c.close();
});

test("after a move out of a provision, raising it is never refused, lowering only when its pot would be overdrawn", async () => {
	const c = await on(at("2026-12-02"));
	const move = await c.call("update_plan", {
		move: { from: "family_travel", to: "unexpected", amount: 380 },
		reason: "car repair",
	});
	assert.equal(move.error, false, move.out[0]);
	// £380 moved out, then the line raised to £150: under what moved, and the pot still holds it
	const raise = await c.call("update_plan", {
		envelopes: [{ envelope: "family_travel", amount: 150 }],
		reason: "more for gifts",
	});
	assert.equal(raise.error, false, raise.out[0]);
	assert.match(raise.out[0] ?? "", /Family, travel & gifts £110 → £150/);
	// lowering it within what the pot holds is fine, to zero would overdraw it
	const lower = await c.call("update_plan", {
		envelopes: [{ envelope: "family_travel", amount: 0 }],
		reason: "less",
	});
	assert.equal(lower.error, true);
	assert.match(
		lower.out[0] ?? "",
		/Family, travel & gifts had £380 moved out this month and £93\.01 spent: set it to at least £68\.68 so its pot is not overdrawn/,
	);
	// a flexible envelope keeps its floor
	await c.call("update_plan", {
		move: { from: "personal", to: "going_out", amount: 60 },
		reason: "dinner",
	});
	const flex = await c.call("update_plan", {
		envelopes: [{ envelope: "personal", amount: 40 }],
		reason: "less shopping",
	});
	assert.equal(flex.error, true);
	assert.match(
		flex.out[0] ?? "",
		/Personal & shopping had £60 moved out this month: set it to at least £60/,
	);
	await c.close();
});

test("monthMovesRefusal on the plans: a provision's floor is its pot, not the moved amount", () => {
	const s = at("2026-12-02");
	const month = "2026-12";
	const base = s.plans.filter((p) => p.effectiveMonth <= month).at(-1);
	assert.ok(base);
	const moved: PlanVersion = {
		...base,
		id: "move-1",
		effectiveMonth: month,
		kind: "move",
		lines: base.lines.map((l) =>
			l.envelope === "family_travel"
				? { ...l, amountCents: l.amountCents - 38_000 }
				: l.envelope === "unexpected"
					? { ...l, amountCents: l.amountCents + 38_000 }
					: l,
		),
		createdAt: "2026-12-02T10:00:00.000Z",
	};
	const plans = [...s.plans, moved];
	const pots = potsOf(engine.month({ ...s, plans }, month));
	const pot = pots.family_travel;
	assert.ok(pot);
	const planned =
		base.lines.find((l) => l.envelope === "family_travel")?.amountCents ?? 0;
	const ask = (amountCents: number) =>
		monthMovesRefusal(
			kitFor(createFakeService()),
			plans,
			month,
			[{ envelope: "family_travel", amountCents }],
			pots,
		);
	assert.equal(ask(15_000), null);
	assert.equal(ask(planned), null);
	const least = pot.spentCents - pot.carryCents + 38_000;
	assert.equal(ask(Math.max(0, least)), null);
	// lowering below that point overdraws the pot
	assert.ok(least > 0 && least < planned);
	assert.match(ask(least - 1) ?? "", /overdrawn/);
});

test("update_plan after a move out of a provision says what its pot has left, never a negative amount", async () => {
	const c = await on(at("2026-12-02"));
	const move = await c.call("update_plan", {
		move: { from: "family_travel", to: "unexpected", amount: 380 },
		reason: "car repair",
	});
	assert.equal(move.error, false, move.out[0]);
	const raise = await c.call("update_plan", {
		envelopes: [{ envelope: "family_travel", amount: 150 }],
		reason: "more for gifts",
	});
	assert.equal(raise.error, false, raise.out[0]);
	const said = raise.out[0] ?? "";
	assert.doesNotMatch(said, /holds −/);
	// the figure is the pot after the write (leftCents, carry-over included), read back from the month
	const pot = (await c.fake.service.month("2026-12")).envelopes.find(
		(e) => e.envelope === "family_travel",
	);
	assert.ok(pot);
	const left = donorLeft(pot);
	assert.ok(left > 0);
	assert.ok(
		said.includes(
			`Family, travel & gifts: its pot has ${gbp(left)} left this month with the carry-over, after the £380 moved out`,
		),
		said,
	);
	// a flexible envelope keeps the plain wording
	await c.call("update_plan", {
		move: { from: "personal", to: "going_out", amount: 20 },
		reason: "dinner",
	});
	const flex = await c.call("update_plan", {
		envelopes: [{ envelope: "personal", amount: 70 }],
		reason: "less shopping",
	});
	assert.equal(flex.error, false, flex.out[0]);
	assert.match(
		flex.out[0] ?? "",
		/Personal & shopping holds £50 in .+ with the £20 moved out this month/,
	);
	await c.close();
});

test("get_plan_and_rules: a one-off move is not the plan in force, and the way back is not a later plan", async () => {
	const c = await on(at("2027-03-05"));
	const move = await c.call("update_plan", {
		move: { from: "personal", to: "going_out", amount: 10 },
		reason: "birthday dinner",
	});
	assert.equal(move.error, false, move.out[0]);
	const r = await c.call("get_plan_and_rules");
	const [summary, json] = r.out;
	const v = JSON.parse(json ?? "{}");
	// the plan as planned, dated and told by the last plan change (February), the move beside it
	assert.equal(v.plan_in_force.kind, "plan");
	assert.equal(v.plan_in_force.effective_from, "2027-02");
	assert.match(v.plan_in_force.reason, /^£2,480 a month/);
	const line = (env: string) =>
		v.plan_in_force.envelopes.find(
			(e: { envelope: string }) => e.envelope === env,
		);
	const planned = engine
		.planFor(at("2027-03-05"), "2027-03")
		.lines.find((l) => l.envelope === "personal")?.amountCents;
	assert.equal(line("personal").amount * 100, planned);
	assert.equal(line("personal").moved_this_month, -10);
	assert.equal(line("going_out").moved_this_month, 10);
	assert.equal(line("housing").moved_this_month, 0);
	assert.match(summary ?? "", /Plan in force since February 2027/);
	assert.match(summary ?? "", /One-off moves this month only/);
	// the way back after the move (April) is listed with its kind, never counted as a later plan
	const kinds = v.planned_versions.map(
		(p: { effective_from: string; kind: string }) =>
			`${p.effective_from}:${p.kind}`,
	);
	assert.ok(kinds.includes("2027-04:move_revert"), kinds.join(","));
	assert.match(
		summary ?? "",
		/1 later version planned, the next from October 2027/,
	);
	assert.ok(
		v.history.some((h: { kind: string }) => h.kind === "move"),
		"history carries the kind",
	);
	await c.close();
});

test("update_plan never shows a negative envelope amount (2 Dec: move £380 out of the family pot, then set it to £150)", async () => {
	const c = await on(at("2026-12-02"));
	const move = await c.call("update_plan", {
		move: { from: "family_travel", to: "unexpected", amount: 380 },
		reason: "car repair",
	});
	assert.equal(move.error, false, move.out[0]);
	const m = JSON.parse(move.out[1] ?? "{}");
	assert.equal(m.moved_this_month.envelopes_after, undefined);
	const fam = m.moved_this_month.month_amounts.find(
		(x: { envelope: string }) => x.envelope === "family_travel",
	);
	assert.equal(fam.amount, 110);
	assert.equal(fam.moved_this_month, -380);
	const pot = (await c.fake.service.month("2026-12")).envelopes.find(
		(e) => e.envelope === "family_travel",
	);
	assert.ok(pot);
	assert.equal(fam.pot_left_this_month, donorLeft(pot) / 100);
	const raise = await c.call("update_plan", {
		envelopes: [{ envelope: "family_travel", amount: 150 }],
		reason: "more for gifts",
	});
	assert.equal(raise.error, false, raise.out[0]);
	const r = JSON.parse(raise.out[1] ?? "{}");
	for (const json of [m, r])
		assert.deepEqual(
			amounts(json).filter((x) => x.value < 0),
			[],
			JSON.stringify(json),
		);
	const fam2 = r.new_version.envelopes.find(
		(x: { envelope: string }) => x.envelope === "family_travel",
	);
	const pot2 = (await c.fake.service.month("2026-12")).envelopes.find(
		(e) => e.envelope === "family_travel",
	);
	assert.ok(pot2);
	assert.deepEqual(fam2, {
		envelope: "family_travel",
		amount: 150,
		moved_this_month: -380,
		pot_left_this_month: donorLeft(pot2) / 100,
	});
	await c.close();
});

test("the over-budget warning starts at the first month over the pay, the worst beside it", async () => {
	// February promises £10 more than its pay already
	const plans = at("2026-12-02").plans.map((p) =>
		p.id === "plan-raise"
			? { ...p, savingsTargetCents: p.savingsTargetCents + 1_000 }
			: p,
	);
	const c = await on(at("2026-12-02", { plans }));
	await c.call("update_plan", {
		move: { from: "family_travel", to: "unexpected", amount: 380 },
		reason: "car repair",
	});
	const raise = await c.call("update_plan", {
		envelopes: [{ envelope: "family_travel", amount: 150 }],
		reason: "more for gifts",
	});
	const r = JSON.parse(raise.out[1] ?? "{}");
	// December is the first month over (£40), February the worst (£50)
	assert.equal(r.over_promised_from, "2026-12");
	assert.equal(r.over_promised_most_from, "2027-02");
	assert.match(
		raise.out[0] ?? "",
		/Warning: the plan now promises £40 more than the expected net pay of £2,150 \(up to £50 from February 2027\)\./,
	);
	await c.close();
});

test("one name for the debt, the way back after a move marked, the fake caps a move", async () => {
	const c = await on(at("2026-11-20"));
	const goals = (await c.call("get_goals")).out[0] ?? "";
	assert.match(goals, /Loan \(Sam\): /);
	const goalsJson = JSON.parse((await c.call("get_goals")).out[1] ?? "{}");
	const loan = goalsJson.goals.find((g: { kind: string }) => g.kind === "debt");
	assert.equal(loan.needed_per_month, null);
	await c.close();

	const d = await on(at("2026-12-02"));
	// more than the family pot has left: refused as the real service refuses it
	const tooMuch = await d.call("update_plan", {
		move: { from: "family_travel", to: "unexpected", amount: 500 },
		reason: "too much",
	});
	assert.equal(tooMuch.error, true);
	assert.match(
		tooMuch.out[0] ?? "",
		/has £421 left this month: move £421 at most/,
	);
	await d.close();

	// a move in February (no version starts in March): the way back is marked in planned_versions
	const f = await on(at("2027-02-10"));
	const moved = await f.call("update_plan", {
		move: { from: "personal", to: "going_out", amount: 10 },
		reason: "dinner",
	});
	assert.equal(moved.error, false, moved.out[0]);
	const plan = JSON.parse((await f.call("get_plan_and_rules")).out[1] ?? "{}");
	const back = plan.planned_versions.find(
		(p: { kind: string }) => p.kind === "move_revert",
	);
	assert.equal(back?.effective_from, "2027-03");
	assert.equal(back?.after_move, true);
	assert.ok(
		plan.planned_versions
			.filter((p: { kind: string }) => p.kind !== "move_revert")
			.every((p: { after_move?: boolean }) => p.after_move === undefined),
	);
	await f.close();
});

test("a move with a later from_month is refused, never applied to the current month", async () => {
	const c = await on(at("2026-11-20"));
	const before = c.fake.state.plans.length;
	const r = await c.call("update_plan", {
		from_month: "2026-12",
		move: { from: "personal", to: "going_out", amount: 50 },
		reason: "December dinner",
	});
	assert.equal(r.error, true);
	assert.match(
		r.out[0] ?? "",
		/a move applies to the current budget month only \(November 2026\): send the change for December 2026 without move, or the move alone for November 2026/i,
	);
	assert.equal(c.fake.state.plans.length, before, "nothing written");
	// the service itself refuses a later month (the real one and the fake share moveMonthRefusal)
	await assert.rejects(
		c.fake.service.moveBudget({
			month: "2026-12",
			from: "personal",
			to: "going_out",
			amountCents: 5_000,
		}),
		/current budget month only \(November 2026\)/,
	);
	// and a past month for a plan change, as the real service
	await assert.rejects(
		c.fake.service.updatePlan({
			fromMonth: "2026-10",
			lines: [{ envelope: "personal", amountCents: 9_000 }],
			reason: "too late",
		}),
		/2026-10 is past/,
	);
	await c.close();
});

test("the fake's move adds a missing line for the receiving envelope, as fullLines", async () => {
	const s = at("2026-12-02");
	const plans = s.plans.map((p) => ({
		...p,
		lines: p.lines.filter((l) => l.envelope !== "giving"),
	}));
	const c = await on(at("2026-12-02", { plans }));
	const r = await c.call("update_plan", {
		move: { from: "personal", to: "giving", amount: 10 },
		reason: "odd one",
	});
	assert.equal(r.error, false, r.out[0]);
	const v = c.fake.state.plans.find((p) => p.kind === "move");
	assert.equal(
		v?.lines.find((l) => l.envelope === "giving")?.amountCents,
		1_000,
	);
	await c.close();
});

test("record_manual says which bank line an expected item matched, and only a real match", async () => {
	const c = await on(at("2026-11-20"));
	// £33 of trainers on 13 Nov: the Parade Shoes line of £32.50
	const shoes = await c.call("record_manual", {
		kind: "expected_expense",
		amount: 33,
		date: "2026-11-13",
		label: "Trainers",
	});
	assert.equal(shoes.error, false, shoes.out[0]);
	assert.match(
		shoes.out[0] ?? "",
		/Already in the bank: matched to the line of £32\.50/,
	);
	const v = JSON.parse(shoes.out[1] ?? "{}");
	assert.equal(v.matched_transaction.date, "2026-11-13");
	assert.equal(v.matched_transaction.amount, -32.5);
	assert.equal(v.matched_transaction.bank_text.merchant, "Parade Shoes");
	assert.ok(v.note, "the bank text note");
	// £45 on 27 Nov, recorded on 20 Nov: never a line of the days before
	const later = await c.call("record_manual", {
		kind: "expected_expense",
		amount: 45,
		date: "2026-11-27",
		label: "Gift",
	});
	assert.equal(later.error, false);
	assert.doesNotMatch(later.out[0] ?? "", /Already in the bank/);
	assert.equal(JSON.parse(later.out[1] ?? "{}").matched_transaction, undefined);
	// the subscription's own day and price: never its line (a subscription is not a one-off)
	const sub = await c.call("record_manual", {
		kind: "expected_expense",
		amount: 11.99,
		date: "2026-11-12",
		label: "Music",
	});
	assert.notEqual(
		JSON.parse(sub.out[1] ?? "{}").matched_transaction?.bank_text.merchant,
		"Spotify",
	);
	await c.close();
});

// only an exceptional expected item takes its part of a matched line out of spending
const personalSpent = async (c: Awaited<ReturnType<typeof on>>) => {
	const r = await c.call("get_month", {});
	const v = JSON.parse(r.out[1] ?? "{}");
	return v.envelopes.find(
		(e: { envelope: string }) => e.envelope === "personal",
	).spent as number;
};

test("an expected expense recorded as not exceptional leaves its matched line in spending", async () => {
	const c = await on(at("2026-11-20"));
	const before = await personalSpent(c);
	// £16 at the barber on 14 Nov
	const r = await c.call("record_manual", {
		kind: "expected_expense",
		amount: 16,
		date: "2026-11-14",
		label: "Haircut",
		exceptional: false,
	});
	assert.equal(r.error, false, r.out[0]);
	assert.equal(
		JSON.parse(r.out[1] ?? "{}").matched_transaction?.bank_text.merchant,
		"Barber Shop",
	);
	assert.equal(await personalSpent(c), before);
	await c.close();
});

test("categorize exceptional false on a matched line brings it back into spending", async () => {
	const s0 = at("2026-11-20");
	const line = s0.transactions.find(
		(t) => t.bookingDate === "2026-11-13" && t.merchant === "Parade Shoes",
	);
	assert.ok(line);
	// what the sync leaves: an exceptional item matched to the whole line, the line marked exceptional
	const s = at("2026-11-20", {
		expected: [
			...s0.expected,
			{
				id: "exp-trainers",
				direction: "out",
				day: line.bookingDate,
				amountCents: -line.amountCents,
				label: "Trainers",
				exceptional: true,
				matchedTxId: line.id,
			},
		],
		transactions: s0.transactions.map((t) =>
			t.id === line.id ? { ...t, exceptional: true } : t,
		),
	});
	const c = await on(s);
	const before = await personalSpent(c);
	const r = await c.call("categorize", {
		transaction_id: line.id,
		exceptional: false,
	});
	assert.equal(r.error, false, r.out[0]);
	assert.equal(
		Math.round((await personalSpent(c)) * 100),
		Math.round(before * 100) - line.amountCents,
	);
	await c.close();
});

test("update_plan meal_vouchers: one month's meal vouchers, read back by get_plan_and_rules", async () => {
	const fake = createFakeService();
	const c = await connect(fake);
	const set = await c.call("update_plan", {
		meal_vouchers: { month: "2026-12", amount: 90 },
	});
	assert.equal(set.error, false, set.out[0]);
	assert.match(
		set.out[0],
		/Meal vouchers in December 2026: £90, instead of the usual £120/,
	);
	assert.doesNotMatch(set.out[0], /Reason kept/);
	const json = JSON.parse(set.out[1]);
	assert.deepEqual(json.meal_vouchers, {
		month: "2026-12",
		meal_vouchers: 90,
		before: 120,
		usual_per_month: 120,
		set_for_this_month: true,
	});
	assert.deepEqual(fake.state.settings.mealVouchersByMonth, {
		"2026-12": 9_000,
	});
	const rules = JSON.parse((await c.call("get_plan_and_rules")).out[1]);
	assert.deepEqual(rules.settings.meal_vouchers_by_month, [
		{ month: "2026-12", amount: 90 },
	]);
	assert.equal(rules.settings.meal_vouchers_per_month, 120);
	// null: back to the usual amount
	const back = await c.call("update_plan", {
		meal_vouchers: { month: "2026-12", amount: null },
	});
	assert.match(
		back.out[0],
		/December 2026 is back to the usual meal vouchers: £120 \(was £90\)/,
	);
	assert.equal(fake.state.settings.mealVouchersByMonth?.["2026-12"], undefined);
	// a plan change still needs its reason
	const noReason = await c.call("update_plan", {
		envelopes: [{ envelope: "personal", amount: 50 }],
	});
	assert.equal(noReason.error, true);
	await c.close();
});
