// Where the emergency fund is heading, one projection for the goals, the D3 nudge and "can I afford it":
// today's pocket plus the money already on its way to it (savings transfer still to make, less the part
// of a negative safe to spend R3 closes from it first, exceptional income and leftover cash routed there
// by safe to spend, expected income before payday), then month by month from the next payday the plan's
// savings transfer, what the plan leaves unallocated and the expected one-offs on their own dates.
// Exceptional income in a month where the loan's schedule asks more than the plan's debt line pays the loan
// first (the same order as safe to spend).

import { addDays } from "@lifewright/app/dates";

import type { Cents, Day, ExpectedEvent, Goal, MonthKey } from "../contract";
import type { Ctx } from "./context";
import { addMonths, addMonthsToDay } from "./dates";
import { unallocated } from "./month-view";
import {
	loanReserve,
	incomeBeforePayday,
	isShort,
	pendingExpected,
	safeToSpend,
} from "./safe-to-spend";
import { shortfallPlan } from "./shortfall";

export interface EmergencyPoint {
	day: Day;
	/** the pocket once everything up to that day is moved there */
	balanceCents: Cents;
}

export interface EmergencyPath {
	/** the pocket today, before anything on its way */
	nowCents: Cents;
	/** money already on its way, beyond the regular savings transfer still to make */
	onTheWayCents: Cents;
	/** the savings transfer still to make this month, as far as the cash allows */
	savingsLeftCents: Cents;
	/** the part of that transfer R3's first proposal gives up to close a negative safe to spend */
	savingsShortCents: Cents;
	points: EmergencyPoint[];
}

export const PROJECTION_MONTHS = 24;

export function emergencyPath(c: Ctx): EmergencyPath {
	return c.cached("emergencyPath", () => {
		const today = c.s.today;
		const sts = safeToSpend(c);
		const r = sts.routing;
		const now = c.balances.emergency(today);
		// exceptional income kept aside (whatever does not go to the loan) and leftover cash
		const routed =
			r.exceptional.firstLevel +
			r.exceptional.safety +
			r.exceptional.kept +
			sts.parts.toEmergency;
		// one-offs from today on; this month's and the overdue ones (overdueExpected: still owed, never
		// dropped at the month change) are kept in safe to spend, which this path reads through `short`
		const events = pendingExpected(
			c,
			today,
			addMonthsToDay(today, PROJECTION_MONTHS),
		);
		// expected income before payday, unless safe to spend already counts it with the pay; exceptional
		// income pays the loan's catch up first (the order it follows once it lands)
		const beforePayday = incomeBeforePayday(c).reduce(
			(t, x) => t + x.event.amountCents - x.loanCents,
			0,
		);
		const onTheWay = routed + beforePayday;
		// safe to spend below zero: the part of the gap R3's first proposal asks of the savings transfer
		// stays in the account (nothing when R3 closes it from a pot), so every reader assumes what R3 says
		const short = isShort(sts)
			? Math.min(sts.parts.savings, shortfallPlan(c).expected.savings ?? 0)
			: 0;
		const savingsLeft = sts.parts.savings - short;
		let bal = now + savingsLeft + onTheWay;
		const points: EmergencyPoint[] = [{ day: today, balanceCents: bal }];
		const nextKey: MonthKey = c.cal.of(addDays(c.current.end, 1)).key;
		let loanLeft = c.balances.debtLeft(today) - loanReserve(c).reserve;
		for (let i = 0; i < PROJECTION_MONTHS; i++) {
			const key = addMonths(nextKey, i);
			const bm = c.cal.byKey(key);
			const plan = c.plan(key);
			const scheduled =
				c.s.settings.loan.plan.find((p) => p.month === key)?.amountCents ?? 0;
			const regular = Math.min(plan.debtTargetCents, Math.max(0, loanLeft));
			loanLeft -= regular;
			let extra = Math.min(
				Math.max(0, scheduled - plan.debtTargetCents),
				Math.max(0, loanLeft),
			);
			// expected spending of a month comes out of that month's transfers, never out of the pocket
			const startBal = bal;
			let gain = plan.savingsTargetCents + Math.max(0, unallocated(c, key));
			bal = startBal + Math.max(0, gain);
			points.push({ day: bm.start, balanceCents: bal });
			const inMonth: ExpectedEvent[] = events
				.filter((e) => e.day >= bm.start && e.day <= bm.end)
				.sort((a, b) => a.day.localeCompare(b.day));
			for (const e of inMonth) {
				let cents = e.direction === "in" ? e.amountCents : -e.amountCents;
				if (cents > 0 && e.exceptional && extra > 0) {
					const toLoan = Math.min(cents, extra);
					extra -= toLoan;
					loanLeft -= toLoan;
					cents -= toLoan;
				}
				gain += cents;
				bal = startBal + Math.max(0, gain);
				points.push({ day: e.day, balanceCents: bal });
			}
		}
		return {
			nowCents: now,
			onTheWayCents: onTheWay,
			savingsLeftCents: savingsLeft,
			savingsShortCents: short,
			points,
		};
	});
}

/** The pocket on `day` on that projection: the last point on or before it (today's point at the least). */
export function balanceOn(c: Ctx, day: Day): Cents {
	const p = emergencyPath(c);
	let bal = p.points[0]?.balanceCents ?? p.nowCents;
	for (const x of p.points) if (x.day <= day) bal = x.balanceCents;
	return bal;
}

/** The first day the pocket reaches `target` on that projection; null beyond it. */
export function reachDay(c: Ctx, target: Cents): Day | null {
	const p = emergencyPath(c);
	if (p.nowCents >= target) return null;
	return p.points.find((x) => x.balanceCents >= target)?.day ?? null;
}

/**
 * An emergency goal by its target day, layered on the same projection. The figure that counts is
 * `byTargetCents`: the pocket on the target day read on emergencyPath (the money on its way, the savings
 * transfer still to make, then every payday's plan transfers). The rest only names the first steps of that
 * path the way D3 says them: what is on its way, the savings transfer still to make, and the expected
 * spending of later months before the day. This month's expected spending is already kept in safe to
 * spend, so it is counted once, there.
 */
export interface EmergencyOutlook {
	/** exceptional income kept aside in the main account for the pockets */
	waitingCents: Cents;
	/** cash left over from earlier months, routed to the pocket */
	leftoverCents: Cents;
	/** expected income from today to the target day (paid leave, profit share) */
	incoming: ExpectedEvent[];
	/** expected spending of later months before the target day */
	spendingCents: Cents;
	/** all of the above, net: what reaches the pocket beyond the savings transfer */
	onTheWayCents: Cents;
	savingsLeftCents: Cents;
	savingsShortCents: Cents;
	/** the pocket once all of it is moved there (before any later payday) */
	expectedCents: Cents;
	/** the pocket on the target day on emergencyPath, the plan's transfers included; null once the day passed
	 * or without one */
	byTargetCents: Cents | null;
	lastIncomingDay: Day | null;
}

export function emergencyOutlook(
	c: Ctx,
	g: Goal,
	current: Cents,
): EmergencyOutlook {
	const today = c.s.today;
	const sts = safeToSpend(c);
	const r = sts.routing;
	const path = emergencyPath(c);
	const open = g.targetDay !== null && g.targetDay >= today;
	const events =
		open && g.targetDay ? pendingExpected(c, today, g.targetDay) : [];
	// income the pay line of safe to spend already counts is not counted again
	const incoming = events.filter(
		(e) =>
			e.direction === "in" &&
			!(sts.parts.expectedIn > 0 && e.day <= c.current.end),
	);
	const spending = events
		.filter((e) => e.direction === "out" && e.day > c.current.end)
		.reduce((t, e) => t + e.amountCents, 0);
	const waiting =
		r.exceptional.firstLevel + r.exceptional.safety + r.exceptional.kept;
	const leftover = sts.parts.toEmergency;
	// the part of the income before payday that pays the loan's catch up never reaches the pocket
	const toLoan = incomeBeforePayday(c)
		.filter((x) => incoming.includes(x.event))
		.reduce((t, x) => t + x.loanCents, 0);
	const onTheWay = Math.max(
		0,
		waiting +
			leftover +
			incoming.reduce((t, e) => t + e.amountCents, 0) -
			toLoan -
			spending,
	);
	return {
		waitingCents: waiting,
		leftoverCents: leftover,
		incoming,
		spendingCents: spending,
		onTheWayCents: onTheWay,
		savingsLeftCents: path.savingsLeftCents,
		savingsShortCents: path.savingsShortCents,
		expectedCents: current + onTheWay + path.savingsLeftCents,
		byTargetCents: open && g.targetDay ? balanceOn(c, g.targetDay) : null,
		lastIncomingDay:
			incoming
				.map((e) => e.day)
				.sort()
				.pop() ?? null,
	};
}
