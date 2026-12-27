// Safe to spend: main balance minus everything already promised before the next payday.

import { addDays, daysBetween, weekOf } from "@lifewright/app/dates";

import type {
	Cents,
	Day,
	EnvelopeId,
	ExpectedEvent,
	Goal,
	StatusLevel,
	TodayView,
	UpcomingCharge,
} from "../contract";
import { envelopeKind } from "../envelopes";
import {
	envelopeStatuses,
	FLEXIBLE,
	type MoveContext,
	provisionCarry,
	RESERVED_POTS,
} from "./budget";
import type { Ctx } from "./context";
import type { BudgetMonth } from "./months";
import { dueBetween } from "./recurring";
import { safeWithoutBank } from "./safe-written";
import { ratio } from "./util";
import { dueWithin, planLeft } from "./written";

/** The pots safe to spend keeps whole (its "provisions and giving" line): money taken from them is
 * already outside safe to spend. Defined with the move rule (budget.ts), which they also follow. */
export const RESERVED: readonly EnvelopeId[] = RESERVED_POTS;

/**
 * Where money beyond the month's plan goes (exceptional income, cash left from earlier months), in priority
 * order: the first level, then the loan's scheduled repayment beyond the plan's debt line, then the safety
 * fund once it is active. Whatever exceptional income is left after the three stays aside for the next goal.
 */
export interface Routing {
	/** gaps after the savings transfer still to make */
	firstLevelGap: Cents;
	loanBeyondPlan: Cents;
	safetyGap: Cents;
	exceptional: { firstLevel: Cents; loan: Cents; safety: Cents; kept: Cents };
	leftover: { firstLevel: Cents; safety: Cents };
}

export interface SafeToSpend {
	safe: Omit<TodayView["safeToSpend"], "overPlanCents">;
	daysLeft: number;
	nextPayday: Day;
	/** no pay to come: what the plan still has for the days left of the month */
	planCents?: Cents;
	/** the salary of this month has not landed yet (expected month, no payday): never an R3 alert */
	salaryPending: boolean;
	/** the pots it keeps outside: all of RESERVED, or none in the month somebody without a bank starts in */
	keeps: readonly EnvelopeId[];
	/** what no charge, pot or one-off told waits for, before the plan of the month limits it */
	free: Cents;
	/** remaining per item, for nudges and can-I-afford */
	parts: Record<
		| "main"
		/** on the account, less (without a bank) what leaves it and no pay to come covers: the pots are
		 * promised out of it */
		| "there"
		| "salary"
		| "expectedIn"
		| "fixed"
		| "savings"
		| "debt"
		| "provisions"
		| "oneOffs"
		| "exceptional"
		| "toEmergency"
		| "buffer"
		| "flexibleLeft",
		Cents
	>;
	routing: Routing;
}

/** Expected one-offs dated from `from` to `to` not matched to a transaction yet. */
export function pendingExpected(c: Ctx, from: Day, to: Day): ExpectedEvent[] {
	const matched = new Set(
		[...c.ledger.matches.values()].map((m) => m.event.id),
	);
	return c.s.expected.filter(
		(e) => !matched.has(e.id) && !e.matchedTxId && e.day >= from && e.day <= to,
	);
}

/**
 * Expected one-offs whose date has passed with no transaction matched (a late payment still matches up
 * to LATE_MATCH_DAYS after the date): an expense is still owed, so safe to spend keeps counting it (an
 * earlier month's too) until it is matched or deleted; an income did not arrive, so nothing counts it.
 * Both get the R5 nudge ("paid? still due?").
 */
export function overdueExpected(c: Ctx): ExpectedEvent[] {
	return pendingExpected(c, "0000-01-01", addDays(c.s.today, -1));
}

/** The first emergency level (the first level): the lowest target among the emergency goals. */
export function firstLevelGoal(c: Ctx): Goal | null {
	return (
		c.s.goals
			.filter((g) => g.kind === "emergency" && !g.archived)
			.sort((a, b) => a.targetCents - b.targetCents)[0] ?? null
	);
}

export function firstLevelTarget(c: Ctx): Cents {
	return (
		firstLevelGoal(c)?.targetCents ??
		c.s.settings.emergencyLevels[0]?.cents ??
		0
	);
}

/**
 * The next emergency level (the safety fund), once its start date has come, or by `until` for a
 * projection that runs past it (the caller then applies it only from `activeFrom`).
 */
export function safetyGoal(c: Ctx, until?: Day): Goal | null {
	const first = firstLevelGoal(c);
	const today = until ?? c.s.today;
	return (
		c.s.goals
			.filter(
				(g) =>
					g.kind === "emergency" &&
					!g.archived &&
					g.id !== first?.id &&
					(!g.activeFrom || g.activeFrom <= today) &&
					g.targetCents > (first?.targetCents ?? 0),
			)
			.sort((a, b) => a.targetCents - b.targetCents)[0] ?? null
	);
}

/** What the loan's schedule asks in total up to and including `key`. */
export function loanScheduledThrough(c: Ctx, key: string): Cents {
	return c.s.settings.loan.plan
		.filter((p) => p.month <= key)
		.reduce((t, p) => t + p.amountCents, 0);
}

/**
 * The repayment to reserve this month: the plan's debt line still to pay, or what the loan's schedule
 * asks by the end of this month (late payments included) when that is more, never more than what is owed.
 */
export function loanReserve(c: Ctx): { reserve: Cents; beyondPlan: Cents } {
	return c.cached("loanReserve", () => {
		// without a bank it is one of the charges of the account to come (written.ts)
		if (c.written) return { reserve: 0, beyondPlan: 0 };
		const m = c.current;
		const today = c.s.today;
		const t = c.ledger.monthUpTo(m, today);
		const left = c.balances.debtLeft(today);
		const planLine = Math.min(
			left,
			Math.max(0, c.plan(m.key).debtTargetCents - t.debtRepaid),
		);
		const b = c.s.settings.loan;
		const plannedLeft = Math.max(
			0,
			b.initialCents - loanScheduledThrough(c, m.key),
		);
		const behind = Math.max(0, left - plannedLeft);
		const reserve = Math.min(left, Math.max(planLine, behind));
		return { reserve, beyondPlan: reserve - planLine };
	});
}

/** The flexible envelopes' plan still to spend from the main account this month (meal vouchers apart). */
export function flexibleLeft(c: Ctx): Cents {
	const m = c.current;
	const plan = c.plan(m.key);
	const t = c.ledger.monthUpTo(m, c.s.today);
	return FLEXIBLE.reduce((sum, env) => {
		const line = plan.lines.find((l) => l.envelope === env)?.amountCents ?? 0;
		return sum + Math.max(0, line - (t.byEnvelope.get(env) ?? 0));
	}, 0);
}

/**
 * What the month's plan promises beyond the expected pay (lines, savings and debt targets above the net:
 * month-view's unallocated below zero). A plan that does so on purpose is funded by the month's exceptional
 * income (leave paid out pays the lines the pay does not), so that part of it is already
 * spent by the plan and never asked again for the pockets.
 */
export function planOverCommitment(c: Ctx, key = c.current.key): Cents {
	if (c.irregular) return 0;
	const plan = c.plan(key);
	const lines = plan.lines.reduce((t, l) => t + l.amountCents, 0);
	return Math.max(
		0,
		lines +
			plan.savingsTargetCents +
			plan.debtTargetCents -
			plan.expectedNetCents,
	);
}

/**
 * Exceptional income of the current month (paid leave, profit share) and where it stands (E4): `landed`,
 * the part the plan's own over-commitment takes first (`plan`), and of the rest, what is not moved to the
 * pockets yet (`left`: what went to the pockets beyond the month's planned transfer is set aside already).
 * `planLeft` is the over-commitment the landed income did not cover: income still expected with the pay
 * covers it first.
 */
export function exceptionalSplit(c: Ctx): {
	landed: Cents;
	plan: Cents;
	planLeft: Cents;
	left: Cents;
} {
	return c.cached("exceptionalSplit", () => {
		const m = c.current;
		const t = c.ledger.monthUpTo(m, c.s.today);
		const landed = t.entries
			.filter((e) => !e.interest && e.exceptionalIn > 0)
			.reduce((sum, e) => sum + e.exceptionalIn, 0);
		const over = planOverCommitment(c, m.key);
		const plan = Math.min(landed, over);
		const extraSaved = Math.max(0, t.saved - c.plan(m.key).savingsTargetCents);
		return {
			landed,
			plan,
			planLeft: over - plan,
			left: Math.max(0, landed - plan - extraSaved),
		};
	});
}

/** Exceptional income of the current month still to move to the pockets (exceptionalSplit's `left`). */
export function unallocatedExceptional(c: Ctx): Cents {
	return exceptionalSplit(c).left;
}

export function flexiblePace(c: Ctx): Cents {
	const m = c.current;
	const plan = c.plan(m.key);
	const flex = plan.lines
		.filter((l) => envelopeKind(l.envelope) === "flexible")
		.reduce((t, l) => t + l.amountCents, 0);
	return Math.round(flex / (daysBetween(m.start, m.end) + 1));
}

/**
 * Is the current month short? Safe to spend below zero while the month's pay is not awaited: with the pay
 * still to land the balance is not the month's yet, so nothing is short (R3 stays quiet, no shortfall
 * advice to point to). The one definition for R3, emergencyPath, can I afford it and the move rule
 * (moveContext, the server's moveBudget).
 */
export function isShort(
	sts: Pick<SafeToSpend, "salaryPending" | "safe">,
): boolean {
	return sts.safe.periodCents < 0 && !sts.salaryPending;
}

/** isShort read from Today's safe to spend (the server's move rule, through the engine it is given); a
 * view without the field (an older stub) is short below zero. */
export function shortOf(
	s: Pick<TodayView["safeToSpend"], "short" | "periodCents">,
): boolean {
	return s.short ?? s.periodCents < 0;
}

/** What the move rule needs to know about month `m` (mayMove): short while it is the current month and
 * the month is short (isShort); any other month is never short. One reading for the Month view, the
 * nudges and the server. */
export function moveContext(
	c: Ctx,
	m: Pick<BudgetMonth, "key"> = c.current,
): MoveContext {
	const short = m.key === c.current.key && isShort(safeToSpend(c));
	return short
		? { short, card: shortfallCardShown(c), turn: c.turn }
		: { short };
}

/** The gap band R3's key carries: the shortfall rounded to 50, so a card that was dismissed comes back once
 * the gap changes by about that much. */
const SHORTFALL_BAND = 5_000;

/** The key of the shortfall nudge (R3) for the month as it stands, null when the month is not short. */
export function shortfallKey(c: Ctx): string | null {
	const sts = safeToSpend(c);
	if (!isShort(sts)) return null;
	const step = SHORTFALL_BAND * c.scale;
	const band = Math.round(-sts.safe.periodCents / step) * step;
	return `R3:${c.current.key}:${band}`;
}

/**
 * Today shows the shortfall card: the month is short (R3 is made exactly then) and it was not dismissed
 * it at this gap. R3 is an urgent alert from the first rule, so it always sorts first among Today's
 * nudges and the cap never hides it. The nudges and the move rule's sentences point to "the shortfall
 * card" only then.
 */
export function shortfallCardShown(c: Ctx): boolean {
	const key = shortfallKey(c);
	return (
		key !== null && !c.s.nudgeLog.some((l) => l.key === key && l.dismissedAt)
	);
}

/** The last day of the week they are in, which starts on the day their profile says. */
export const lastOfWeek = (c: Ctx): Day =>
	addDays(weekOf(c.s.today, c.s.weekStartsOn), 6);

/** An amount over the days that are left, and over the ones of this week. */
export function spread(
	c: Ctx,
	periodCents: Cents,
	daysLeft: number,
	/** the days a week of it can count: a month of the plan that ends in the week does not cut it short */
	lasts = daysLeft,
) {
	const perDayCents = Math.round(periodCents / daysLeft);
	const weekEnd = lastOfWeek(c);
	const inWeek = Math.min(lasts, daysBetween(c.s.today, weekEnd) + 1);
	return {
		periodCents,
		perDayCents,
		weekCents:
			periodCents < 0
				? periodCents
				: inWeek > daysLeft
					? perDayCents * inWeek
					: Math.min(perDayCents * inWeek, periodCents),
		weekEnd,
	};
}

export function safeToSpend(c: Ctx): SafeToSpend {
	return c.cached("sts", () => {
		if (c.written) return safeWithoutBank(c);
		const s = c.s;
		const m = c.current;
		const today = s.today;
		const plan = c.plan(m.key);
		const t = c.ledger.monthUpTo(m, today);
		const nextPayday = addDays(m.end, 1);
		const daysLeft = Math.max(1, daysBetween(today, nextPayday));
		const salaryPending =
			c.byPay && !m.payday && m.expected && c.cal.paydays.length > 0;

		const main = c.balances.mainNow();
		const salaryLine = salaryPending && today <= addDays(m.start, 5);
		// several pays a month: the balance has the ones that landed, the others are still to come
		const salary = salaryLine
			? plan.expectedNetCents
			: (c.ledger.payOf(m)?.expected ?? 0);
		// while the pay is awaited, what is due with it this month (paid leave in the last pay) counts too
		const incoming = salaryLine
			? pendingExpected(c, m.start, m.end).filter((e) => e.direction === "in")
			: [];
		const expectedIn = incoming.reduce((sum, e) => sum + e.amountCents, 0);
		const savings = Math.max(0, plan.savingsTargetCents - t.saved);
		// provisions keep their whole pot (carry-over included): it sits in the main account
		const envs = envelopeStatuses(c, m);
		const provisions = RESERVED.reduce((sum, id) => {
			const e = envs.find((x) => x.envelope === id);
			return e ? sum + Math.max(0, e.availableCents - e.spentCents) : sum;
		}, 0);
		// this month's expected expenses, and the overdue ones of earlier months still owed (overdueExpected);
		// when no pay is to come, every one they told: nothing else will pay it
		const outs = pendingExpected(
			c,
			"0000-01-01",
			c.irregular ? "9999-12-31" : m.end,
		).filter((e) => e.direction === "out");
		const late = outs.filter((e) => e.day < today);
		const due = outs.filter((e) => e.day >= today);
		const oneOffs = outs.reduce((sum, e) => sum + e.amountCents, 0);
		const { reserve: debt, beyondPlan } = loanReserve(c);
		const fixed = dueBetween(c.recurring, m.start, today, m.end)
			.filter(
				(x) => x.item.envelope && envelopeKind(x.item.envelope) === "fixed",
			)
			.reduce((sum, x) => sum + x.cents, 0);
		// exceptional income goes to the pockets (E4), the part still in the main account and the part
		// counted above as expected; the plan's over-commitment the landed part did not cover takes it first
		const exceptionalIn = !c.irregular
			? unallocatedExceptional(c) +
				Math.max(
					0,
					incoming
						.filter((e) => e.exceptional)
						.reduce((sum, e) => sum + e.amountCents, 0) -
						exceptionalSplit(c).planLeft,
				)
			: 0;
		const buffer = s.settings.bufferCents;

		// priority order for money beyond the plan: first level, loan's schedule, safety fund
		const target = firstLevelTarget(c);
		const emergency = c.balances.emergency(today);
		const pocket = c.s.accounts.some((a) => a.role === "emergency");
		const firstLevelGap = pocket
			? Math.max(0, target - emergency - savings)
			: 0;
		const safety = safetyGoal(c);
		const safetyGap =
			pocket && safety
				? Math.max(
						0,
						safety.targetCents - Math.max(target, emergency + savings),
					)
				: 0;
		let e = exceptionalIn;
		const take = (gap: Cents) => {
			const x = Math.max(0, Math.min(e, gap));
			e -= x;
			return x;
		};
		const exc = {
			firstLevel: take(firstLevelGap),
			loan: take(beyondPlan),
			safety: take(safetyGap),
			kept: 0,
		};
		exc.kept = e;
		// the loan's part is already in the repayment line
		const exceptional = exceptionalIn - exc.loan;

		const spendingPockets = c.balances.spendingPocketsNow();
		const breakdown: { label: string; amountCents: Cents }[] = [
			{
				label: "Main account balance (after pending)",
				amountCents: main - spendingPockets,
			},
		];
		if (spendingPockets)
			breakdown.push({
				label: "Spending pockets (bills paid from the main account)",
				amountCents: spendingPockets,
			});
		if (salary)
			breakdown.push({ label: "Salary expected", amountCents: salary });
		if (expectedIn)
			breakdown.push({
				label: `Expected with the pay: ${incoming.map((e) => e.label).join(", ")}`,
				amountCents: expectedIn,
			});
		breakdown.push(
			{ label: "Fixed charges still to come", amountCents: -fixed },
			{ label: "Savings transfer still to make", amountCents: -savings },
			{
				label: beyondPlan
					? `Repayment to ${c.loan} still to make (the schedule)`
					: `Repayment to ${c.loan} still to make`,
				amountCents: -debt,
			},
			{
				label: "Provisions and giving kept (carry-over included)",
				amountCents: -provisions,
			},
		);
		for (const e of late)
			breakdown.push({
				label: `Overdue: ${e.label} (expected ${c.say.dayAround(e.day, today)}, not paid yet)`,
				amountCents: -e.amountCents,
			});
		if (due.length)
			breakdown.push({
				label: `Expected one-offs: ${due.map((e) => `${e.label} ${c.say.money(e.amountCents)}`).join(", ")}`,
				amountCents: -due.reduce((sum, e) => sum + e.amountCents, 0),
			});
		if (exceptional)
			breakdown.push({
				label: "Exceptional income to move to the pockets",
				amountCents: -exceptional,
			});
		breakdown.push({ label: "Buffer", amountCents: -buffer });
		const total = () => breakdown.reduce((sum, b) => sum + b.amountCents, 0);
		// several pays a month: the ones to come pay the charges to come, never a purchase of today
		if (!c.byPay && salary) {
			const early = total() - Math.max(0, main);
			if (early > 0)
				breakdown.push({
					label: "Not there before your next pay",
					amountCents: -early,
				});
		}
		const free = total();
		// what is there is not one month's money: the plan of the month limits it
		if (c.irregular && flexiblePace(c) > 0) {
			const month = Math.max(0, planLeft(c));
			if (free > month)
				breakdown.push({
					label: "For the months after, on your plan",
					amountCents: month - free,
				});
		}
		const before = total();

		// Cash left over from earlier months (above the provisions' carry-over and the buffer) fills what the
		// exceptional income did not, in the same order: the first level, then the loan's schedule (its part is
		// already in the repayment line, it only uses up cash), then the safety fund. It only takes a surplus:
		// the flexible envelopes keep what they still have to spend this month, and the result never goes
		// below zero.
		const flexLeft = flexibleLeft(c);
		let toEmergency = 0;
		const leftover = { firstLevel: 0, safety: 0 };
		if (pocket) {
			const carry = [...provisionCarry(c, m).values()].reduce(
				(sum, x) => sum + x,
				0,
			);
			// an overdue expense of an earlier month is still owed out of that cash
			const owed = late
				.filter((e) => e.day < m.start)
				.reduce((sum, e) => sum + e.amountCents, 0);
			let cash = Math.max(
				0,
				c.balances.mainAt(addDays(m.start, -1)) - carry - buffer - owed,
			);
			const use = (gap: Cents) => {
				const x = Math.max(0, Math.min(cash, gap));
				cash -= x;
				return x;
			};
			const firstLevel = use(firstLevelGap - exc.firstLevel);
			use(beyondPlan - exc.loan);
			const safetyPart = use(safetyGap - exc.safety);
			let room = Math.max(0, before - flexLeft);
			leftover.firstLevel = Math.min(firstLevel, room);
			room -= leftover.firstLevel;
			leftover.safety = Math.min(safetyPart, room);
			toEmergency = leftover.firstLevel + leftover.safety;
		}
		if (toEmergency) {
			breakdown.splice(breakdown.length - 1, 0, {
				label: "Left over from earlier months, to move to the emergency fund",
				amountCents: -toEmergency,
			});
		}
		const period = before - toEmergency;

		const said = spread(c, period, daysLeft);
		const pace = flexiblePace(c);
		let status: StatusLevel = "good";
		if (period < 0) status = salaryPending ? "watch" : "alert";
		else if (pace > 0) {
			const r = ratio(said.perDayCents, pace);
			status = r >= 1 ? "good" : r >= 0.7 ? "watch" : "alert";
		}
		return {
			safe: {
				...said,
				paceCents: pace,
				status,
				// a line of nothing says nothing ("Savings transfer still to make £0"): the balance
				// it starts from stays
				breakdown: breakdown.filter((b, i) => b.amountCents !== 0 || i === 0),
			},
			daysLeft,
			nextPayday,
			salaryPending,
			keeps: RESERVED,
			free,
			parts: {
				main,
				there: Math.max(0, main),
				salary,
				expectedIn,
				fixed,
				savings,
				debt,
				provisions,
				oneOffs,
				exceptional,
				toEmergency,
				buffer,
				flexibleLeft: flexLeft,
			},
			routing: {
				firstLevelGap,
				loanBeyondPlan: beyondPlan,
				safetyGap,
				exceptional: exc,
				leftover,
			},
		};
	});
}

/**
 * Expected income from today to payday that safe to spend does not count yet (it counts only what comes
 * with the pay), each with the part that will pay the loan's catch up first: once exceptional income
 * lands it fills the first level gap, then the loan's schedule beyond the plan, then the safety fund, so the
 * projection and R3 follow that same order before it lands.
 */
export function incomeBeforePayday(
	c: Ctx,
): { event: ExpectedEvent; loanCents: Cents }[] {
	return c.cached("incomeBeforePayday", () => {
		const sts = safeToSpend(c);
		if (sts.parts.expectedIn) return [];
		const r = sts.routing;
		let firstLevel = Math.max(
			0,
			r.firstLevelGap - r.exceptional.firstLevel - r.leftover.firstLevel,
		);
		let loanGap = Math.max(0, r.loanBeyondPlan - r.exceptional.loan);
		return pendingExpected(c, c.s.today, addDays(sts.nextPayday, -1))
			.filter((e) => e.direction === "in")
			.sort((a, b) => a.day.localeCompare(b.day))
			.map((e) => {
				if (!e.exceptional) return { event: e, loanCents: 0 };
				const toFirstLevel = Math.min(e.amountCents, firstLevel);
				firstLevel -= toFirstLevel;
				const toLoan = Math.min(e.amountCents - toFirstLevel, loanGap);
				loanGap -= toLoan;
				return { event: e, loanCents: toLoan };
			});
	});
}

/** Charges of the next 7 days (or of [from, to]): recurring, expected one-offs, payday transfers. */
export function upcoming(
	c: Ctx,
	from: Day = c.s.today,
	to: Day = addDays(c.s.today, 6),
): UpcomingCharge[] {
	const out: UpcomingCharge[] = [];
	const m = c.current;
	// without a bank, the charges the account is walked over (written.ts): one list for both
	if (c.written) out.push(...dueWithin(c, from, to));
	else
		for (const x of dueBetween(c.recurring, c.cal.of(from).start, from, to))
			out.push({
				day: x.day,
				label: x.item.merchant,
				amountCents: x.cents,
				envelope: x.item.envelope,
				source: "recurring",
			});
	for (const e of pendingExpected(c, from, to))
		out.push({
			day: e.day,
			label: e.label,
			amountCents: e.direction === "out" ? e.amountCents : -e.amountCents,
			envelope: null,
			source: "expected",
		});
	const payday = addDays(m.end, 1);
	// no pay on that day, and nobody to move the money: without a bank the transfer goes with the pay
	if (payday >= from && payday <= to && (c.byPay || !c.written)) {
		const next = c.plan(c.cal.of(payday).key);
		const left = c.balances.debtLeft(c.s.today);
		if (next.savingsTargetCents > 0)
			out.push({
				day: payday,
				label: "Transfer to savings (plan)",
				amountCents: next.savingsTargetCents,
				envelope: null,
				source: "plan",
			});
		// the plan's debt line, or the loan's schedule for that month when it asks more
		const nextKey = c.cal.of(payday).key;
		const scheduled =
			c.s.settings.loan.plan.find((p) => p.month === nextKey)?.amountCents ?? 0;
		const repay = Math.min(Math.max(next.debtTargetCents, scheduled), left);
		if (repay > 0 && !c.written)
			out.push({
				day: payday,
				label: `Repayment to ${c.loan} (plan)`,
				amountCents: repay,
				envelope: null,
				source: "plan",
			});
	}
	return out.sort((a, b) => a.day.localeCompare(b.day));
}
