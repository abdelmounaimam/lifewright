// A complete Snapshot of Alex, the invented person of the demo bank (alexLife in src/bank/mock.ts): the
// bank's lines through the categoriser, and Alex's own plan, goals and settings below. Used by the engine
// tests and the previews of the screens. Nothing here is a default: a person starts from defaults.ts.

import { addDays } from "@lifewright/app/dates";

import { type CategoryOverrides, categorize } from "#/bank/categorize";
import { DEMO_BANK, generateMockData, MOCK_ACCOUNT_IDS } from "#/bank/mock";
import type { BankAccount, BankTransaction } from "#/bank/types";

import type {
	AccountRole,
	AccountRow,
	DailyBalance,
	Day,
	ExpectedEvent,
	Goal,
	PlanLine,
	PlanVersion,
	Settings,
	Snapshot,
	TxRow,
} from "../contract";
import { envelopeOf } from "../envelopes";
import { matchesLoan, matchesLoanReceived } from "./ledger";
import { detectSalary } from "./months";

export const DEMO_NOW = new Date("2026-11-17T10:00:00Z");

// ---- what Alex decided

export function alexSettings(): Settings {
	return {
		payday: {
			rule: "last_business_day",
			minSalaryCents: 90_000,
			employerHints: ["HARBOUR STUDIO", "CORNER BOOKS"],
		},
		bufferCents: 8_000,
		mealVouchersMonthlyCents: 12_000,
		hourlyRateCents: 1_250,
		loan: {
			name: "Sam",
			initialCents: 240_000,
			startDay: "2026-04-15", // the first part, £1,500; the rest on 18/05/2026
			plan: Array.from({ length: 8 }, (_, i) => ({
				month: `2027-${String(i + 2).padStart(2, "0")}`,
				amountCents: 30_000,
			})),
			matchers: ["Sam"],
		},
		rules: { interestFree: true, zakat: true },
		zakat: {
			nisab: null,
			continuity: null,
			deductDebts: null,
			goldPerGram: 92,
			silverPerGram: 1.1,
			pricesAsOf: "2026-11-17",
			hawlStart: null,
			paidThisHawl: false,
		},
		emergencyLevels: [
			{ label: "First level", cents: 180_000 },
			{ label: "Safety fund", cents: 650_000 },
			{ label: "Full safety fund", cents: 950_000 },
		],
	};
}

/** £1,665 a month whatever the pay, a little less for family and travel in the bookshop's days. Every version keeps lines + savings + loan within the pay. */
export function alexLines(familyTravel = 11_000): PlanLine[] {
	return [
		{ envelope: "housing", amountCents: 76_000 },
		{ envelope: "bills", amountCents: 11_000 },
		{ envelope: "transport", amountCents: 7_000 },
		{ envelope: "groceries", amountCents: 26_000 },
		{ envelope: "going_out", amountCents: 19_000 },
		{ envelope: "personal", amountCents: 8_500 },
		{ envelope: "family_travel", amountCents: familyTravel },
		{ envelope: "unexpected", amountCents: 6_000 },
		{ envelope: "giving", amountCents: 2_000 },
		{ envelope: "cash", amountCents: 0 },
		{ envelope: "other", amountCents: 0 },
	];
}

export const ALEX_LINES_CENTS = alexLines().reduce(
	(t, l) => t + l.amountCents,
	0,
);

/** A budget month starts on payday: the pay of 30/11/2026 opens "2026-12", the first pay at the new
 * amount (29/01/2027) opens "2027-02". */
export function alexPlans(): PlanVersion[] {
	const version = (
		id: string,
		effectiveMonth: string,
		expectedNetCents: number,
		savingsTargetCents: number,
		debtTargetCents: number,
		reason: string,
	): PlanVersion => ({
		id,
		effectiveMonth,
		lines: alexLines(id === "plan-books" ? 7_500 : undefined),
		createdAt: "2026-11-17T00:00:00.000Z",
		expectedNetCents,
		savingsTargetCents,
		debtTargetCents,
		reason,
	});
	return [
		version("plan-books", "2025-08", 179_000, 12_500, 0, "The bookshop"),
		version("plan-studio", "2026-07", 215_000, 41_000, 7_500, "The studio"),
		// the bonus of £900 comes on top of the pay: safe to spend keeps it aside until it is moved to the
		// emergency fund (E4), so it is not promised here
		version(
			"plan-first-level",
			"2026-12",
			215_000,
			48_500,
			0,
			"The first level of £1,800 comes first",
		),
		version(
			"plan-raise",
			"2027-02",
			248_000,
			51_500,
			30_000,
			"£2,480 a month: £515 to the pockets and £300 to the loan",
		),
		version(
			"plan-after-loan",
			"2027-10",
			248_000,
			81_500,
			0,
			"Loan repaid (plan): everything left goes to savings",
		),
	];
}

export function alexGoals(
	accounts: Pick<AccountRow, "id" | "role">[] = [],
): Goal[] {
	const pocket = (role: AccountRole) =>
		accounts.find((a) => a.role === role)?.id ?? null;
	const base = {
		accountId: null,
		manualCents: 0,
		activeFrom: null,
		note: null,
		archived: false,
	};
	return [
		{
			...base,
			id: "goal-emergency",
			kind: "emergency",
			name: "First level",
			targetCents: 180_000,
			targetDay: "2027-01-01",
			accountId: pocket("emergency"),
			priority: 1,
			note: "Covers a month without pay",
		},
		{
			...base,
			id: "goal-loan",
			kind: "debt",
			name: "Sam",
			targetCents: 240_000,
			targetDay: "2027-09-30",
			priority: 2,
		},
		{
			...base,
			id: "goal-safety-fund",
			kind: "emergency",
			name: "Safety fund",
			targetCents: 650_000,
			targetDay: "2027-11-30",
			accountId: pocket("emergency"),
			activeFrom: "2027-02-01",
			priority: 3,
		},
		{
			...base,
			id: "goal-course",
			kind: "provision",
			name: "Evening course",
			targetCents: 63_000,
			targetDay: "2027-10-01",
			accountId: pocket("tax"),
			activeFrom: "2027-02-01",
			priority: 4,
			note: "Paid in three parts from October 2027",
		},
		{
			...base,
			id: "goal-coat",
			kind: "purchase",
			name: "Winter coat",
			targetCents: 8_700,
			targetDay: "2026-12-05",
			priority: 6,
		},
		{
			...base,
			id: "goal-glasses",
			kind: "purchase",
			name: "New glasses",
			targetCents: 13_200,
			targetDay: "2027-01-16",
			priority: 7,
		},
		{
			...base,
			id: "goal-later",
			kind: "purchase",
			name: "Later list",
			targetCents: 65_000,
			targetDay: null,
			priority: 8,
		},
		{
			...base,
			id: "goal-project",
			kind: "project",
			name: "Big project",
			targetCents: 900_000,
			targetDay: "2029-06-30",
			accountId: pocket("project"),
			activeFrom: "2027-10-01",
			priority: 5,
		},
	];
}

export function alexExpected(): ExpectedEvent[] {
	const ev = (
		id: string,
		direction: ExpectedEvent["direction"],
		day: Day,
		amountCents: number,
		label: string,
	): ExpectedEvent => ({
		id,
		direction,
		day,
		amountCents,
		label,
		exceptional: true,
		matchedTxId: null,
	});
	return [
		// inside the pay of November
		ev("exp-bonus", "in", "2026-11-30", 90_000, "Yearly bonus"),
		// the demo bank never pays this one (PASSPORT_DELETED)
		ev("exp-passport", "out", "2026-11-25", 11_500, "New passport"),
		ev("exp-tax-refund", "in", "2027-04-15", 41_000, "Tax refund"),
		...["2027-10-08", "2028-01-14", "2028-04-21"].map((day, i) =>
			ev(
				`exp-course-${i + 1}`,
				"out",
				day,
				21_000,
				`Evening course (${i + 1}/3)`,
			),
		),
	];
}

/** Where the plan starts: the net worth at the end of October 2026, below zero with £2,250 left to Sam. */
export const alexTrajectory = () => [
	{ month: "2026-10", netWorthCents: -115_000 },
];

const MOCK_ROLES: Record<string, AccountRole> = {
	[MOCK_ACCOUNT_IDS.main]: "main",
	[MOCK_ACCOUNT_IDS.savings]: "emergency",
	[MOCK_ACCOUNT_IDS.project]: "project",
};

/** Bank transactions to engine rows: category, envelope, salary and loan flags. */
export function toTxRows(
	transactions: BankTransaction[],
	settings: Settings,
	overrides: CategoryOverrides = {},
): TxRow[] {
	return transactions.map((t) => {
		const guess = categorize(t, overrides);
		const chosen = guess.reason.startsWith("override:");
		// as the sync does (classify): what the lender sent or got back is the loan, whatever the words
		const r =
			!chosen && (matchesLoan(t, settings) || matchesLoanReceived(t, settings))
				? { category: "DEBT" as const, confidence: 0.95 }
				: guess;
		const base = {
			...t,
			category: r.category,
			envelope: envelopeOf(r.category),
			confidence: r.confidence,
			userCategorized: chosen,
			note: null,
			exceptional: false,
		};
		return {
			...base,
			isSalary: detectSalary(base, settings),
			isDebtRepayment:
				t.amountCents < 0 && r.category === "DEBT" && matchesLoan(t, settings),
		};
	});
}

/** End of day booked balances, rebuilt from the opening balances and the booked lines. */
export function dailyBalancesFrom(
	accounts: BankAccount[],
	transactions: BankTransaction[],
	opening: Record<string, number>,
	from: string,
	to: string,
): DailyBalance[] {
	const out: DailyBalance[] = [];
	for (const a of accounts) {
		const byDay = new Map<string, number>();
		for (const t of transactions)
			if (t.accountId === a.id && t.status === "booked")
				byDay.set(
					t.bookingDate,
					(byDay.get(t.bookingDate) ?? 0) + t.amountCents,
				);
		let bal = opening[a.id] ?? 0;
		for (let d = from; d <= to; d = addDays(d, 1)) {
			bal += byDay.get(d) ?? 0;
			out.push({ accountId: a.id, day: d, amountCents: bal });
		}
	}
	return out;
}

/** The demo bank never pays Alex's passport (expected 25 Nov 2026): safe to spend keeps it aside as
 * overdue until matched or deleted (overdueExpected, R5). Alex answers R5 by deleting it on this day, so a
 * later date does not hold £115 for ever. */
export const PASSPORT_DELETED: Day = "2026-12-08";

export function mockSnapshot(
	now: Date = DEMO_NOW,
	overrides: Partial<Snapshot> = {},
): Snapshot {
	const data = generateMockData("money", now);
	const settings = overrides.settings ?? alexSettings();
	const balance = (id: string, kind: "booked" | "available") =>
		data.balances.find((b) => b.accountId === id && b.kind === kind)
			?.amountCents ?? 0;
	const accounts: AccountRow[] = data.accounts.map((a) => ({
		...a,
		role: MOCK_ROLES[a.id] ?? "other",
		balanceCents: balance(a.id, "booked"),
		availableCents: balance(a.id, "available"),
	}));
	return {
		owner: "demo",
		now: now.toISOString(),
		today: data.today,
		style: { locale: "en-GB", currency: "GBP" },
		country: "GB",
		weekStartsOn: 1,
		provider: "mock",
		consent: {
			status: "active",
			validUntil: new Date(now.getTime() + 150 * 86_400_000).toISOString(),
			aspsp: { name: DEMO_BANK, country: "GB" },
		},
		lastSyncAt: new Date(now.getTime() - 2 * 3_600_000).toISOString(),
		accounts,
		transactions: toTxRows(data.transactions, settings),
		foreign: { accounts: [], transactions: [] },
		dailyBalances: dailyBalancesFrom(
			data.accounts,
			data.transactions,
			data.opening,
			data.windowStart,
			data.today,
		),
		plans: alexPlans(),
		settings,
		goals: alexGoals(accounts),
		manual: [],
		expected: alexExpected().filter(
			(e) => e.id !== "exp-passport" || data.today < PASSPORT_DELETED,
		),
		closedMonths: [],
		reviewAnswers: [],
		nudgeLog: [],
		trajectory: alexTrajectory(),
		...overrides,
	};
}
