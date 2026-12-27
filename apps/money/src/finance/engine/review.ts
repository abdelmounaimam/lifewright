// The monthly review (5 minutes after payday) and the Sunday check-in.

import { addDays, weekOf } from "@lifewright/app/dates";

import type {
	EnvelopeId,
	EnvelopeStatus,
	MonthKey,
	ReviewView,
	StatusLevel,
	WeeklyCheckin,
} from "../contract";
import { ENVELOPE_BY_ID, envelopeKind } from "../envelopes";
import {
	donorsFor,
	emergencyMonths,
	envelopeStatuses,
	FLEXIBLE,
	notWrittenIn,
	PROVISIONS,
} from "./budget";
import {
	closingNetWorth,
	history,
	lifestyleCreep,
	monthLabel,
	monthVerdict,
	NO_SALARY,
	pastMonths,
} from "./close";
import type { Ctx } from "./context";
import { addMonths } from "./dates";
import { monthNumbers, needsReview, netOver, unallocated } from "./month-view";
import type { BudgetMonth } from "./months";
import { allNudges, pickForToday } from "./nudges";
import { safeToSpend, upcoming } from "./safe-to-spend";
import { round10 } from "./text";
import { round1 } from "./util";

const WORD: Record<StatusLevel, string> = {
	good: "Good month",
	watch: "Close to plan",
	alert: "Tight month",
	neutral: "Quiet month",
	info: "Close to plan",
};

/**
 * At most one decision for next month. A raise always names where the money comes from (another envelope
 * that stayed under plan by as much, two months in a row), and none is offered while the plan already
 * promises more than the salary.
 */
function suggestion(
	c: Ctx,
	m: BudgetMonth,
): {
	text: string;
	change: NonNullable<ReviewView["suggestedChange"]> | null;
} | null {
	const prev = c.cal.before(m.key, 1)[0];
	if (!prev) return null;
	const now = envelopeStatuses(c, m);
	const before = envelopeStatuses(c, prev);
	const row = (rows: EnvelopeStatus[], id: string) =>
		rows.find((r) => r.envelope === id);
	const candidates = FLEXIBLE.map((id) => {
		const a = row(now, id);
		const b = row(before, id);
		if (!a || !b || a.planCents <= 0) return null;
		const ok =
			a.spentCents > a.planCents * 1.15 && b.spentCents > b.planCents * 1.15;
		return ok
			? {
					id,
					a,
					// the average overrun, rounded up to 10: the raise
					inc: round10(
						(a.spentCents - a.planCents + (b.spentCents - b.planCents)) / 2,
						c.scale,
					),
				}
			: null;
	}).filter((x) => x !== null);
	const top = candidates.sort((x, y) => y.inc - x.inc)[0];
	if (!top) return null;
	const name = ENVELOPE_BY_ID[top.id].label;
	// the habit to change, in that envelope's own terms (an outing is not a purchase)
	const habit =
		top.id === "going_out"
			? "plan one outing less a week"
			: top.id === "groceries"
				? "plan the week's groceries in one run"
				: `park the non urgent purchases until ${c.nextTurn}`;
	// one figure per sentence (the review screen drops the name when the lesson already gave it)
	const keep = `${name} ran over two months running. Keep the plan at ${c.say.money(top.a.planCents)} and ${habit}`;
	const next = addMonths(m.key, 1);
	// advice only, no plan change to apply
	if (unallocated(c, next) < 0)
		return {
			text: `${keep}. The plan already promises more than the salary, so no envelope goes up before it is rebalanced.`,
			change: null,
		};
	// the same rule as the month's cover (never the family pot for an everyday envelope), and never a
	// provision: a pot left unused for a while is kept for when it is needed, not cut for good
	const donor = donorsFor(top.id)
		.filter((id) => !PROVISIONS.includes(id))
		.map((id) => ({ id, a: row(now, id), b: row(before, id) }))
		.find(
			(x) =>
				x.a &&
				x.b &&
				x.a.planCents - x.a.spentCents >= top.inc &&
				x.b.planCents - x.b.spentCents >= top.inc,
		);
	if (donor?.a) {
		// from next month, on next month's plan: the lines the change writes (the vouchers stay out of the line,
		// it is added to groceries on screen)
		const line = (id: EnvelopeId) =>
			c.plan(next).lines.find((l) => l.envelope === id)?.amountCents ?? 0;
		const donorName = ENVELOPE_BY_ID[donor.id].label;
		// one figure per sentence: the new amounts are in Edit plan, opened from the decision
		return {
			text: `Move ${c.say.money(top.inc)} a month from ${donorName} to ${name}. ${donorName} stayed under plan two months running.`,
			change: {
				fromMonth: next,
				envelope: top.id,
				amountCents: line(top.id) + top.inc,
				donor: donor.id,
				donorAmountCents: line(donor.id) - top.inc,
			},
		};
	}
	return {
		text: `${keep}.`,
		change: null,
	};
}

export function reviewView(c: Ctx, key?: MonthKey): ReviewView {
	const m = key ? c.cal.byKey(key) : (pastMonths(c, 1)[0] ?? c.current);
	const s = c.s;
	const n = monthNumbers(c, m);
	const t = c.ledger.month(m);
	const envs = envelopeStatuses(c, m);
	const end = m.end < s.today ? m.end : s.today;
	const em = c.balances.emergency(end);
	const emMonths = emergencyMonths(c, end);
	const label = monthLabel(c, m);
	const plan = c.plan(m.key);
	// one verdict for the month: the same as the close, the history and the trends
	const status = monthVerdict(c, m);
	const suggested = suggestion(c, m);
	const kept = n.income - n.spent;
	const word = label === NO_SALARY ? "Month without salary" : WORD[status];

	// "not spent" is income minus spending; what actually moved to the pockets and to the loan is a separate
	// fact, each against its target
	const vs = (cents: number, target: number) =>
		target > 0
			? `${c.say.money(cents)} of the ${c.say.money(target)} planned`
			: c.say.money(cents);
	const toLender = c.shown.loan
		? `, ${vs(t.debtRepaid, plan.debtTargetCents)} to ${c.loan}`
		: "";
	const moved = `Moved: ${vs(t.saved, plan.savingsTargetCents)} to savings${toLender}.`;
	// without a bank: what was written of the month, no fund and nothing to judge
	const unsaid = Math.max(0, notWrittenIn(c, m));
	const wrote = `Written in ${c.say.monthName(m.key)}: ${c.say.money(n.spent - unsaid)} spent, for ${c.say.money(n.income)} that came in.${unsaid ? ` Your balances show ${c.say.money(unsaid)} more that is not written down.` : ""}`;
	const sentence = c.written
		? wrote
		: (kept >= 0
				? `${word}: ${c.say.money(kept)} not spent (${c.say.pct(n.rate)} of income), emergency fund at ${c.say.months(emMonths)}.`
				: `${word}: spending passed income by ${c.say.money(-kept)}, emergency fund at ${c.say.months(emMonths)}.`) +
			` ${moved}`;
	const hourly = s.settings.hourlyRateCents;
	const questions = envs
		.filter((e) => envelopeKind(e.envelope) === "flexible")
		.map((e) => ({
			envelope: e.envelope,
			label: e.label,
			planCents: e.planCents,
			spentCents: e.spentCents,
			hours: hourly > 0 ? round1(e.spentCents / hourly) : 0,
			answer:
				s.reviewAnswers.find(
					(a) => a.month === m.key && a.envelope === e.envelope,
				)?.worthIt ?? null,
		}));
	const flex = envs.filter((e) => FLEXIBLE.includes(e.envelope));
	let win: string | null = null;
	if (c.written)
		win =
			t.debtRepaid > 0
				? `${c.say.money(t.debtRepaid)} repaid to ${c.loan}.`
				: null;
	else if (flex.length && flex.every((e) => e.spentCents <= e.planCents))
		win = "Every flexible envelope held.";
	else if (plan.savingsTargetCents > 0 && t.saved >= plan.savingsTargetCents)
		win = `${c.say.money(t.saved)} moved to savings, on plan.`;
	else if (t.debtRepaid > 0)
		win = `${c.say.money(t.debtRepaid)} repaid to ${c.loan}.`;
	else {
		const best = flex
			.map((e) => ({ e, under: e.planCents - e.spentCents }))
			.filter((x) => x.under > 0)
			.sort((a, b) => b.under - a.under)[0];
		if (best)
			win = `${best.e.label} came in ${c.say.money(best.under)} under plan.`;
	}
	// cash and uncategorised are data quality, not a lesson
	const worst = envs
		.filter((e) => e.kind !== "watch" && netOver(c, m, e) > 0)
		.sort((a, b) => netOver(c, m, b) - netOver(c, m, a))[0];
	let lesson: string | null = null;
	const lessonUntrusted: string[] = [];
	if (worst) {
		const top = t.entries
			.filter((e) => e.envelope === worst.envelope && e.spend > 0 && e.tx)
			.reduce(
				(acc, e) =>
					acc.set(
						e.tx?.merchant ?? "",
						(acc.get(e.tx?.merchant ?? "") ?? 0) + e.spend,
					),
				new Map<string, number>(),
			);
		const merchant = [...top.entries()].sort((a, b) => b[1] - a[1])[0];
		if (merchant) lessonUntrusted.push(merchant[0]);
		// the same figures as the envelope rows: over its plan, then what is left once Unexpected covered part
		const net = netOver(c, m, worst);
		const over =
			worst.spentCents -
			(worst.kind === "provision" ? worst.availableCents : worst.planCents);
		// one figure: the overrun against its plan (what the cover took is on the Month screen)
		lesson = `${worst.label} ran ${c.say.money(Math.max(over, net))} over${merchant ? `, mostly ${merchant[0]}` : ""}.`;
	} else {
		const creep = lifestyleCreep(c);
		if (creep && creep.status !== "good")
			lesson = `Flexible spending ran ${c.say.pct(creep.drift)} above plan over the last 3 months.`;
	}
	const toConfirm = t.entries
		.filter((e) => e.tx && needsReview(e.tx))
		.map((e) => e.tx)
		.filter((x) => x !== null)
		.sort((a, b) => b.bookingDate.localeCompare(a.bookingDate))
		.slice(0, 10);
	const hist = history(c, 12);
	// the month in a few lines to paste in a journal, always in whole units
	const say = c.say;
	const of = (cents: number, target: number) =>
		target > 0
			? `${say.whole(cents)} of ${say.whole(target)} planned`
			: say.whole(cents);
	const keptLine =
		kept >= 0
			? `${say.whole(kept)} of the income kept (${say.pct(n.rate)})`
			: `spending ${say.whole(-kept)} above the income`;
	const worstLine = worst
		? ` Furthest over plan: ${worst.label}, ${say.whole(worst.spentCents)} for ${say.whole(worst.kind === "provision" ? worst.availableCents : worst.planCents)} planned.`
		: c.written
			? ""
			: " Every envelope held.";
	const exceptional =
		t.exceptionalIn > 0
			? ` Exceptional income counted apart: ${say.whole(t.exceptionalIn)}.`
			: "";
	const [repaid, owed] = c.shown.loan
		? [
				`, ${of(t.debtRepaid, plan.debtTargetCents)} to ${c.loan}`,
				`, ${say.whole(c.balances.debtLeft(end))} left to repay ${c.loan}`,
			]
		: ["", ""];
	const progressLine =
		`## ${say.shortDay(addDays(m.end, 1))} ${addDays(m.end, 1).slice(0, 4)}: review of ${say.monthName(m.key)}\n\n` +
		(c.written
			? `${wrote} Moved: ${of(t.saved, plan.savingsTargetCents)} to savings${repaid}${owed}.`
			: `${word}: ${keptLine}. Moved: ${of(t.saved, plan.savingsTargetCents)} to savings${repaid}. ` +
				`Emergency fund at ${say.whole(em)} (${say.months(emMonths)})${owed}, net worth ${say.signedWhole(closingNetWorth(c, m))}.`) +
		worstLine +
		exceptional;
	return {
		month: m.key,
		// the pay they told is not something they wrote
		byPay: c.byPay,
		unwritten: c.written && !t.entries.some((e) => e.tx || e.manual),
		verdict: { status, sentence },
		questions,
		win,
		lesson,
		lessonUntrusted: [...new Set(lessonUntrusted)],
		suggestedDecision: suggested?.text ?? null,
		suggestedChange: suggested?.change ?? null,
		toConfirm,
		progressLine,
		history: hist,
		successCount: {
			good: hist.filter((h) => h.verdict === "good").length,
			total: hist.length,
		},
	};
}

export function weeklyCheckin(c: Ctx): WeeklyCheckin {
	const s = c.s;
	// the last day of a week looks at the one that comes
	const weekStart = weekOf(addDays(s.today, 1), s.weekStartsOn);
	const sts = safeToSpend(c);
	const lwStart = addDays(weekStart, -7);
	const lwEnd =
		addDays(weekStart, -1) < s.today ? addDays(weekStart, -1) : s.today;
	const lastWeek = c.ledger
		.range(lwStart, lwEnd)
		.entries.filter(
			(e) => e.envelope && envelopeKind(e.envelope) === "flexible",
		)
		.reduce((t, e) => t + e.spend, 0);
	const m = c.current;
	return {
		weekStart,
		safePerDayCents: sts.safe.perDayCents,
		lastWeekSpentCents: lastWeek,
		lastWeekPaceCents: sts.safe.paceCents * 7,
		upcoming: upcoming(c, weekStart, addDays(weekStart, 6)),
		toReview: c.ledger.month(m).entries.filter((e) => e.tx && needsReview(e.tx))
			.length,
		nudge: pickForToday(allNudges(c))[0] ?? null,
	};
}
