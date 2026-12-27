// Shared by the engine's behaviour tests (*.test.ts): the mock snapshot on a day, day ranges, the days
// the scans visit, and the text helpers. Not imported by the app.

import { WRITTEN_ACCOUNT } from "#/bank/written";

import type { AffordVerdict, Snapshot, TxRow } from "../contract";
import {
	factsOf,
	startingGoals,
	startingPlans,
	startingSettings,
} from "../defaults";
import { envelopeOf } from "../envelopes";
import { alexSettings, mockSnapshot } from "./fixture";

/** The mock snapshot at 10:00 UTC on day `d`. */
export const at = (d: string, overrides: Partial<Snapshot> = {}) =>
	mockSnapshot(new Date(`${d}T10:00:00Z`), overrides);

/** Alex with a steeper schedule for the loan, £500 a month from February 2027: behind by April. */
export function behind(d: string, overrides: Partial<Snapshot> = {}): Snapshot {
	const settings = alexSettings();
	settings.loan.plan = settings.loan.plan
		.slice(0, 5)
		.map((p, i) => ({ ...p, amountCents: i < 4 ? 50_000 : 40_000 }));
	return at(d, { settings, ...overrides });
}

/** Alex with a first level of `cents` by the end of 2026, too high to be reached in time. */
export function highFirstLevel(
	d: string,
	cents = 350_000,
	overrides: Partial<Snapshot> = {},
): Snapshot {
	const settings = alexSettings();
	const first = settings.emergencyLevels[0];
	if (first) first.cents = cents;
	const s = at(d, { settings, ...overrides });
	return {
		...s,
		goals: s.goals.map((g) =>
			g.id === "goal-emergency" ? { ...g, targetCents: cents } : g,
		),
	};
}

/** Alex as if they had changed home and gym in September 2026, and let the transport pass go. */
export function moved(d: string): Snapshot {
	const s = at(d);
	const before: Record<string, string> = {
		"Northside Lettings": "Old Mill Lettings",
		"Peak Gym": "Corner Gym",
		"City Transport Pass": "City Transport Pass",
	};
	return {
		...s,
		transactions: s.transactions.flatMap((t) => {
			const old = before[t.merchant];
			if (!old) return [t];
			if (t.bookingDate < "2026-09-01") return [{ ...t, merchant: old }];
			return old === t.merchant ? [] : [t];
		}),
	};
}

/** Every `step` days from `from` to `to`, both included. */
export const days = (from: string, to: string, step = 1) => {
	const out: string[] = [];
	for (
		let d = new Date(`${from}T10:00:00Z`);
		d <= new Date(`${to}T10:00:00Z`);
		d = new Date(d.getTime() + step * 86_400_000)
	)
		out.push(d.toISOString().slice(0, 10));
	return out;
};

/** Text with its no-break spaces (U+00A0, U+202F) as plain spaces. */
export const sp = (x: string) => x.replace(/[  ]/g, " ");

/** The verdicts that buy now. */
export const NOW = new Set<AffordVerdict>(["yes", "yes_from_envelope"]);

/** The days the per-day scans visit: short and full months, payday, the turn of the year. */
export const DATES = [
	"2026-11-17",
	"2026-11-30",
	"2026-12-02",
	"2027-01-02",
	"2027-02-20",
	"2027-07-03",
];

/** An invented nurse: pay 2,150 on the 27th, home 780, no loan, 1,500 on the account on the first day and
 * 900 that must still leave it. */
export const ANSWERS = {
	monthlyPay: 2_150,
	payDay: 27,
	balance: 1_500,
	stillToLeave: 900,
	housing: 780,
	mealVouchers: 0,
};

/** What an app starts with, from these answers. `stillToLeave` is not one: it is what they said in the sheet of
 * the first day. */
export function startOf(
	answers: Record<string, unknown>,
	currency: string,
	since: string,
): Pick<Snapshot, "plans" | "settings" | "goals"> {
	const facts = factsOf(answers, currency);
	const settings = startingSettings(facts, since);
	const { stillToLeave } = answers;
	const [first] = settings.balances ?? [];
	if (first && typeof stillToLeave === "number")
		first.toLeaveCents = stillToLeave * 100;
	return {
		plans: startingPlans(facts, since),
		settings,
		goals: startingGoals(facts, since),
	};
}

/** What the app of somebody without a bank holds on `today`, started on `since`. */
export function told(
	today: string,
	{
		since = today,
		answers = ANSWERS,
		lines = [],
		...over
	}: {
		since?: string;
		answers?: Record<string, unknown>;
		lines?: TxRow[];
	} & Partial<Snapshot> = {},
): Snapshot {
	return {
		owner: "maya",
		now: `${today}T10:00:00.000Z`,
		today,
		style: { locale: "fr-FR", currency: "EUR" },
		country: "FR",
		weekStartsOn: 1,
		provider: "none",
		consent: { status: "none", validUntil: null, aspsp: null },
		lastSyncAt: null,
		accounts: [],
		transactions: [...lines].sort((a, b) =>
			b.bookingDate.localeCompare(a.bookingDate),
		),
		foreign: { accounts: [], transactions: [] },
		dailyBalances: [],
		...startOf(answers, "EUR", since),
		manual: [],
		expected: [],
		closedMonths: [],
		reviewAnswers: [],
		nudgeLog: [],
		trajectory: [],
		...over,
	};
}

let n = 0;
/** A line they wrote. */
export const line = (
	bookingDate: string,
	amountCents: number,
	category: TxRow["category"],
	merchant = "Corner shop",
	id = `hand_${++n}`,
): TxRow => ({
	id,
	accountId: WRITTEN_ACCOUNT,
	bookingDate,
	valueDate: bookingDate,
	amountCents,
	currency: "EUR",
	description: merchant,
	counterparty: null,
	merchant,
	status: "booked",
	internalTransfer: false,
	category,
	envelope: envelopeOf(category),
	confidence: 1,
	userCategorized: true,
	note: null,
	exceptional: false,
	isSalary: false,
	isDebtRepayment: false,
});
