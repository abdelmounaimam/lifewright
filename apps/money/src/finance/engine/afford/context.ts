// The inputs of "Can I afford it?", read once before any verdict: the amount and envelope asked, safe to
// spend, the envelope's room, this month's donors, the shortfall plan's share of the gap, and what a
// provision's pot holds payday by payday. Plus the draft the steps fill in, in order.

import { addDays } from "@lifewright/app/dates";

import type {
	AffordAnswer,
	AffordVerdict,
	Cents,
	Day,
	EnvelopeId,
	EnvelopeStatus,
	Goal,
	GoalStatus,
	MonthKey,
} from "../../contract";
import { supposedHourly } from "../../defaults";
import { ENVELOPE_BY_ID } from "../../envelopes";
import {
	coverOf,
	donorsFor,
	envelopeStatuses,
	planLine,
	spare,
} from "../budget";
import type { Ctx } from "../context";
import { addMonths } from "../dates";
import { goalStatus } from "../goals";
import type { BudgetMonth } from "../months";
import {
	isShort,
	firstLevelTarget,
	type SafeToSpend,
	safeToSpend,
} from "../safe-to-spend";
import { shortfallPlan } from "../shortfall";
import { round1 } from "../util";
import { daysAway } from "../written";

export interface AffordQuery {
	amountCents: Cents;
	envelope?: EnvelopeId;
	day?: Day;
	goalId?: string;
}

export const MAX_WAIT_MONTHS = 12;

/** Next month's envelopes a wait until payday may lean on, in order (this month: COVER_DONORS's order),
 * with the same rule as this month's cover: never the family pot for an everyday envelope. */
const NEXT_DONORS: EnvelopeId[] = ["personal", "unexpected", "family_travel"];

/** What is really left in an envelope, negative once overspent (provisions: their pot). */
export function realLeft(e: EnvelopeStatus | undefined): Cents {
	if (!e) return 0;
	return (
		(e.kind === "provision" ? e.availableCents : e.planCents) - e.spentCents
	);
}

/** A provision's pot after a payday: what it holds then, and the plan line that payday added. */
export interface PotStep {
	day: Day;
	pot: Cents;
	line: Cents;
}

/** Everything the verdict steps read; computed once, never changed. */
export interface AffordInputs {
	c: Ctx;
	q: AffordQuery;
	today: Day;
	amount: Cents;
	env: EnvelopeId;
	label: string;
	m: BudgetMonth;
	sts: SafeToSpend;
	period: Cents;
	/** what safe to spend holds beyond the flexible envelopes' plan still to come this month */
	surplus: Cents;
	envs: EnvelopeStatus[];
	short: boolean;
	target: EnvelopeStatus | undefined;
	envReal: Cents;
	envLeft: Cents;
	envReserved: boolean;
	emergency: Cents;
	hoursOfLife: number;
	hoursSupposed: boolean;
	goal: Goal | undefined;
	gs: GoalStatus | null;
	firstLevel: Cents;
	/** what ends the month, said: "payday on Mon 30 Nov" */
	until: string;
	/** while short: the shortfall plan */
	gapPlan: ReturnType<typeof shortfallPlan> | null;
	/** while short, the part of the gap the shortfall plan asks of this pot */
	potExpected: Cents;
	potFree: Cents;
	/** what the savings transfer has beyond the part of the gap the shortfall plan asks of it */
	savingsSpare: Cents;
	/** what each envelope has free once the overruns it already covers are counted (coverPlan) */
	free: Map<EnvelopeId, Cents>;
	donors: { e: EnvelopeStatus; left: Cents }[];
	donorsLeft: Cents;
	/** the purchase is asked for a day after this month */
	future: boolean;
	nextKey: MonthKey;
	nextMonth: BudgetMonth;
	provision: boolean;
	/** the part of the pot's share of this month's gap the savings transfer can close instead */
	gapToSavings: Cents;
	potNow: Cents;
	potSteps: PotStep[];
	/** next month's own line, or what a provision's pot holds after next payday */
	nextEnv: Cents;
	nextDonorLines: { id: EnvelopeId; line: Cents }[];
	nextDonors: Cents;
}

export function affordInputs(c: Ctx, q: AffordQuery): AffordInputs {
	const s = c.s;
	const today = s.today;
	const amount = Math.max(
		0,
		Math.round(Number.isFinite(q.amountCents) ? q.amountCents : 0),
	);
	const env: EnvelopeId = q.envelope ?? "personal";
	const label = ENVELOPE_BY_ID[env].label;
	const m = c.current;
	const sts = safeToSpend(c);
	const period = sts.safe.periodCents;
	const surplus = Math.max(0, period - sts.parts.flexibleLeft);
	const envs = envelopeStatuses(c, m);
	// one definition with R3, the move rule and the emergency path (isShort)
	const short = isShort(sts);
	const target = envs.find((e) => e.envelope === env);
	const envReal = realLeft(target);
	const envLeft = target ? spare(target) : 0;
	const envReserved = sts.keeps.includes(env);
	const emergency = c.balances.emergency(today);
	const hourly = s.settings.hourlyRateCents;
	const hoursOfLife = hourly > 0 ? round1(amount / hourly) : 0;
	const hoursSupposed =
		c.written && hourly === supposedHourly(c.plan(m.key).expectedNetCents);
	const goal = q.goalId ? s.goals.find((g) => g.id === q.goalId) : undefined;
	const gs = goal ? goalStatus(c, goal) : null;
	const firstLevel = firstLevelTarget(c);
	const until = c.turnOn;
	// while short, the part of the gap the shortfall plan asks of this pot, and of the savings transfer
	const gapPlan = short ? shortfallPlan(c) : null;
	const potExpected = envReserved
		? (gapPlan?.expected[env as "unexpected" | "family_travel"] ?? 0)
		: 0;
	const potFree = Math.max(0, envLeft - potExpected);
	const savingsSpare = Math.max(
		0,
		sts.parts.savings - (gapPlan?.expected.savings ?? 0),
	);
	// this month's donors, in order: Unexpected, flexible leftovers, then provisions (never Eating out,
	// never groceries, never the family pot for an everyday envelope), each up to what it has free once
	// the overruns it already covers are counted (coverPlan): a purchase never takes money earmarked for
	// an existing overrun
	const free = coverOf(c, m, { short }).free;
	const donors = donorsFor(env)
		.map((id) => envs.find((e) => e.envelope === id))
		.filter((e) => e !== undefined)
		.map((e) => ({ e, left: Math.min(spare(e), free.get(e.envelope) ?? 0) }))
		.filter((x) => x.left > 0);
	const donorsLeft = donors.reduce((t, x) => t + x.left, 0);
	const future = q.day !== undefined && q.day > m.end;
	const nextKey = c.cal.of(addDays(m.end, 1)).key;
	const nextMonth = c.cal.byKey(nextKey);
	// a provision carries its pot over: what it holds now beyond the part of this month's gap only it can
	// close (the savings transfer closes the rest of its share), then the plan line at each payday
	const provision = target?.kind === "provision";
	const gapToSavings = provision
		? Math.min(potExpected, savingsSpare, envLeft)
		: 0;
	// the month they start in puts nothing in a pot: it begins empty with the next pay
	const potNow =
		provision && envReserved
			? Math.max(0, envLeft - (potExpected - gapToSavings))
			: 0;
	const potSteps: PotStep[] = [];
	// nobody knows what is there after days without a word: no day is said from a guess
	if (provision && !daysAway(c))
		for (let i = 0, pot = potNow; i <= MAX_WAIT_MONTHS; i++) {
			const bm = c.cal.byKey(addMonths(nextKey, i));
			const line = planLine(c, bm, env);
			pot += line;
			// several pays share the month: its line is there once they are all in
			const day = !c.byPay ? bm.end : i === 0 ? sts.nextPayday : bm.start;
			potSteps.push({ day, pot, line });
		}
	const nextEnv = provision
		? (potSteps[0]?.pot ?? potNow)
		: planLine(c, nextMonth, env);
	const nextDonorLines = donorLinesOf(c, nextMonth, env);
	const nextDonors = nextDonorLines.reduce((t, x) => t + x.line, 0);
	return {
		c,
		q,
		today,
		amount,
		env,
		label,
		m,
		sts,
		period,
		surplus,
		envs,
		short,
		target,
		envReal,
		envLeft,
		envReserved,
		emergency,
		hoursOfLife,
		hoursSupposed,
		goal,
		gs,
		firstLevel,
		until,
		gapPlan,
		potExpected,
		potFree,
		savingsSpare,
		free,
		donors,
		donorsLeft,
		future,
		nextKey,
		nextMonth,
		provision,
		gapToSavings,
		potNow,
		potSteps,
		nextEnv,
		nextDonorLines,
		nextDonors,
	};
}

/** A later month's envelopes a purchase in `env` may lean on, in order (NEXT_DONORS), each up to its plan
 * line that month. */
export function donorLinesOf(
	c: Ctx,
	bm: BudgetMonth,
	env: EnvelopeId,
): { id: EnvelopeId; line: Cents }[] {
	return donorsFor(env, NEXT_DONORS)
		.map((id) => ({ id, line: planLine(c, bm, id) }))
		.filter((x) => x.line > 0);
}

/** What the pot holds after the paydays up to `d` (zero for an envelope without a pot). */
export function potAt(x: AffordInputs, d: Day): Cents {
	return x.potSteps.filter((p) => p.day <= d).at(-1)?.pot ?? x.potNow;
}

/** The part of the gap's share a purchase leans on, once the pot holds `pot` with the savings cut counted. */
export function cutFor(x: AffordInputs, pot: Cents): Cents {
	return Math.min(
		x.gapToSavings,
		Math.max(0, x.amount - (pot - x.gapToSavings)),
	);
}

/** Nothing taken from safe to spend (all of it from the reserved pots): it does not move, so it fits. A pot
 * filled by pays still to come is not money on the account: never more than what is there. Without a bank, less what
 * must leave before the next pay. */
export function fits(x: AffordInputs, cost: Cents): boolean {
	const { c, sts } = x;
	if ((c.written || !c.byPay) && x.amount > sts.parts.there) return false;
	return cost === 0 || (x.period >= 0 && x.period - cost >= 0);
}

/** The answer as the steps build it: the verdict so far, its reasons in order, and what it takes. */
export interface AffordDraft {
	verdict: AffordVerdict | null;
	reasons: string[];
	fromEnvelope: EnvelopeId | null;
	waitUntil: Day | null;
	/** the wait comes from the projection, not from next month's envelopes: an estimate, payday or not */
	estimate: boolean;
	/** a yes paid partly beyond the envelope, from what safe to spend holds free: the envelope ends over */
	viaSurplus: boolean;
	/** what paying now takes out of safe to spend (reserved pots are already outside it) */
	cost: Cents;
	/** this month's donors a yes from another envelope takes from */
	takes: { e: EnvelopeStatus; take: Cents }[];
	ownTake: Cents;
	/** the part of the pot's share of the gap a purchase uses, left to the savings transfer to close */
	leftToSavings: Cents;
	/** what a wait that turns into a dated yes leans on: next month's other envelopes, a savings cut */
	laterTakes: NonNullable<AffordAnswer["takes"]>;
	savingsCut: Cents;
	waitMonths: AffordAnswer["waitMonths"];
	lasts: AffordAnswer["lasts"] | null;
}

export function newDraft(x: AffordInputs): AffordDraft {
	return {
		verdict: null,
		reasons: [],
		fromEnvelope: null,
		waitUntil: null,
		estimate: false,
		viaSurplus: false,
		cost: x.amount,
		takes: [],
		ownTake: Math.min(x.amount, x.envLeft),
		leftToSavings: 0,
		laterTakes: [],
		savingsCut: 0,
		waitMonths: null,
		lasts: null,
	};
}
