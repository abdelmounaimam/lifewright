// The Today screen: safe to spend, three stars, at most three nudges, the next 7 days, freshness.

import { addDays } from "@lifewright/app/dates";

import { isDerivedPocket } from "#/bank/pockets";
import { isWritten } from "#/bank/written";

import type { Day, Metric, StatusLevel, TodayView } from "../contract";
import { lastWordOn } from "./balance";
import {
	asksToSetAside,
	emergencyMonths,
	essentialMonthly,
	monthTotal,
	notWrittenIn,
} from "./budget";
import { closingNetWorth, pastMonths } from "./close";
import type { Ctx } from "./context";
import { debtView } from "./debt";
import { goalStatuses } from "./goals";
import { leftOut } from "./left-out";
import { monthNumbers } from "./month-view";
import { allNudges, pickForToday } from "./nudges";
import { payInDoubt, payToAsk } from "./nudges/pay";
import {
	isShort,
	firstLevelTarget,
	flexiblePace,
	pendingExpected,
	safeToSpend,
	upcoming,
} from "./safe-to-spend";
import {
	datedAs,
	datedCharges,
	lastsUntil,
	sourceOf,
	toLeaveNow,
} from "./written";

const STALE_MS = 12 * 3_600_000;

/** Without a bank: what was written, what the plan keeps, and the loan they told. */
function writtenStars(c: Ctx): Metric[] {
	const m = c.current;
	const t = c.ledger.monthUpTo(m, c.s.today);
	const spent = t.spend + t.exceptionalOut;
	const { savingsTargetCents: target } = c.plan(m.key);
	const { count } = writtenIn(c);
	const unsaid = Math.max(0, notWrittenIn(c, m));
	const asks = asksToSetAside(c, m);
	const spentStar: Metric = {
		id: "spent_written",
		label: "Spent this month",
		valueCents: spent,
		display: c.say.whole(spent),
		status: "neutral",
		detail: unsaid
			? `${c.say.money(unsaid)} of it is not written down: your balances show it.`
			: count
				? `What you wrote since ${c.say.dayAround(m.start, c.s.today)}. What is not written shows once you say your balance.`
				: "Nothing is written yet this month.",
	};
	if (c.irregular) {
		const lasts = lastsStar(c);
		return lasts ? [spentStar, lasts] : [spentStar];
	}
	return [
		spentStar,
		{
			id: "to_set_aside",
			label: "To set aside",
			valueCents: asks ? target : 0,
			display: c.say.whole(asks ? target : 0),
			status: "neutral",
			detail: asks
				? `What your plan keeps each month${t.saved > 0 ? `, ${c.say.money(t.saved)} written so far` : ""}.`
				: `Nothing yet: your plan starts ${c.byPay ? "with your next pay" : "next month"}.`,
		},
	];
}

/** Until when the money there lasts, for who waits for no pay. */
function lastsStar(c: Ctx): Metric | null {
	const day = lastsFor(c);
	if (day === undefined) return null;
	const costs = pendingExpected(c, "0000-01-01", "9999-12-31")
		.filter((e) => e.direction === "out")
		.reduce((t, e) => t + e.amountCents, 0);
	return {
		id: "lasts_until",
		label: "Lasts until",
		display:
			c.balances.mainNow() < 0
				? "Below zero"
				: day
					? c.say.dayAround(day, c.s.today)
					: "More than 5 years",
		status: "neutral",
		detail: `What is on your account, at what your plan has for a month${costs ? `, with ${c.say.money(costs)} taken out for what you said is to come` : ""}. An estimate, with nothing more coming in.`,
	};
}

/** undefined: they have a pay, or nothing says what they live on. */
function lastsFor(c: Ctx): Day | null | undefined {
	if (!c.irregular || c.needsBalance || flexiblePace(c) <= 0) return undefined;
	return lastsUntil(c);
}

/** The lines of the month that came from no bank. */
function writtenIn(c: Ctx): TodayView["written"] {
	const days = c.ledger
		.month(c.current)
		.entries.filter((e) => e.tx && isWritten(e.tx))
		.map((e) => e.day)
		.sort();
	return {
		count: days.length,
		lastDay: days.at(-1) ?? null,
		lastWord: c.written ? lastWordOn(c.s) : null,
		never: !c.s.transactions.some(isWritten),
		today: c.s.transactions
			.filter((t) => isWritten(t) && t.bookingDate === c.s.today)
			.map((t) => ({
				id: t.id,
				merchant: t.merchant,
				description: t.description,
				amountCents: t.amountCents,
				bookingDate: t.bookingDate,
				category: t.category,
			})),
	};
}

/** What is still owed on the loan; null without one, or once it is paid back. */
function debtStar(c: Ctx): Metric | null {
	const debt = debtView(c);
	if (!debt || debt.leftCents <= 0) return null;
	const firstPlan = [...c.s.settings.loan.plan].map((p) => p.month).sort()[0];
	return {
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
	};
}

export function stars(c: Ctx): Metric[] {
	const owed = debtStar(c);
	if (c.written) return owed ? [...writtenStars(c), owed] : writtenStars(c);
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
	if (owed) return [rate, emergency, owed];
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

/** What the sheet that says the balance again starts from. */
function balanceSheet(c: Ctx): TodayView["balance"] {
	const { cents, from, said, kept } = toLeaveNow(c);
	return {
		thereCents: c.balances.mainNow(),
		toLeaveCents: cents,
		toLeaveFrom: from,
		toLeaveSaid: said,
		kept: kept.map((d) => datedAs(c, d)),
		dated: datedCharges(c).map((d) => datedAs(c, d)),
		payDay: c.irregular ? null : payToAsk(c),
		payInDoubt: payInDoubt(c) !== null,
	};
}

export function todayView(c: Ctx): TodayView {
	const s = c.s;
	const sts = safeToSpend(c);
	const source = sourceOf(s);
	const { over } = monthTotal(c, c.current);
	const lasts = lastsFor(c);
	// no bank and no balance: there is no figure, not a zero
	const { needsBalance } = c;
	const stale =
		source !== "written" &&
		(!s.lastSyncAt || Date.parse(s.now) - Date.parse(s.lastSyncAt) > STALE_MS);
	return {
		month: c.current.key,
		monthStart: c.current.start,
		nextPayday: sts.nextPayday,
		pay: {
			opensMonth: c.byPay,
			next: c.cal.nextPay,
			...(!c.byPay && c.written && c.cal.nextPay && { toPay: true as const }),
			// on the plan of a month, it is the month that ends
			...(c.about &&
				addDays(c.about, 1) === sts.nextPayday && { about: c.about }),
		},
		daysLeft: sts.daysLeft,
		safeToSpend: needsBalance
			? {
					periodCents: 0,
					perDayCents: 0,
					weekCents: 0,
					weekEnd: sts.safe.weekEnd,
					paceCents: 0,
					status: "neutral",
					overPlanCents: 0,
					breakdown: [],
					short: false,
				}
			: {
					...sts.safe,
					// money beyond the plan can be left while the month is over it: true, never "in rhythm"
					status:
						over && sts.safe.status === "good" ? "watch" : sts.safe.status,
					overPlanCents: over,
					short: isShort(sts),
				},
		...(c.written && { balance: balanceSheet(c) }),
		...(lasts !== undefined && { lastsUntil: lasts }),
		stars: needsBalance ? [] : stars(c),
		nudges: pickForToday(allNudges(c)),
		upcoming: upcoming(c),
		freshness: { lastSyncAt: s.lastSyncAt, consent: s.consent, stale },
		isDemo: source === "demo",
		source,
		needsBalance,
		written: writtenIn(c),
		told: {
			payCents: c.plan(c.current.key).expectedNetCents,
			homeCents:
				c.plan(c.current.key).lines.find((l) => l.envelope === "housing")
					?.amountCents ?? 0,
			livingCents: c.irregular
				? c.plan(c.current.key).lines.reduce((t, l) => t + l.amountCents, 0)
				: 0,
			irregular: c.irregular,
			planned: c.irregular
				? flexiblePace(c) > 0
				: c.plan(c.current.key).expectedNetCents > 0,
		},
		leftOut: leftOut(s, c.current.start, s.today, true),
	};
}
