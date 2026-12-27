// Goals: progress, needed and real monthly pace, projected date.

import { addDays, daysBetween } from "@lifewright/app/dates";

import type { Day, Goal, GoalStatus, StatusLevel } from "../contract";
import type { Ctx } from "./context";
import { debtPayoff, debtView } from "./debt";
import { emergencyOutlook, reachDay } from "./projection";
import { firstLevelGoal } from "./safe-to-spend";
import { clamp, ratio } from "./util";

const MONTH_DAYS = 30.44;

export function goalCurrent(c: Ctx, g: Goal, day = c.s.today): number {
	if (g.kind === "debt") return c.balances.repaidBy(day);
	const acc = g.accountId
		? c.s.accounts.find((a) => a.id === g.accountId)
		: undefined;
	return acc ? c.balances.at(acc, day) + g.manualCents : g.manualCents;
}

/** A higher emergency level on the same pocket waits for the first one (the first level): no double count. */
function waitsForFirstLevel(c: Ctx, g: Goal): boolean {
	if (g.kind !== "emergency") return false;
	const first = firstLevelGoal(c);
	if (!first || first.id === g.id || first.accountId !== g.accountId)
		return false;
	return goalCurrent(c, first) < first.targetCents;
}

export function goalStatus(c: Ctx, g: Goal): GoalStatus {
	const today = c.s.today;
	const active =
		!g.archived &&
		(!g.activeFrom || g.activeFrom <= today) &&
		!waitsForFirstLevel(c, g);
	const current = Math.max(0, goalCurrent(c, g));
	const left = Math.max(0, g.targetCents - current);
	const past = g.targetDay !== null && g.targetDay < today;
	// a goal not started yet (Wedding, Tax) is saved for from its start date, not from today
	const from = g.activeFrom && g.activeFrom > today ? g.activeFrom : today;
	const later = from > today;
	const monthsLeft = g.targetDay
		? Math.max(1, Math.round(daysBetween(from, g.targetDay) / MONTH_DAYS))
		: null;
	// the first level plan relies on the money on its way (paid leave, leftover cash, the savings transfer
	// still to make): the same outlook as D3 and can I afford it
	const outlook =
		g.kind === "emergency" ? emergencyOutlook(c, g, current) : null;
	const incoming = {
		cents: outlook ? outlook.onTheWayCents + outlook.savingsLeftCents : 0,
		lastDay: outlook?.lastIncomingDay ?? null,
	};
	// by its target day: the pocket the projection reaches then, the plan's own transfers included, so
	// "needed" is what the plan does not bring (one projection with D3 and can I afford it)
	const byTarget =
		outlook?.byTargetCents != null
			? Math.max(current, outlook.byTargetCents)
			: current + incoming.cents;
	const toFind = Math.max(0, g.targetCents - byTarget);
	const missedPurchase = g.kind === "purchase" && past && left > 0;
	// a saving goal whose day passed: no monthly amount against a dead date, a new date to pick
	const overdue =
		g.kind !== "purchase" && g.kind !== "debt" && past && left > 0;
	const needed =
		monthsLeft !== null && !missedPurchase && !overdue
			? Math.ceil(toFind / monthsLeft)
			: null;
	const payoff = g.kind === "debt" ? debtPayoff(c) : null;
	const actual = payoff
		? payoff.perMonth
		: Math.round(
				(current - Math.max(0, goalCurrent(c, g, addDays(today, -91)))) / 3,
			);
	let projectedDay: Day | null;
	// where the date comes from: the plan's projection (emergency levels, money on its way, the loan's
	// schedule) or the pace of the last 3 months
	let projectedBasis: GoalStatus["projectedBasis"] = null;
	if (payoff)
		projectedDay =
			payoff.payoffMonth && left > 0
				? c.cal.byKey(payoff.payoffMonth).end
				: null;
	else if (left === 0) projectedDay = null;
	else if (g.kind === "emergency")
		// the plan's transfers and the money on its way (the same projection as D3 and can I afford it)
		projectedDay = reachDay(c, g.targetCents);
	else if (toFind === 0) projectedDay = incoming.lastDay ?? today;
	else {
		projectedBasis = "pace";
		// no date beyond 10 years: at that pace the date is open
		const monthsAtPace =
			actual > 0 ? toFind / actual : Number.POSITIVE_INFINITY;
		projectedDay =
			monthsAtPace > 120
				? null
				: addDays(today, Math.round(monthsAtPace * MONTH_DAYS));
		if (projectedDay && incoming.lastDay && incoming.lastDay > projectedDay)
			projectedDay = incoming.lastDay;
	}
	if (projectedDay && !projectedBasis)
		projectedBasis = payoff
			? payoff.basis === "pace"
				? "pace"
				: "plan"
			: "plan";
	const effective = byTarget;
	// the loan's schedule pays it off on time: the plan is the answer, not a monthly amount
	const debtOnPlan =
		payoff?.basis === "plan" &&
		!!payoff.payoffMonth &&
		!!projectedDay &&
		(!g.targetDay || projectedDay <= g.targetDay);
	const start = later ? ` from ${c.say.monthName(from.slice(0, 7))}` : "";
	let status: StatusLevel;
	const hasMoney =
		g.accountId !== null || g.manualCents > 0 || g.kind === "debt";
	if (!active) status = "neutral";
	else if (g.kind === "debt") status = debtView(c)?.status ?? "neutral";
	else if (left === 0) status = "good";
	else if (missedPurchase) status = "neutral";
	else if (!hasMoney) status = "neutral";
	// never good once the date passed short of the target: watch, alert when still far from it
	else if (overdue)
		status = ratio(effective, g.targetCents) < 0.5 ? "alert" : "watch";
	else if (needed === null) status = actual > 0 ? "good" : "neutral";
	else if (effective >= g.targetCents) status = "good";
	// emergency levels follow the plan's projection: on time is good, whatever the last 3 months did
	else if (
		g.kind === "emergency" &&
		projectedDay &&
		g.targetDay &&
		projectedDay <= g.targetDay
	)
		status = "good";
	else if (
		g.targetDay &&
		daysBetween(today, g.targetDay) <= 92 &&
		ratio(effective, g.targetCents) < 0.8
	)
		status = "alert";
	else if (g.kind === "emergency" && g.targetDay)
		status =
			projectedDay && daysBetween(g.targetDay, projectedDay) <= 62
				? "watch"
				: "alert";
	else if (actual >= needed) status = "good";
	else if (actual >= 0.7 * needed) status = "watch";
	else status = "alert";
	const out: GoalStatus = {
		goal: g,
		...(c.written && g.kind !== "debt" && g.manualCents === 0
			? { savedUnknown: true }
			: {}),
		currentCents: current,
		progress: clamp(ratio(current, g.targetCents), 0, 1),
		// on the plan: no monthly amount (the text names the payoff month)
		neededPerMonthCents: debtOnPlan ? null : needed,
		neededText:
			needed === null
				? null
				: debtOnPlan && payoff?.payoffMonth
					? `on the plan: ${c.say.monthName(payoff.payoffMonth)}`
					: g.kind === "emergency"
						? `${c.say.money(needed)} a month${start} on top of the plan's transfers`
						: // the date is within the month and a half: one amount by that day, not "a month"
							g.targetDay && monthsLeft === 1 && !later
							? `${c.say.money(needed)} by ${c.say.dayAround(g.targetDay, today)}`
							: `${c.say.money(needed)} a month${start} to reach it on time`,
		actualPerMonthCents: actual,
		projectedDay,
		projectedBasis,
		status,
		active,
	};
	if (g.kind === "emergency")
		out.milestones = c.s.settings.emergencyLevels.map((x) => ({
			label: x.label,
			cents: x.cents,
			reached: current >= x.cents,
		}));
	return out;
}

export function goalStatuses(c: Ctx): GoalStatus[] {
	return c.cached("goals", () =>
		c.s.goals
			.filter((g) => !g.archived && (g.kind !== "debt" || c.shown.loan))
			.sort((a, b) => a.priority - b.priority)
			.map((g) => goalStatus(c, g)),
	);
}
