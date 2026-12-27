// Where a person starts: a plan, settings and goals computed from their answers to the questions of
// module.json. Shares of the pay in round amounts, nothing more: a first guess to correct on the screens.
// An answer that is missing is estimated when that is harmless (the home) and left at zero when it is not
// (the pay: until it is known the app says so, engine rule S1, and the first sync with a real bank finds
// it when it can, see src/server/finance/seed.server.ts).
//
// Pure: facts in, rows out. The amounts depend on the facts only, the dates on `today` only.

import { currencyDigits, toCents } from "#/lib/money";

import type {
	Cents,
	Day,
	EnvelopeId,
	Goal,
	PlanLine,
	PlanVersion,
	Settings,
} from "./contract";
import { addMonths, lastDay, ymOf } from "./engine/dates";

/** What the plan starts from. */
export interface StartFacts {
	currency: string;
	/** what lands each month; null: not known */
	payCents: Cents | null;
	payRule: number | "last_business_day";
	/** null: not known, estimated from the pay */
	housingCents: Cents | null;
	loan: { name: string; leftCents: Cents; monthlyCents: Cents } | null;
	mealVouchersCents: Cents;
	interestFree: boolean;
	zakat: boolean;
}

/** The answers of module.json, read into facts. */
export function factsOf(
	answers: Readonly<Record<string, unknown>>,
	currency: string,
): StartFacts {
	const amount = (id: string): Cents | null => {
		const v = answers[id];
		return typeof v === "number" && Number.isFinite(v) && v > 0
			? toCents(v, currency)
			: null;
	};
	const payDay = answers.payDay;
	const name = typeof answers.loanTo === "string" ? answers.loanTo.trim() : "";
	const left = amount("loanLeft");
	return {
		currency,
		payCents: amount("monthlyPay"),
		payRule:
			typeof payDay === "number" && payDay >= 1 && payDay < 31
				? Math.round(payDay)
				: "last_business_day",
		housingCents: amount("housing"),
		loan:
			name && left
				? { name, leftCents: left, monthlyCents: amount("loanMonthly") ?? 0 }
				: null,
		mealVouchersCents: amount("mealVouchers") ?? 0,
		interestFree: answers.interestFree === true,
		zakat: answers.zakat === true,
	};
}

/** What a unit of these currencies is worth next to a pound, roughly: only to size the demo of someone
 * who did not say what they earn. */
const PER_POUND: Record<string, number> = {
	AED: 5,
	BRL: 7,
	CNY: 9,
	CZK: 28,
	DKK: 9,
	EGP: 65,
	HUF: 460,
	IDR: 21_000,
	INR: 110,
	JPY: 200,
	KRW: 1_800,
	MAD: 12,
	MXN: 25,
	NGN: 2_000,
	NOK: 14,
	PHP: 75,
	PKR: 370,
	PLN: 5,
	RUB: 110,
	SEK: 13,
	THB: 45,
	TND: 4,
	TRY: 55,
	UAH: 55,
	VND: 34_000,
	XOF: 780,
	ZAR: 24,
};

/** The pay of the demo when the person gave none. */
export const demoPay = (currency: string): Cents =>
	2_350 * (PER_POUND[currency] ?? 1) * 10 ** currencyDigits(currency);

/** What each envelope takes of the pay. Housing comes from the answer, groceries lose the vouchers. */
const SHARES: [EnvelopeId, number][] = [
	["bills", 0.06],
	["transport", 0.04],
	["groceries", 0.15],
	["going_out", 0.08],
	["personal", 0.05],
	["family_travel", 0.05],
	["unexpected", 0.04],
	["giving", 0.01],
];
const HOUSING_SHARE = 0.32;
const GROCERIES_AT_LEAST = 0.05;

/** A round amount at the size of this pay: 10 for a pay of 2 000, 100 for 50 000. */
const stepOf = (pay: Cents) =>
	10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, pay))) - 2);
const down = (x: number, step: number) => Math.floor(x / step) * step;
const near = (x: number, step: number) => Math.round(x / step) * step;

interface StartAmounts {
	lines: PlanLine[];
	savings: Cents;
	loan: Cents;
	/** what a month of living costs in this plan */
	living: Cents;
}

function amountsOf(f: StartFacts): StartAmounts {
	const pay = f.payCents ?? 0;
	const step = stepOf(pay);
	const housing = f.housingCents ?? near(pay * HOUSING_SHARE, step);
	const loan = Math.min(f.loan?.monthlyCents ?? 0, f.loan?.leftCents ?? 0);
	const wanted = SHARES.map(([envelope, share]) => ({
		envelope,
		cents:
			envelope === "groceries"
				? Math.max(pay * GROCERIES_AT_LEAST, pay * share - f.mealVouchersCents)
				: pay * share,
	}));
	// a home and a loan that take most of the pay: everything else shrinks alike
	const room = Math.max(0, pay - housing - loan);
	const total = wanted.reduce((t, l) => t + l.cents, 0);
	const fit = total > room ? room / total : 1;
	const lines: PlanLine[] = [
		{ envelope: "housing", amountCents: housing },
		...wanted.map((l) => ({
			envelope: l.envelope,
			amountCents: fit < 1 ? down(l.cents * fit, step) : near(l.cents, step),
		})),
		{ envelope: "cash", amountCents: 0 },
		{ envelope: "other", amountCents: 0 },
	];
	const living = lines.reduce((t, l) => t + l.amountCents, 0);
	return {
		lines,
		loan,
		savings: pay > 0 ? Math.max(0, pay - living - loan) : 0,
		living,
	};
}

/** The levels of the emergency fund: one, three and five months of living. */
function levelsOf(f: StartFacts): Settings["emergencyLevels"] {
	if (!f.payCents) return [];
	const { living } = amountsOf(f);
	const step = stepOf(f.payCents) * 10;
	const months = (n: number) => Math.max(step, near(living * n, step));
	return [
		{ label: "Emergency fund", cents: months(1) },
		{ label: "Safety fund", cents: months(3) },
		{ label: "Full safety fund", cents: months(5) },
	];
}

/** The loan's schedule: the same amount each month from the next one, the last one what is left. */
export function schedule(
	f: Pick<StartFacts, "loan">,
	today: Day,
): Settings["loan"]["plan"] {
	const plan: Settings["loan"]["plan"] = [];
	let left = f.loan?.leftCents ?? 0;
	const monthly = f.loan?.monthlyCents ?? 0;
	let month = addMonths(ymOf(today), 1);
	// 30 years: a longer one is a mortgage, which belongs in the home line
	while (monthly > 0 && left > 0 && plan.length < 360) {
		const amountCents = Math.min(left, monthly);
		plan.push({ month, amountCents });
		left -= amountCents;
		month = addMonths(month, 1);
	}
	return plan;
}

export function startingSettings(f: StartFacts, today: Day): Settings {
	const pay = f.payCents;
	const step = stepOf(pay ?? 0);
	return {
		payday: {
			rule: f.payRule,
			// above any refund, below a month with days off
			minSalaryCents: pay
				? near(pay * 0.6, step)
				: Math.round(demoPay(f.currency) * 0.4),
			employerHints: [],
		},
		writtenSince: today,
		bufferCents: pay ? near(pay * 0.04, step) : 0,
		mealVouchersMonthlyCents: f.mealVouchersCents,
		// 160 hours a month
		hourlyRateCents: pay ? Math.round(pay / 160) : 0,
		loan: {
			name: f.loan?.name ?? "",
			initialCents: f.loan?.leftCents ?? 0,
			startDay: today,
			plan: schedule(f, today),
			matchers: f.loan ? [f.loan.name] : [],
		},
		rules: { interestFree: f.interestFree, zakat: f.zakat },
		zakat: {
			nisab: null,
			continuity: null,
			deductDebts: null,
			goldPerGram: null,
			silverPerGram: null,
			pricesAsOf: null,
			hawlStart: null,
			paidThisHawl: false,
		},
		emergencyLevels: levelsOf(f),
	};
}

export const START_PLAN = "plan-start";
export const START_PLAN_AFTER_LOAN = "plan-start-after-loan";

/** The starting plan, and the one after the loan's last payment: what it took goes to savings. */
export function startingPlans(f: StartFacts, today: Day): PlanVersion[] {
	const a = amountsOf(f);
	const version = (
		id: string,
		effectiveMonth: string,
		p: Pick<PlanVersion, "savingsTargetCents" | "debtTargetCents" | "reason">,
	): PlanVersion => ({
		id,
		effectiveMonth,
		lines: a.lines.map((l) => ({ ...l })),
		expectedNetCents: f.payCents ?? 0,
		createdAt: `${today}T00:00:00.000Z`,
		...p,
	});
	const last = schedule(f, today).at(-1);
	return [
		version(START_PLAN, ymOf(today), {
			savingsTargetCents: a.savings,
			debtTargetCents: a.loan,
			reason: "Starting plan: change any amount",
		}),
		...(last && a.loan > 0
			? [
					version(START_PLAN_AFTER_LOAN, addMonths(last.month, 1), {
						savingsTargetCents: f.payCents ? a.savings + a.loan : 0,
						debtTargetCents: 0,
						reason: "Loan repaid (plan): what it took goes to savings",
					}),
				]
			: []),
	];
}

export const START_GOALS = {
	first: "goal-emergency",
	loan: "goal-loan",
	safety: "goal-safety-fund",
} as const;

/** The first level of the emergency fund, the loan, then the next level, in that order. */
export function startingGoals(f: StartFacts, today: Day): Goal[] {
	const { savings } = amountsOf(f);
	const [first, safety] = levelsOf(f);
	const month = ymOf(today);
	/** the last day of the month where the savings reach an amount, within ten years */
	const when = (cents: Cents): Day | null => {
		const n = savings > 0 ? Math.ceil(cents / savings) : 0;
		return n > 0 && n <= 120 ? lastDay(addMonths(month, n)) : null;
	};
	const base = {
		accountId: null,
		manualCents: 0,
		activeFrom: null,
		note: null,
		archived: false,
	};
	const goals: Omit<Goal, "priority">[] = [];
	if (first)
		goals.push({
			...base,
			id: START_GOALS.first,
			kind: "emergency",
			name: first.label,
			targetCents: first.cents,
			targetDay: when(first.cents),
			note: "About a month of living: it comes before everything else",
		});
	if (f.loan) {
		const last = schedule(f, today).at(-1);
		goals.push({
			...base,
			id: START_GOALS.loan,
			kind: "debt",
			name: f.loan.name,
			targetCents: f.loan.leftCents,
			targetDay: last ? lastDay(last.month) : null,
		});
	}
	if (safety)
		goals.push({
			...base,
			id: START_GOALS.safety,
			kind: "emergency",
			name: safety.label,
			targetCents: safety.cents,
			targetDay: when(safety.cents),
			note: "About three months of living",
		});
	return goals.map((g, i) => ({ ...g, priority: i + 1 }));
}
