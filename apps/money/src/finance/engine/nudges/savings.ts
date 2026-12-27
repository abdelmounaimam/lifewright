// Savings: E1 to E7 (the savings transfer, exceptional income, a raise, the 10 % floor, an ended charge),
// and W8 (an ended bill, as a win).

import { addDays, daysBetween } from "@lifewright/app/dates";

import type { Nudge } from "../../contract";
import { ENVELOPE_BY_ID } from "../../envelopes";
import { envelopeStatuses, hasMealVouchers, mealVouchersFor } from "../budget";
import type { Ctx } from "../context";
import { monthNumbers } from "../month-view";
import { replacementOf } from "../recurring";
import {
	firstLevelTarget,
	safeToSpend,
	exceptionalSplit,
	unallocatedExceptional,
} from "../safe-to-spend";
import { emergencyName } from "../shortfall";
import { listOf, round10 } from "../text";
import { n } from "./make";

export function savingsRules(c: Ctx): Nudge[] {
	return [
		...paydayRules(c),
		...exceptionalIncomeRules(c),
		...raiseRule(c),
		...floorRule(c),
		...endedChargeRules(c),
	];
}

/** E1 to E3, after payday: the savings transfer not made, paid yourself first, a pay above the plan. */
function paydayRules(c: Ctx): Nudge[] {
	const m = c.current;
	const out: Nudge[] = [];
	const plan = c.plan(m.key);
	const t = c.ledger.month(m);
	const today = c.s.today;
	if (m.payday) {
		const p = m.payday;
		if (
			p.cents !== null &&
			plan.savingsTargetCents > 0 &&
			t.saved <= 0 &&
			today >= addDays(p.day, 1) &&
			today <= addDays(p.day, 7)
		)
			out.push(
				n(
					"E1",
					`E1:${m.key}`,
					"alert",
					"Savings transfer not made",
					`The ${c.say.money(p.cents)} pay has arrived. The ${c.say.money(plan.savingsTargetCents)} transfer to ${emergencyName(c)} has not left yet: it is the one move that matters this month. Do it today.`,
					[{ label: "Open goals", href: "/goals#goals" }],
				),
			);
		if (
			plan.savingsTargetCents > 0 &&
			t.saved >= plan.savingsTargetCents &&
			today <= addDays(m.start, 7)
		)
			out.push(
				n(
					"E2",
					`E2:${m.key}`,
					"good",
					"Paid yourself first",
					`${c.say.money(t.saved)} to savings right after ${c.byPay ? "payday" : "the month began"}. The month is already won on what matters.`,
					[],
					true,
				),
			);
		const expected = plan.expectedNetCents;
		// the pay itself is larger: a second one, or money that came beside it, is no missed tax
		const pay = c.byPay ? Math.min(t.salary, p.cents ?? 0) : 0;
		if (expected > 0 && pay > expected + 15_000 * c.scale) {
			const diff = pay - expected;
			out.push(
				n(
					"E3",
					`E3:${m.key}`,
					"alert",
					"Pay higher than planned",
					`Your pay is ${c.say.money(pay)} instead of the ~${c.say.money(expected)} planned: ${
						c.s.country === "FR"
							? `your withholding rate is probably not updated. Put ${c.say.money(round10(diff, c.scale))} in a tax pocket each month, or update the rate on impots.gouv (Gérer mon prélèvement à la source) this week.`
							: `check on the payslip that the tax was taken in full. If it was not, put ${c.say.money(round10(diff, c.scale))} in a tax pocket each month.`
					} Otherwise the tax falls in one block.`,
					[{ label: "Open settings", href: "/settings#plan" }],
				),
			);
		}
	}
	return out;
}

/** "(£1,773 already in this month's plan, £2 already moved)", or nothing. */
function already(c: Ctx, inPlan: number, moved: number): string {
	const parts = [
		inPlan > 0 ? `${c.say.money(inPlan)} already in this month's plan` : "",
		moved > 0 ? `${c.say.money(moved)} already moved` : "",
	].filter(Boolean);
	return parts.length ? ` (${parts.join(", ")})` : "";
}

/** E4: exceptional income without an allocation, and the order to route it. */
function exceptionalIncomeRules(c: Ctx): Nudge[] {
	const m = c.current;
	const out: Nudge[] = [];
	const today = c.s.today;
	// E4: exceptional income without an allocation
	const since = m.start < addDays(today, -14) ? m.start : addDays(today, -14);
	const recentIn = c.ledger.entries.filter(
		(e) => e.tx && e.exceptionalIn > 0 && !e.interest && e.day >= since,
	);
	// the order safe to spend routes it: the first level, the loan's schedule, then the safety fund
	const route = safeToSpend(c).routing;
	const lender = c.loan;
	for (const e of recentIn) {
		const since = c.ledger.entries.filter((x) => x.day >= e.day);
		const savedSince = since.reduce((s, x) => s + x.saved, 0);
		const repaidSince = since.reduce((s, x) => s + x.debtRepaid, 0);
		if (savedSince + repaidSince >= 0.5 * e.exceptionalIn) continue;
		const ev = c.s.expected.find((x) => x.id === e.expectedId);
		const what = ev?.label ?? e.tx?.merchant ?? "Income";
		const fromBank = !ev && e.tx?.merchant ? [e.tx.merchant] : [];
		// this month's income: what safe to spend still keeps aside for it (part may be moved already)
		const thisMonth = e.day >= m.start;
		let rest = thisMonth
			? Math.min(e.exceptionalIn, unallocatedExceptional(c))
			: e.exceptionalIn;
		// the part the month's plan already spends (a plan above the pay, funded by this income on purpose)
		const inPlan = thisMonth
			? Math.min(e.exceptionalIn - rest, exceptionalSplit(c).plan)
			: 0;
		// nothing left to allocate: the plan and the pockets took it all
		if (thisMonth && rest === 0 && inPlan > 0) continue;
		const take = (gap: number) => {
			const x = Math.max(0, Math.min(rest, gap));
			rest -= x;
			return x;
		};
		const moved = e.exceptionalIn - rest - inPlan;
		const toFirstLevel = take(route.firstLevelGap);
		const toLoan = take(route.loanBeyondPlan);
		const toSafety = take(route.safetyGap);
		const uses: string[] = [];
		if (toFirstLevel)
			uses.push(
				`${c.say.money(toFirstLevel)} to ${emergencyName(c)} (up to ${c.say.whole(firstLevelTarget(c))})`,
			);
		if (toLoan)
			uses.push(
				`${c.say.money(toLoan)} to ${lender}, to catch up with the schedule`,
			);
		if (toSafety) uses.push(`${c.say.money(toSafety)} to the safety fund`);
		let use: string;
		let ask: string;
		if (uses.length) {
			if (rest > 0)
				uses.push(`the rest (${c.say.money(rest)}) kept for the next goal`);
			use = `in order, ${uses.join(", ")}`;
			const pockets = toFirstLevel + toSafety;
			ask = [
				pockets ? `move ${c.say.money(pockets)} to savings` : "",
				toLoan ? `send ${c.say.money(toLoan)} to ${lender}` : "",
			]
				.filter(Boolean)
				.join(" and ");
		} else {
			use = "half to savings, the rest kept for the next goal";
			ask = `move ${c.say.money(Math.round(e.exceptionalIn / 2))} to savings`;
		}
		out.push(
			n(
				"E4",
				`E4:${e.tx?.id}`,
				"watch",
				`${c.say.money(e.exceptionalIn)} to allocate`,
				`${c.say.money(e.exceptionalIn)} of ${what} arrived${already(c, inPlan, moved)}. Planned use: ${use}. ${ask.charAt(0).toUpperCase()}${ask.slice(1)} this week?`,
				[{ label: "Open goals", href: "/goals#goals" }],
				false,
				fromBank,
			),
		);
	}
	return out;
}

/** E5: a lasting raise, not yet in the plan. */
function raiseRule(c: Ctx): Nudge[] {
	const m = c.current;
	const out: Nudge[] = [];
	const plan = c.plan(m.key);
	const today = c.s.today;
	// E5: lasting raise (2 pays in a row more than 5 % above the 2 before), not yet in the plan
	const pays = c.cal.paydays
		.slice(-4)
		.map((p) => c.ledger.month(c.cal.of(p.day)).salary);
	if (pays.length === 4) {
		const [a, b, x, y] = pays as [number, number, number, number];
		const before = (a + b) / 2;
		const after = Math.min(x, y);
		if (
			before > 0 &&
			after > before * 1.05 &&
			plan.expectedNetCents < after * 0.95
		) {
			const delta = Math.round((x + y) / 2 - before);
			const budget = round10(delta * 0.2, c.scale);
			out.push(
				n(
					"E5",
					`E5:${c.cal.of(c.cal.paydays.at(-1)?.day ?? today).key}`,
					"info",
					"Your income went up",
					`Your income went up by ${c.say.money(delta)}. Proposal: ${c.say.money(budget)} more to the budget, ${c.say.money(delta - budget)} more to savings. Set it this week, before the raise melts into daily life.`,
					[{ label: "Update the plan", href: "/settings#plan" }],
				),
			);
		}
	}
	return out;
}

/** E6: the share set aside this month heads under the 10 % floor: what pushed it, and what moves it. */
function floorRule(c: Ctx): Nudge[] {
	const m = c.current;
	const out: Nudge[] = [];
	const plan = c.plan(m.key);
	const today = c.s.today;
	const num = monthNumbers(c, m);
	if (
		num.incomeProjected > 0 &&
		num.rateProjected < 0.1 &&
		daysBetween(m.start, today) >= 4
	) {
		const kept = num.incomeProjected - num.spentProjected;
		const floor = Math.round(num.incomeProjected * 0.1);
		const missing = floor - kept;
		// What pushed the rate there, and what really moves it. Never a pot's unspent plan: the projected
		// figure already counts it as kept, so offering it towards the gap would change nothing. The levers
		// are spending less where the money goes over (what is not spent there is kept), and from payday
		// next month's plan, with the savings line when the plan itself sets aside too little.
		const envs = envelopeStatuses(c, m);
		const pushed = envs
			.map((e) => ({ e, over: e.projectedCents - e.planCents }))
			.filter((x) => x.over > 0)
			.sort((a, b) => b.over - a.over)
			.slice(0, 3);
		const expected =
			plan.expectedNetCents +
			(num.incomeProjected > 0 && hasMealVouchers(c, m)
				? mealVouchersFor(c, m)
				: 0);
		const cause = pushed.length
			? ` ${listOf(pushed.map((x) => `${x.e.label} heading ${c.say.money(x.over)} over its plan`))} pushed it there.`
			: num.target < 0.1
				? ` No envelope heads over its plan: the plan itself sets aside ${c.say.pct(num.target)}.`
				: num.incomeProjected < expected
					? ` No envelope heads over its plan: the month's income (${c.say.money(num.incomeProjected)}) is under the ${c.say.money(expected)} the plan expects.`
					: "";
		// what is still to be spent at this pace in the envelopes that can slow down (not the fixed charges)
		const avoidable = pushed
			.filter((x) => x.e.kind === "flexible" || x.e.kind === "giving")
			.reduce(
				(t, x) => t + Math.max(0, x.e.projectedCents - x.e.spentCents),
				0,
			);
		const there = pushed.length > 1 ? "in those envelopes" : "there";
		const now = !pushed.length
			? ""
			: avoidable >= missing
				? `Spending ${c.say.money(missing)} less ${there} before ${c.monthTurnOn} brings it back to the floor (at this pace ${c.say.money(avoidable)} more goes ${there}). `
				: avoidable > 0
					? `Spending nothing more ${there} before ${c.monthTurnOn} keeps ${c.say.money(avoidable)} of it; the rest of the gap stays this month. `
					: "What pushed it is already spent or due: this month stays under the floor. ";
		const next = `${c.byPay ? `From ${c.turnOn}` : "From the 1st"} next month's plan starts again: keep the savings transfer as planned${num.target < 0.1 ? `, and raise the savings line in the plan (it sets aside ${c.say.pct(num.target)})` : ""}.`;
		out.push(
			n(
				"E6",
				`E6:${m.key}`,
				"alert",
				`Under the ${c.say.pct(0.1)} floor`,
				`This month the share set aside heads under ${c.say.pct(0.1)} (${c.say.money(Math.max(0, kept))}).${cause} The floor is ${c.say.money(floor)}: ${c.say.money(missing)} short. ${now}${next}`,
				[{ label: "See the month", href: "/month" }],
			),
		);
	}
	return out;
}

/** E7 / W8: an ended fixed charge, back in the plan. */
function endedChargeRules(c: Ctx): Nudge[] {
	const out: Nudge[] = [];
	const today = c.s.today;
	// E7 / W8: an ended fixed charge
	for (const r of c.recurring) {
		if (
			!r.stopped ||
			!r.envelope ||
			ENVELOPE_BY_ID[r.envelope].kind !== "fixed"
		)
			continue;
		if (daysBetween(r.lastDay, today) > 120 || replacementOf(r, c.recurring))
			continue;
		const monthly =
			r.cadence === "yearly"
				? Math.round(r.amountCents / 12)
				: r.cadence === "weekly"
					? Math.round((r.amountCents * 52) / 12)
					: r.amountCents;
		if (r.envelope === "bills")
			out.push(
				n(
					"W8",
					`W8:${r.key}:${r.lastDay}`,
					"good",
					`${r.merchant} stopped`,
					`${r.merchant} stopped: ${c.say.money(r.annualCents)} a year back in the plan. Add the ${c.say.money(monthly)} a month to the savings transfer from ${c.nextTurn}?`,
					[{ label: "Update the plan", href: "/settings#plan" }],
					true,
					[r.merchant],
				),
			);
		else
			out.push(
				n(
					"E7",
					`E7:${r.key}:${r.lastDay}`,
					"info",
					`${r.merchant} ended`,
					`No ${r.merchant} debit since ${c.say.dayAround(r.lastDay, today)} (${c.say.money(r.amountCents)}). Rule of the ending charge: add it to the savings transfer from ${c.nextTurn}?`,
					[{ label: "Update the plan", href: "/settings#plan" }],
					false,
					[r.merchant],
				),
			);
	}
	return out;
}
