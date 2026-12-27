// Safe to spend without a bank: what is on the account as they told it, on its lowest day to come (keptFor),
// less what the plan sets aside as far as that goes. A plan, or a guess, never makes anybody short: only what they
// told can.

import { addDays, daysBetween } from "@lifewright/app/dates";

import type { Cents, StatusLevel } from "../contract";
import { asksToSetAside, envelopeStatuses } from "./budget";
import type { Ctx } from "./context";
import {
	flexibleLeft,
	flexiblePace,
	RESERVED,
	type SafeToSpend,
	spread,
	unallocatedExceptional,
} from "./safe-to-spend";
import { ratio } from "./util";
import {
	balanceLines,
	daysAway,
	keptFor,
	lastsTo,
	type Part,
	payAwaited,
	payOfUnknownDay,
	planLeft,
	toLeaveUnknown,
	usualADay,
} from "./written";

/** The pay of the month is not there yet, and no day says when it will be: it is late, or its day is not known.
 * Nothing is set aside out of a pay that did not come. */
function awaited(c: Ctx): boolean {
	if (c.byPay) return payAwaited(c) !== null;
	const last = payOfUnknownDay(c);
	return !c.irregular && !c.cal.nextPay && !(last && last >= c.current.start);
}

export function safeWithoutBank(c: Ctx): SafeToSpend {
	const m = c.current;
	const { today } = c.s;
	const nextPayday = addDays(lastsTo(c) ?? m.end, 1);
	const daysLeft = Math.max(1, daysBetween(today, nextPayday));
	const waiting = awaited(c);
	const asks = asksToSetAside(c, m) && !waiting;
	const kept = keptFor(c);

	// days without a word cost what the plan has for them, until a balance says what they cost
	const away = daysAway(c);
	const usual = Math.round(usualADay(c, m) * away);
	const there = kept.short ? 0 : Math.max(0, kept.low - usual);

	// what they brought back from savings is on the account they told: it was meant to be spent
	const saved = Math.max(0, c.ledger.monthUpTo(m, today).saved);
	const envs = envelopeStatuses(c, m);
	const pots = RESERVED.reduce((sum, id) => {
		const e = envs.find((x) => x.envelope === id);
		if (!e) return sum;
		const pot = asks ? e.availableCents : e.availableCents - e.planCents;
		return sum + Math.max(0, pot - e.spentCents);
	}, 0);
	const wanted: [string, Cents][] = [
		[
			"To set aside, in the plan",
			asks ? Math.max(0, c.plan(m.key).savingsTargetCents - saved) : 0,
		],
		["Kept for family, the unexpected and giving, in the plan", pots],
		[
			"Exceptional income to move to the pockets",
			asks && !c.irregular ? unallocatedExceptional(c) : 0,
		],
	];
	// the pays of the month pay for the plan too: it takes from what is there only what they do not cover
	const asked = wanted.reduce((t, [, x]) => t + x, 0);
	let room = kept.short
		? 0
		: Math.min(there, Math.max(0, there - (kept.atEnd - usual - asked)));
	const aside = wanted.map(([label, x]): Part => {
		const amountCents = Math.min(x, room);
		room -= amountCents;
		return { label, amountCents };
	});
	const free =
		(kept.short ? kept.low : there) -
		aside.reduce((t, l) => t + l.amountCents, 0);

	// what is there is not one month's money: the plan of the month limits it
	const month = Math.max(
		0,
		planLeft(c) -
			Math.round(
				usualADay(c, m) * Math.min(away, daysBetween(m.start, today) + 1),
			),
	);
	const pace = flexiblePace(c);
	const period = c.irregular && pace > 0 ? Math.min(free, month) : free;
	const breakdown: Part[] = [
		...balanceLines(c),
		...kept.lines.map((l) => ({ ...l, amountCents: -l.amountCents })),
		{
			label: `Usual spending of the ${away} days not written (estimate)`,
			amountCents: kept.short ? 0 : -Math.min(usual, kept.low),
		},
		...aside.map((l) => ({ ...l, amountCents: -l.amountCents })),
		{ label: "For the months after, on your plan", amountCents: period - free },
	];
	const said = spread(c, period, daysLeft);
	let status: StatusLevel = "good";
	if (period < 0) status = "alert";
	// the month they start in is not measured against a plan it did not follow, nor one with no pay yet
	else if (!asks && !c.irregular) status = period > 0 ? "good" : "watch";
	else if (pace > 0) {
		const r = ratio(said.perDayCents, pace);
		status = r >= 1 ? "good" : r >= 0.7 ? "watch" : "alert";
	}
	const [savings = 0, provisions = 0, exceptional = 0] = aside.map(
		(l) => l.amountCents,
	);
	const none = { firstLevel: 0, loan: 0, safety: 0, kept: exceptional };
	return {
		safe: {
			...said,
			paceCents: pace,
			status,
			breakdown: breakdown.filter((b, i) => b.amountCents !== 0 || i === 0),
			...((away || kept.gone) && { estimate: true }),
			...(away && { daysAway: away }),
			...(kept.supposed && toLeaveUnknown(c) && { chargesGuessed: true }),
		},
		daysLeft,
		nextPayday,
		// short here is a fact, with a pay on its way or not
		salaryPending: false,
		keeps: asks && !kept.short ? RESERVED : [],
		free,
		parts: {
			main: c.balances.mainNow(),
			there,
			salary: 0,
			expectedIn: 0,
			fixed: kept.lines.reduce((t, l) => t + l.amountCents, 0),
			savings,
			debt: 0,
			provisions,
			oneOffs: 0,
			exceptional,
			toEmergency: 0,
			buffer: 0,
			flexibleLeft: flexibleLeft(c),
		},
		routing: {
			firstLevelGap: 0,
			loanBeyondPlan: 0,
			safetyGap: 0,
			exceptional: none,
			leftover: { firstLevel: 0, safety: 0 },
		},
	};
}
