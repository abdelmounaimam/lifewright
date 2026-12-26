// The Today screen: safe to spend, three stars, at most three nudges, the next 7 days, freshness.

import { addDays } from "@lifewright/app/dates";

import { isDerivedPocket } from "#/bank/pockets";

import type { Metric, StatusLevel, TodayView } from "../contract";
import { emergencyMonths, essentialMonthly } from "./budget";
import { closingNetWorth, pastMonths } from "./close";
import type { Ctx } from "./context";
import { debtView } from "./debt";
import { goalStatuses } from "./goals";
import { leftOut } from "./left-out";
import { monthNumbers } from "./month-view";
import { allNudges, pickForToday } from "./nudges";
import {
	isShort,
	firstLevelTarget,
	safeToSpend,
	upcoming,
} from "./safe-to-spend";

const STALE_MS = 12 * 3_600_000;

export function stars(c: Ctx): Metric[] {
	const m = c.current;
	const n = monthNumbers(c, m);
	// the rate counts regular pay and consumption only: say so when a one-off landed this month
	const t = c.ledger.month(m);
	const oneOffs = t.exceptionalIn > 0 || t.exceptionalOut > 0;
	const rate: Metric = {
		id: "savings_rate",
		label: "Savings rate",
		value: n.rateProjected,
		valueCents: Math.max(0, n.incomeProjected - n.spentProjected),
		display: c.say.pct(n.rateProjected),
		status: n.status,
		detail:
			n.incomeProjected > 0
				? `Projected for ${c.say.monthName(m.key, false)}, plan ${c.say.pct(n.target)}${oneOffs ? ", one-offs excluded" : ""}`
				: "No income yet this month",
	};
	const bal = c.balances.emergency(c.s.today);
	const mo = emergencyMonths(c);
	const unsetPockets = c.s.accounts.filter(
		(a) => isDerivedPocket(a) && a.role === "other",
	).length;
	const unsetPocketsText =
		unsetPockets === 1 ? "1 pocket" : `${unsetPockets} pockets`;
	const firstLevel = firstLevelTarget(c);
	// the same status as the emergency goal on Goals (one fact, one colour on every screen); the months
	// rule only when no emergency goal is active
	const emGoal = goalStatuses(c).find(
		(g) => g.goal.kind === "emergency" && g.active !== false,
	);
	const emStatus: StatusLevel =
		mo >= 3 || bal >= firstLevel
			? "good"
			: (emGoal?.status ?? (mo >= 1 ? "watch" : "alert"));
	const emergency: Metric = {
		id: "emergency_months",
		label: "Emergency fund",
		value: mo,
		valueCents: bal,
		display: c.say.months(mo),
		status: emStatus,
		detail:
			bal === 0 && unsetPockets > 0
				? `${c.say.money(bal)} counted: ${unsetPocketsText} found in the main account's moves without a role yet (Settings)`
				: `${c.say.money(bal)} set aside, ${c.say.money(essentialMonthly(c))} of essentials a month`,
	};
	const debt = debtView(c);
	const firstPlan = [...c.s.settings.loan.plan].map((p) => p.month).sort()[0];
	if (debt && debt.leftCents > 0)
		return [
			rate,
			emergency,
			{
				id: "debt_left",
				label: `Debt to ${c.loan}`,
				valueCents: debt.leftCents,
				value: debt.progress,
				display: c.say.whole(debt.leftCents),
				status: debt.status,
				// the same payoff month as the debt view and the goal row (debtPayoff)
				detail:
					debt.status === "neutral" && firstPlan
						? `${c.say.pct(debt.progress)} repaid, the schedule starts in ${c.say.monthName(firstPlan)}${debt.projectedPayoffMonth ? `, clear in ${c.say.monthName(debt.projectedPayoffMonth)}` : ""}`
						: `${c.say.pct(debt.progress)} repaid${
								debt.projectedPayoffMonth
									? debt.payoffBasis === "plan"
										? `, on plan to be clear in ${c.say.monthName(debt.projectedPayoffMonth)}`
										: `, clear around ${c.say.monthName(debt.projectedPayoffMonth)} at this pace`
									: ""
							}`,
			},
		];
	// read at the last month end, not today (a payday would inflate it): closingNetWorth, as the history
	const closes = pastMonths(c, 2);
	const nw = closes[0]
		? closingNetWorth(c, closes[0])
		: c.balances.netWorth(addDays(m.start, -1));
	const prev = closes[1] ? closingNetWorth(c, closes[1]) : nw;
	const delta = nw - prev;
	const exceptional = closes[0]
		? c.ledger.month(closes[0]).exceptionalOut > 0
		: false;
	return [
		rate,
		emergency,
		{
			id: "net_worth",
			label: "Net worth",
			valueCents: nw,
			display: c.say.signedWhole(nw),
			status:
				Math.abs(delta) <= 5_000 * c.scale
					? "watch"
					: delta > 0
						? "good"
						: exceptional
							? "watch"
							: "alert",
			detail: `${c.say.signedWhole(delta)} over ${closes[0] ? c.say.monthName(closes[0].key, false) : "the month"}`,
		},
	];
}

export function todayView(c: Ctx): TodayView {
	const s = c.s;
	const sts = safeToSpend(c);
	const stale =
		!s.lastSyncAt || Date.parse(s.now) - Date.parse(s.lastSyncAt) > STALE_MS;
	return {
		month: c.current.key,
		monthStart: c.current.start,
		nextPayday: sts.nextPayday,
		daysLeft: sts.daysLeft,
		safeToSpend: { ...sts.safe, short: isShort(sts) },
		stars: stars(c),
		nudges: pickForToday(allNudges(c)),
		upcoming: upcoming(c),
		freshness: { lastSyncAt: s.lastSyncAt, consent: s.consent, stale },
		isDemo: s.provider === "mock",
		leftOut: leftOut(s, c.current.start, s.today, true),
	};
}
