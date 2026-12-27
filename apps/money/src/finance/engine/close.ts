// Monthly close, the 12 month history without retro red, and lifestyle creep.

import { addDays } from "@lifewright/app/dates";

import type {
	Cents,
	HistoryPoint,
	MonthClose,
	MonthKey,
	StatusLevel,
} from "../contract";
import {
	emergencyMonths,
	envelopeStatuses,
	envSpent,
	planLine,
} from "./budget";
import type { Ctx } from "./context";
import { addMonths, lastDay, ymOf } from "./dates";
import { monthNumbers } from "./month-view";
import type { BudgetMonth } from "./months";
import { ratio } from "./util";

/** The label of a past month without a salary (HistoryPoint.noSalary says it without the text). */
export const NO_SALARY = "No salary";

export function monthLabel(c: Ctx, m: BudgetMonth): string | null {
	const stored = c.s.closedMonths.find((x) => x.month === m.key)?.label;
	if (stored) return stored;
	const t = c.ledger.month(m);
	if (!m.payday && t.salary === 0 && m.end < c.s.today) return NO_SALARY;
	const n = monthNumbers(c, m);
	if (
		t.exceptionalOut >= 30_000 * c.scale &&
		t.exceptionalOut >= 0.3 * n.income
	)
		return "One-off month";
	return null;
}

/**
 * The month's one verdict, shared by the review, the close, the history and the trends. A closed month
 * is good only with the transfers done too: savings within the amber band of their target (the rate's
 * 20 %) and the loan's line paid when the plan has one, else close to plan.
 */
export function monthVerdict(c: Ctx, m: BudgetMonth): StatusLevel {
	// without a bank a month holds what was written of it: nothing to judge
	if (c.written || monthLabel(c, m) === NO_SALARY) return "neutral";
	const n = monthNumbers(c, m);
	if (n.status !== "good" || m.end >= c.s.today) return n.status;
	const t = c.ledger.month(m);
	const plan = c.plan(m.key);
	const transfersOk =
		(plan.savingsTargetCents <= 0 ||
			t.saved >= plan.savingsTargetCents * 0.8) &&
		(plan.debtTargetCents <= 0 || t.debtRepaid >= plan.debtTargetCents);
	return transfersOk ? "good" : "watch";
}

/**
 * A budget month's net worth: the one reading the close, the history and its planned trajectory, the
 * net worth star, W3, W4 and the review line share. Net worth on the month's last day plus the
 * exceptional income that landed from the closing payday to the end of the calendar month it is named
 * after (paid leave paid with the last pay); the salary of that payday opens the next month and stays
 * out. The planned trajectory (plannedNetWorth) is read on the same basis: budget month m against
 * planned month m. The current month reads today.
 */
export function closingNetWorth(c: Ctx, m: BudgetMonth): Cents {
	const today = c.s.today;
	if (m.end >= today) return c.balances.netWorth(today);
	const from = addDays(m.end, 1);
	const cal = lastDay(m.key);
	const to = cal > from ? cal : from;
	const landed = c.ledger.entries
		.filter(
			(e) =>
				!e.interest &&
				e.exceptionalIn > 0 &&
				e.day >= from &&
				e.day <= to &&
				e.day <= today,
		)
		.reduce((t, e) => t + e.exceptionalIn, 0);
	return c.balances.netWorth(m.end) + landed;
}

/**
 * The planned net worth at the end of each budget month, derived from the plan so the two cannot
 * diverge: from the trajectory's starting point (the earliest stored row, defaults.ts), each month adds
 * what its plan version keeps (savings target plus loan target: the pay less the envelopes) and the
 * exceptional expected one-offs of that month, on closingNetWorth's basis (an income paid with the
 * closing pay counts in the month it closes, an expense in the budget month it falls in). Stored rows
 * after the first are ignored: they would go stale as soon as the plan changes. Months before the start:
 * none.
 */
export function plannedNetWorth(c: Ctx): Map<MonthKey, Cents> {
	return c.cached("planned-net-worth", () => {
		const out = new Map<MonthKey, Cents>();
		const start = [...c.s.trajectory].sort((a, b) =>
			a.month.localeCompare(b.month),
		)[0];
		if (!start) return out;
		const oneOffs = new Map<MonthKey, Cents>();
		for (const e of c.s.expected) {
			if (!e.exceptional) continue;
			const budget = c.cal.of(e.day).key;
			const key =
				e.direction === "in" && ymOf(e.day) < budget ? ymOf(e.day) : budget;
			oneOffs.set(
				key,
				(oneOffs.get(key) ?? 0) +
					(e.direction === "in" ? e.amountCents : -e.amountCents),
			);
		}
		const last = addMonths(c.current.key, 24);
		let nw = start.netWorthCents;
		out.set(start.month, nw);
		for (let m = addMonths(start.month, 1); m <= last; m = addMonths(m, 1)) {
			const v = c.plan(m);
			nw += v.savingsTargetCents + v.debtTargetCents + (oneOffs.get(m) ?? 0);
			out.set(m, nw);
		}
		return out;
	});
}

export function closeMonth(c: Ctx, key: MonthKey): MonthClose {
	const m = c.cal.byKey(key);
	const n = monthNumbers(c, m);
	const t = c.ledger.month(m);
	const end = m.end < c.s.today ? m.end : c.s.today;
	const label = monthLabel(c, m);
	return {
		month: m.key,
		closedAt: c.s.now,
		incomeCents: n.income,
		spentCents: n.spent,
		savedCents: t.saved,
		debtRepaidCents: t.debtRepaid,
		exceptionalInCents: t.exceptionalIn,
		savingsRate: n.rate,
		netWorthCents: closingNetWorth(c, m),
		emergencyMonths: emergencyMonths(c, end),
		envelopes: envelopeStatuses(c, m).map((e) => ({
			envelope: e.envelope,
			planCents: e.planCents,
			spentCents: e.spentCents,
		})),
		verdict: monthVerdict(c, m),
		label,
	};
}

/** Never retro red: a missed month reads grey, a near miss pale. */
export function historyVerdict(v: StatusLevel): StatusLevel {
	if (v === "good") return "good";
	if (v === "watch" || v === "info") return "watch";
	return "neutral";
}

/** Complete budget months before the current one, newest first. */
export function pastMonths(c: Ctx, n: number): BudgetMonth[] {
	return c.cal
		.before(c.current.key, n + 2)
		.filter((m) => m.end < c.s.today)
		.slice(0, n);
}

export function history(c: Ctx, months = 12): HistoryPoint[] {
	// a year of balances is the bank's to tell
	if (c.written) return [];
	return c.cached(`history:${months}`, () =>
		pastMonths(c, months)
			.reverse()
			.map((m) => {
				const close = closeMonth(c, m.key);
				return {
					month: m.key,
					incomeCents: close.incomeCents,
					spentCents: close.spentCents,
					savedCents: close.savedCents,
					debtRepaidCents: close.debtRepaidCents,
					savingsRate: close.savingsRate,
					netWorthCents: close.netWorthCents,
					plannedNetWorthCents: plannedNetWorth(c).get(m.key) ?? null,
					emergencyMonths: close.emergencyMonths,
					verdict: historyVerdict(close.verdict),
					label: close.label,
					noSalary: close.label === NO_SALARY,
				};
			}),
	);
}

const CREEP_ENVELOPES = [
	"groceries",
	"going_out",
	"personal",
	"family_travel",
	"unexpected",
] as const;

export interface Creep {
	drift: number;
	averageCents: Cents;
	referenceCents: Cents;
	status: StatusLevel;
}

/** 3 month average of flexible spending against the plan of those months. */
export function lifestyleCreep(c: Ctx): Creep | null {
	const ms = pastMonths(c, 6)
		.filter((m) => m.payday)
		.slice(0, 3);
	if (ms.length < 3) return null;
	const avg =
		ms.reduce(
			(t, m) => t + CREEP_ENVELOPES.reduce((u, e) => u + envSpent(c, m, e), 0),
			0,
		) / 3;
	const ref =
		ms.reduce(
			(t, m) => t + CREEP_ENVELOPES.reduce((u, e) => u + planLine(c, m, e), 0),
			0,
		) / 3;
	const drift = ratio(avg, ref) - 1;
	const under = ms.every(
		(m) => monthNumbers(c, m).rate < monthNumbers(c, m).target,
	);
	const status: StatusLevel =
		drift <= 0.05 ? "good" : drift <= 0.15 || !under ? "watch" : "alert";
	return {
		drift,
		averageCents: Math.round(avg),
		referenceCents: Math.round(ref),
		status,
	};
}
