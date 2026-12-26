// The loan: repaid, left, plan at today, pace and payoff month.

import { addDays } from "@lifewright/app/dates";

import type { Cents, DebtView, MonthKey, StatusLevel } from "../contract";
import type { Ctx } from "./context";
import { addMonths, monthsBetween } from "./dates";
import { ratio } from "./util";

export interface DebtPayoff {
	left: Cents;
	plannedLeft: Cents;
	/** repaid over the last 3 months, divided by 3 */
	perMonth: Cents;
	monthsLeft: number | null;
	payoffMonth: MonthKey | null;
	basis: "plan" | "pace" | "repaid" | null;
}

/**
 * The one source of truth for "when is the loan repaid", used by the DebtView, the debt goal row and the
 * star. Before the plan starts, or while on or ahead of it, the plan's end month; behind it, the pace of the
 * last 3 months (sum of the repayments / 3).
 */
export function debtPayoff(c: Ctx): DebtPayoff {
	return c.cached("debtPayoff", () => {
		const b = c.s.settings.loan;
		const m = c.current;
		const today = c.s.today;
		const repaid = c.balances.repaidBy(today);
		const left = Math.max(0, b.initialCents - repaid);
		// the current month's planned payment counts a few days after payday
		const counted = today > addDays(m.start, 3) ? m.key : addMonths(m.key, -1);
		const plan = [...b.plan].sort((x, y) => x.month.localeCompare(y.month));
		const planned = plan
			.filter((p) => p.month <= counted)
			.reduce((t, p) => t + p.amountCents, 0);
		const plannedLeft = Math.max(0, b.initialCents - planned);
		const perMonth = Math.round(
			(repaid - c.balances.repaidBy(addDays(today, -91))) / 3,
		);
		if (left === 0) {
			const last = c.balances.repayments()[0];
			return {
				left,
				plannedLeft,
				perMonth,
				monthsLeft: 0,
				payoffMonth: last ? c.cal.of(last.day).key : m.key,
				basis: "repaid",
			};
		}
		let acc = 0;
		let planEnd: MonthKey | null = null;
		for (const p of plan) {
			acc += p.amountCents;
			planEnd = p.month;
			if (acc >= b.initialCents) break;
		}
		const first = plan[0]?.month;
		const onPlan =
			planEnd !== null &&
			planEnd >= m.key &&
			(m.key < (first as MonthKey) || left <= plannedLeft);
		if (onPlan && planEnd)
			return {
				left,
				plannedLeft,
				perMonth,
				monthsLeft: Math.max(0, monthsBetween(m.key, planEnd)),
				payoffMonth: planEnd,
				basis: "plan",
			};
		const monthsLeft = perMonth > 0 ? Math.ceil(left / perMonth) : null;
		return {
			left,
			plannedLeft,
			perMonth,
			monthsLeft,
			payoffMonth: monthsLeft !== null ? addMonths(m.key, monthsLeft) : null,
			basis: monthsLeft !== null ? "pace" : null,
		};
	});
}

/** The loan as the screens show it; null when there is none. */
export function debtView(c: Ctx): DebtView | null {
	if (!c.shown.loan) return null;
	return c.cached("debt", (): DebtView => {
		const b = c.s.settings.loan;
		const m = c.current;
		const payments = c.balances
			.repayments()
			.map((p) => ({ day: p.day, amountCents: p.cents, source: p.source }));
		const repaid = payments.reduce((t, p) => t + p.amountCents, 0);
		const p = debtPayoff(c);
		const left = Math.max(0, b.initialCents - repaid);
		const firstPlan = [...b.plan].map((x) => x.month).sort()[0];
		let status: StatusLevel = "good";
		if (left === 0) status = "good";
		else if (!firstPlan || m.key < firstPlan) status = "neutral";
		else {
			const since = c.cal.byKey(addMonths(m.key, -1)).start;
			const recent = payments.some((x) => x.day >= since);
			if (!recent && m.key > firstPlan) status = "alert";
			else if (left > p.plannedLeft) status = "watch";
		}
		return {
			name: b.name,
			initialCents: b.initialCents,
			repaidCents: repaid,
			leftCents: left,
			progress: Math.min(1, ratio(repaid, b.initialCents)),
			plannedLeftCents: p.plannedLeft,
			monthsLeftAtPace: p.monthsLeft,
			projectedPayoffMonth: p.payoffMonth,
			payoffBasis: p.basis,
			status,
			payments,
		};
	});
}
