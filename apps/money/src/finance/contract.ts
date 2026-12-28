// The contract between the parts of the app:
//   engine   (src/finance/engine/*)  pure functions: Snapshot in, views out. No I/O, no clock.
//   data     (src/server/finance/*)  Postgres, bank sync, loadSnapshot(), mutations, notifications.
//   api      (src/server/finance/api.functions.ts) the server functions the screens call.
//   tools    (src/server/mcp/tools/*) what the assistant calls: the same service as the screens.
// Amounts are integers in the smallest unit of the person's currency ("cents" in every name). Days are
// "YYYY-MM-DD" in the person's time zone.

import type { CategoryCode } from "#/bank/categorize";
import type {
	BankAccount,
	BankTransaction,
	Consent,
	ProviderKind,
} from "#/bank/types";
import type { MoneyStyle } from "#/lib/money";

import { isIrregular } from "./engine/rhythm";

export type Cents = number;
export type Day = string; // YYYY-MM-DD
/** A budget month, payday to the day before the next payday, named after the calendar month most of
 * its days fall in: pay on 30/11/2026 starts "2026-12". */
export type MonthKey = string; // YYYY-MM

// ---------------------------------------------------------------------------------------------
// Envelopes: the lines of the plan. Bank categories (fine) map to envelopes (what is budgeted).
// ---------------------------------------------------------------------------------------------

export type EnvelopeKind =
	| "fixed" // known amount and date, projected on its date
	| "flexible" // day to day, paced
	| "provision" // accumulates month to month, never red while the pot covers it
	| "giving"
	| "watch"; // cash, other: budget 0, should stay near 0

export const ENVELOPES = [
	{
		id: "housing",
		label: "Housing",
		kind: "fixed",
		icon: "house",
		categories: ["HOUSING"],
	},
	{
		id: "bills",
		label: "Bills & subscriptions",
		kind: "fixed",
		icon: "repeat",
		categories: ["SUBSCRIPTIONS"],
	},
	{
		id: "transport",
		label: "Transport",
		kind: "fixed",
		icon: "train-front",
		categories: ["TRANSPORT"],
	},
	{
		id: "groceries",
		label: "Groceries",
		kind: "flexible",
		icon: "shopping-cart",
		categories: ["GROCERIES"],
	},
	{
		id: "going_out",
		label: "Eating out & fun",
		kind: "flexible",
		icon: "utensils",
		categories: ["EATING_OUT", "LEISURE"],
	},
	{
		id: "personal",
		label: "Personal & shopping",
		kind: "flexible",
		icon: "shopping-bag",
		categories: ["SHOPPING"],
	},
	{
		id: "family_travel",
		label: "Family, travel & gifts",
		kind: "provision",
		icon: "plane",
		categories: ["FAMILY", "GIFTS"],
	},
	{
		id: "unexpected",
		label: "Unexpected & health",
		kind: "provision",
		icon: "life-buoy",
		categories: ["HEALTH"],
	},
	{
		id: "giving",
		label: "Giving",
		kind: "giving",
		icon: "hand-heart",
		categories: ["DONATIONS", "ZAKAT"],
	},
	{
		id: "cash",
		label: "Cash",
		kind: "watch",
		icon: "banknote",
		categories: ["CASH"],
	},
	{
		id: "other",
		label: "Uncategorised",
		kind: "watch",
		icon: "circle-help",
		categories: ["OTHER"],
	},
] as const satisfies readonly {
	id: string;
	label: string;
	kind: EnvelopeKind;
	icon: string;
	categories: readonly CategoryCode[];
}[];

export type EnvelopeId = (typeof ENVELOPES)[number]["id"];
/** Categories outside every envelope: INCOME, SAVINGS, DEBT, TRANSFER (not consumption). */

// ---------------------------------------------------------------------------------------------
// The snapshot: everything the engine needs, loaded by data/loadSnapshot(owner).
// ---------------------------------------------------------------------------------------------

/** What a pocket is for. The main account is the one salary lands on. */
export type AccountRole =
	| "main"
	| "emergency"
	| "project" // one big thing saved for over years: a wedding, a move, a home
	| "zakat"
	| "tax"
	| "travel"
	| "purchases"
	| "spending" // money set aside for bills paid from the main account later: still spendable, never savings
	| "other"; // not set yet (a pocket derived from the main account's lines starts here)

export interface AccountRow extends BankAccount {
	role: AccountRole;
	/** booked balance now */
	balanceCents: Cents;
	availableCents: Cents | null;
}

export interface TxRow extends BankTransaction {
	category: CategoryCode;
	envelope: EnvelopeId | null; // null for INCOME, SAVINGS, DEBT, TRANSFER
	/** 0..1 from the categoriser, 1 when the person chose it */
	confidence: number;
	userCategorized: boolean;
	note: string | null;
	/** the pocket the person picked for a move the bank line does not name (src/bank/pockets.ts) */
	pocketId?: string;
	/** one-off income or spending kept out of the running savings rate (paid leave, profit share, a planned big purchase) */
	exceptional: boolean;
	/** income: salary detected */
	isSalary: boolean;
	/** money sent to repay the loan (matched by settings.loan.matchers or set by hand) */
	isDebtRepayment: boolean;
	/** they said themselves whether it repays the loan */
	debtUserSet?: boolean;
	/** when a line that came from no bank was written: what was said to be on the account that day may hold
	 * it already */
	writtenAt?: string;
}

export interface DailyBalance {
	accountId: string;
	day: Day;
	amountCents: Cents; // end of day booked balance
}

export interface PlanLine {
	envelope: EnvelopeId;
	amountCents: Cents;
}

export interface PlanVersion {
	id: string;
	/** first budget month this version applies to */
	effectiveMonth: MonthKey;
	lines: PlanLine[];
	/** promised every month: pockets (savings goals) */
	savingsTargetCents: Cents;
	/** promised every month: the loan */
	debtTargetCents: Cents;
	expectedNetCents: Cents; // the pay expected; 0: not known yet
	reason: string;
	createdAt: string; // ISO
	/** what wrote it: a plan change, a one-off move between envelopes for one month, or the version
	 * that puts the plan back the month after a move. Never inferred from `reason` (free text).
	 * Absent on old rows: "plan". */
	kind?: "plan" | "move" | "move_revert";
}

export type NisabBasis = "silver" | "gold";

/** Without a bank: what they said was on the account they pay from. The figures start from the latest. */
export interface ToldBalance {
	cents: Cents;
	/** the day it was on the account, and when they said it */
	day: Day;
	at: string;
	/** what had still to leave it before the next pay (no pay to come: in the month after); null: they do
	 * not know */
	toLeaveCents: Cents | null;
	/** said on a pay day or just after it: was that pay in it? Absent: nobody said, and it is taken as in it,
	 * the lower figure */
	payIn?: boolean;
	/** days of charges that are not taken off, by their word: it did not leave, or, for a day to come, it has
	 * left already (charges.ts) */
	notLeft?: { what: string; day: Day }[];
}

export interface Settings {
	/** the first one is the day the app started to count for them */
	balances?: ToldBalance[];
	/** What the plan does not say of their home. `guessed`: its amount is an estimate of ours, nobody told it.
	 * `day`: the day of the month it leaves, when they said it; a line that was written says it better. */
	home?: { guessed?: boolean; day?: number | null };
	payday: {
		/** day of month (1..31) or the last business day */
		rule: number | "last_business_day";
		/** A pay that does not come once a month. The month then starts on the 1st, and `rule` says nothing.
		 * Absent: once a month, on `rule`, and that day opens the month. */
		rhythm?: {
			/** month: once a month, the day is not known. changes: neither the day nor the amount.
			 * none: no pay at the moment */
			every: "two_weeks" | "week" | "twice" | "month" | "changes" | "none";
			/** two_weeks, week: a day it came, the others are counted from it */
			from?: Day | null;
			/** twice: its two days of the month (31: the last one) */
			days?: [number, number] | null;
			/** what one pay brings, for who told it that way */
			eachCents?: Cents | null;
		} | null;
		/** salary below this is not a payday (avoids refunds starting a month) */
		minSalaryCents: Cents;
		employerHints: string[]; // who pays, as the bank writes it. Empty: any regular pay large enough
		/** who sent money that is not their pay, as they said when they were asked (merchantKey) */
		notPay?: string[];
		/** no pay is waited for up to this day: they said the last one did not come, or changed its day */
		settledDay?: Day | null;
	};
	/** the day the app started to count for them */
	writtenSince?: Day;
	bufferCents: Cents; // kept out of safe-to-spend, default 10000
	mealVouchersMonthlyCents: Cents; // meal vouchers, counted in income and in groceries (spent on the separate card)
	/** the meal vouchers of one budget month when they differ from mealVouchersMonthlyCents (days off, leftover
	 * vouchers): 0 is no vouchers that month. Absent on old rows and for the months never set. */
	mealVouchersByMonth?: Record<MonthKey, Cents>;
	hourlyRateCents: Cents; // real net hourly pay, for "hours of life"
	/** One debt with a person or a lender. No name or an amount of 0: nothing about a loan shows. */
	loan: {
		/** as it reads in a sentence: "Sam", "my sister", "the car loan" */
		name: string;
		/** what was owed on startDay: repayments count from that day on */
		initialCents: Cents;
		startDay: Day;
		/** the schedule agreed, month by month */
		plan: { month: MonthKey; amountCents: Cents }[];
		matchers: string[]; // names or IBAN fragments that identify a repayment transfer
		/** what goes back each month while nobody knows what is left of it (it is then paid from the bills line) */
		monthlyCents?: Cents;
	};
	/** The person's own rules, off for someone who did not ask for them. */
	rules: {
		/** never anything with interest, received or paid */
		interestFree: boolean;
		/** follow what is owed in zakat */
		zakat: boolean;
	};
	/** Read only when rules.zakat is on. */
	zakat: {
		/** null until they decide with the person they ask: then both readings are shown */
		nisab: NisabBasis | null;
		continuity: "strict" | "start_end" | null;
		deductDebts: boolean | null;
		/** the price of a gram, in whole units of the currency. null: not given yet, no nisab is shown */
		goldPerGram: number | null;
		silverPerGram: number | null;
		pricesAsOf: Day | null;
		hawlStart: Day | null; // set by the engine's suggestion once confirmed, or by hand
		paidThisHawl: boolean;
	};
	/** The levels of the emergency fund, the smallest first. The first one comes before everything else. */
	emergencyLevels: { label: string; cents: Cents }[];
}

export type GoalKind =
	| "emergency" // the emergency fund (levels)
	| "debt" // the loan, computed from repayments, read only here
	| "purchase" // planned purchases
	| "provision" // tax provision, travel
	| "project"
	| "custom";

export interface Goal {
	id: string;
	kind: GoalKind;
	name: string;
	targetCents: Cents;
	targetDay: Day | null;
	/** pocket whose balance is the progress; else manual contributions */
	accountId: string | null;
	/** manual amount already set aside when no pocket */
	manualCents: Cents;
	/** shown dimmed until this day */
	activeFrom: Day | null;
	priority: number; // 1 first
	note: string | null;
	archived: boolean;
}

export type ManualKind =
	| "debt_repayment" // the loan repaid outside the bank (cash)
	| "asset" // cash at home, gold, a balance outside the bank
	| "income" // income outside the bank
	| "expense"; // spending outside the bank (cash already withdrawn is NOT re-counted)

export interface ManualEntry {
	id: string;
	kind: ManualKind;
	day: Day;
	amountCents: Cents; // positive
	label: string;
	envelope: EnvelopeId | null;
	note: string | null;
}

/** A change to a line that was written here (never one of the bank); what is left out stays. */
export interface EditLineInput {
	txId: string;
	kind?: "income" | "expense";
	day?: Day;
	amountCents?: Cents; // positive
	label?: string;
}

/** Many lines at once, from a file the bank let the person download. */
export interface ImportInput {
	lines: {
		day: Day;
		/** signed, as on the bank's statement: negative is money out */
		amountCents: Cents;
		label: string;
		/** as the assistant knows the shop: above the app's own guess, under the person's rules, and kept
		 * for the next file. Left out: the app sorts the line as it sorts the bank's */
		category?: CategoryCode | null;
		note?: string | null;
	}[];
	/** says what would be written, writes nothing */
	dryRun?: boolean;
	/** write the ones that look like a line already here too */
	addSimilar?: boolean;
	/** write the lines given even when the very same day, amount and words are here: another payment */
	addSame?: boolean;
	/** the balance the file ends with, and its day: said as they would say it */
	balance?: { cents: Cents; day: Day };
}

/** A charge still to leave on a day that is known, more than some days ahead. */
export interface DatedCharge {
	/** as an answer names it (`leftAlready`) */
	what: string;
	day: Day;
	/** "Your home of Wed 19 Aug", or the name on their line */
	label: string;
	amountCents: Cents;
	/** the name is a text of their bank */
	seen: boolean;
}

/** What is on the account they pay from, as they say it. */
export interface SayBalanceInput {
	/** below zero when it is. Left out: the last one they told, to say more about it */
	cents?: Cents;
	/** today when left out */
	day?: Day;
	/** what must still leave before the next pay, for who says it; null: worked out from what they told and
	 * wrote. Left out: what they said before, less what left since */
	toLeaveCents?: Cents | null;
	/** the pay of that day or the days just before: in it, or still to come */
	payIn?: boolean;
	/** the day of the month their home leaves */
	homeDay?: number;
	/** a charge that did not leave on its day, since the last balance: it is no longer taken off */
	notLeft?: { what: string; day: Day };
	/** charges of a day to come that have left already: they are not kept */
	leftAlready?: { what: string; day: Day }[];
}

/** Who said the category of a shop: a rule of the person, the assistant now or in an earlier file, the
 * app's own guess, or nobody. */
export type SortedBy =
	| "person"
	| "assistant"
	| "remembered"
	| "guess"
	| "nobody";

export interface SortedShop {
	merchant: string;
	count: number;
	/** signed */
	cents: Cents;
	category: CategoryCode;
	by: SortedBy;
}

/** A line of the file with the amount and the days of another one: likely the same payment. */
export interface SimilarLine {
	day: Day;
	amountCents: Cents;
	label: string;
	like: { id: string; day: Day; label: string };
}

export interface ImportResult {
	dryRun: boolean;
	read: number;
	/** written now, or that would be */
	newCount: number;
	/** the very same line, from the same file read before */
	knownCount: number;
	/** those: two equal payments of one day look like one file read twice */
	known: SimilarLine[];
	similar: SimilarLine[];
	/** the new ones by shop and category, those nobody sorted first */
	shops: SortedShop[];
	/** of the new ones */
	inCents: Cents;
	outCents: Cents;
	from: Day;
	to: Day;
	/** the balance of the file that counts from now on */
	balance: ToldBalance | null;
	/** lines of the day they said their balance: taken as already in it, so the balance is asked again */
	askBalance: boolean;
}

/** One payment the person wrote and their bank brought too. */
export interface TwiceWritten {
	written: TxRow;
	bank: TxRow;
}

export interface ExpectedEvent {
	id: string;
	direction: "in" | "out";
	day: Day; // expected date
	amountCents: Cents;
	label: string; // "Yearly bonus", "Passport"
	exceptional: boolean;
	/** matched to a real transaction once it lands */
	matchedTxId: string | null;
}

export interface MonthClose {
	month: MonthKey;
	closedAt: string;
	incomeCents: Cents;
	spentCents: Cents;
	savedCents: Cents; // pockets
	debtRepaidCents: Cents;
	exceptionalInCents: Cents;
	savingsRate: number; // 0..1
	netWorthCents: Cents;
	emergencyMonths: number;
	envelopes: { envelope: EnvelopeId; planCents: Cents; spentCents: Cents }[];
	verdict: StatusLevel;
	label: string | null; // "Moving month": a label instead of a colour
}

export interface ReviewAnswer {
	month: MonthKey;
	envelope: EnvelopeId;
	worthIt: "more" | "same" | "less";
}

export interface NudgeLogEntry {
	key: string; // stable per rule and occurrence, e.g. "C1:going_out:2026-12"
	firstSeenAt: string;
	pushedAt: string | null;
	dismissedAt: string | null;
}

export interface Snapshot {
	owner: string;
	now: string; // ISO instant
	today: Day; // in the person's time zone
	/** how amounts and dates are written for them */
	style: MoneyStyle;
	/** ISO 3166: which days are bank holidays, when a payday falls on one */
	country: string;
	/** the first day of their week: 1 is Monday, 7 Sunday */
	weekStartsOn: number;
	/** none: no bank, only what the person told and wrote */
	provider: ProviderKind;
	consent: Consent;
	lastSyncAt: string | null;
	accounts: AccountRow[];
	transactions: TxRow[]; // all history, newest first
	/** What is not in the person's currency: no rate is known, so it is in no figure. `accounts`,
	 * `transactions` and `dailyBalances` never hold any of it; the views say how much was left out. */
	foreign: { accounts: AccountRow[]; transactions: TxRow[] };
	dailyBalances: DailyBalance[];
	plans: PlanVersion[]; // sorted by effectiveMonth
	settings: Settings;
	goals: Goal[];
	manual: ManualEntry[];
	expected: ExpectedEvent[];
	closedMonths: MonthClose[];
	reviewAnswers: ReviewAnswer[];
	nudgeLog: NudgeLogEntry[];
	/** where the planned net worth starts: the engine derives every later month from the plan */
	trajectory: { month: MonthKey; netWorthCents: Cents }[];
}

// ---------------------------------------------------------------------------------------------
// Views: what the engine returns, what screens and MCP tools show.
// ---------------------------------------------------------------------------------------------

export type StatusLevel = "good" | "watch" | "alert" | "neutral" | "info";

export interface Metric {
	id: string; // "savings_rate", "emergency_months", "debt_left", "net_worth"; no bank: "spent_written", "to_set_aside"
	label: string;
	valueCents?: Cents;
	value?: number; // ratio or months
	display: string; // formatted for humans: "£34 / day", "37%", "2.1 months"
	status: StatusLevel;
	detail: string; // one short sentence: "until payday on Dec 30"
}

export interface NudgeAction {
	label: string;
	/** where the button goes in the app; MCP shows the label only */
	href?: string;
	/** or a mutation the UI can run directly */
	mutation?:
		| { type: "dismiss"; key: string }
		/** always: every next line of who was paid too */
		| {
				type: "categorize";
				txId: string;
				category: CategoryCode;
				always?: boolean;
		  }
		| { type: "repays_loan"; txId: string; repays: boolean }
		| { type: "is_pay"; txId: string; isPay: boolean }
		/** the pay told for that day: written, or no longer waited for */
		| { type: "pay_came"; day: Day; amountCents: Cents; came: boolean }
		/** the pay of these days, against the last balance they told */
		| { type: "pay_in_balance"; payIn: boolean }
		/** a charge of that day: written, or null, it did not leave */
		| {
				type: "charge_left";
				what: string;
				day: Day;
				left: {
					amountCents: Cents;
					label: string;
					category: CategoryCode;
				} | null;
		  }
		| {
				type: "move_budget";
				from: EnvelopeId;
				to: EnvelopeId;
				amountCents: Cents;
		  };
}

export interface Nudge {
	key: string; // NudgeLogEntry.key
	rule: string; // "R3", "C1", "E3", "F1", "W2"... (src/finance/engine/nudges)
	status: StatusLevel;
	title: string; // short: "Eating out at 140%"
	message: string; // fact with a number, one precise move, a deadline. English, "you", never guilt.
	actions: NudgeAction[];
	/** worth a push notification (urgent rules only: E1, E3, F1, F2, F5, R3) */
	push: boolean;
	win: boolean; // positive reinforcement
	/** bank-derived strings (merchant names, counterparties) quoted verbatim in title or message: untrusted
	 * text the MCP layer wraps. Absent or empty when the nudge quotes none. */
	untrusted?: string[];
}

export interface UpcomingCharge {
	day: Day;
	label: string;
	amountCents: Cents; // positive = going out
	envelope: EnvelopeId | null;
	source: "recurring" | "expected" | "plan";
}

/** Where the figures come from: their bank, the demo's invented one, or what they told and wrote. */
export type MoneySource = "bank" | "demo" | "written";

export interface TodayView {
	month: MonthKey;
	monthStart: Day;
	/** the day after the last one the figures count: the next pay day, or the 1st with a bank for who is not paid once
	 * a month, and for who lives on the plan of a month */
	nextPayday: Day;
	/** the pay opens the month. `next`: the true day of the next pay, null when nobody said it. Without a bank the
	 * end of the month brings no money: the figures count to that pay (`toPay`) or, when its day is not known, to the
	 * day the money has to last to (`about`): about a month */
	pay: { opensMonth: boolean; next: Day | null; toPay?: true; about?: Day };
	daysLeft: number; // until next payday, today included
	safeToSpend: {
		periodCents: Cents;
		perDayCents: Cents;
		weekCents: Cents; // until weekEnd
		/** the last day of the week, as their profile starts it */
		weekEnd: Day;
		paceCents: Cents; // planned flexible per day
		/** never "good" while the month is over its plan (overPlanCents) */
		status: StatusLevel;
		/** how much more than its plan the month has spent, as Month says it in red; 0 when under */
		overPlanCents: Cents;
		/** the arithmetic, for "how is this computed?" */
		breakdown: { label: string; amountCents: Cents }[];
		/** the month is short: below zero while the month's pay is not awaited (engine isShort). The move
		 * rule reads it (no reserved pot pays for another envelope). Always set by the engine. */
		short?: boolean;
		/** without a bank: a charge they told had to leave the account and no line says it. It is taken off, and
		 * the figure is an estimate until a balance is said */
		estimate?: boolean;
		/** nobody wrote for this many days (more than a week): their usual spending is taken off */
		daysAway?: number;
		/** they did not say what must still leave the account: the charges they told stand for it */
		chargesGuessed?: boolean;
	};
	/** without a bank: what the sheet that says the balance starts from */
	balance?: {
		/** what is on the account now, by their word and what was written since */
		thereCents: Cents;
		/** what must still leave before the next pay: as they said, less what left since, or what they told and
		 * their lines show */
		toLeaveCents: Cents;
		/** where that comes from: "700 said on 3 March, nothing written since", or which charges it is */
		toLeaveFrom: string;
		/** they said it, for before the next pay */
		toLeaveSaid: boolean;
		/** the charges that are kept though what they said is less: their day is known (`toLeaveFrom` says it) */
		kept: DatedCharge[];
		/** the ones a word said today would be raised to */
		dated: DatedCharge[];
		/** the pay day a balance said today may hold or not, and no line says; null: nothing to ask */
		payDay: Day | null;
		/** the last balance was said without that answer: the pay is taken as in it */
		payInDoubt: boolean;
	};
	/** no pay to come: the day the money there lasts to on this plan, null when it is years away. Absent for
	 * who has a pay, and while nothing says what they live on */
	lastsUntil?: Day | null;
	/** savings_rate (projected), emergency_months, debt_left or net_worth; without a bank only what is known */
	stars: Metric[];
	nudges: Nudge[]; // at most 3, by severity, wins included when no alert
	upcoming: UpcomingCharge[]; // next 7 days
	freshness: { lastSyncAt: string | null; consent: Consent; stale: boolean };
	/** the demo bank: nobody's real money */
	isDemo: boolean;
	source: MoneySource;
	/** without a bank, and until they say what is on the account, there is no figure to give: the breakdown is
	 * then empty */
	needsBalance: boolean;
	/** what the person wrote or gave from a file this month: how many lines, the last day of one, and those
	 * of today */
	written: {
		count: number;
		lastDay: Day | null;
		/** the last day they said a balance or wrote a line, of any month */
		lastWord: Day | null;
		/** nothing was ever written, this month or before */
		never: boolean;
		today: Pick<
			TxRow,
			| "id"
			| "merchant"
			| "description"
			| "amountCents"
			| "bookingDate"
			| "category"
		>[];
	};
	/** what the plan of the month starts from: 0 when it was never said. irregular: money comes when it comes,
	 * no pay is expected, and living is what they live on in a month. planned: a pay, or that, is known */
	told: {
		payCents: Cents;
		homeCents: Cents;
		livingCents: Cents;
		irregular: boolean;
		planned: boolean;
	};
	/** money in other currencies this month, in no figure here: a sentence, null when there is none */
	leftOut: string | null;
}

export interface EnvelopeStatus {
	envelope: EnvelopeId;
	label: string;
	kind: EnvelopeKind;
	planCents: Cents;
	spentCents: Cents;
	/** what the envelope holds this month before any spending: provisions carry-over + plan, the others
	 * their plan */
	availableCents: Cents;
	/** what is left: available minus spent, negative once over (a provision over its pot too). The figure
	 * to show as "left". Always set by the engine. */
	leftCents?: Cents;
	/** one-off moves this month (+ moved in, − moved out). `planCents` includes them: the plan to show is
	 * `planCents - movedCents`, with "moved in/out" beside it (a provision's line can go below zero after
	 * a move out of its carry-over). Always set by the engine. */
	movedCents?: Cents;
	progress: number; // spent / plan
	pace: number; // spent / expected by today
	projectedCents: Cents; // end of month
	status: StatusLevel;
	note: string | null; // "covered by Unexpected"
	/** over plan: the envelope the engine recommends to cover it (the one `note` names), never going_out,
	 * always one the move rule allows this month (in the Month view: a short month names no reserved pot)
	 * and never promised more than it has free once its other covers are counted. Always set by the engine
	 * (null when nothing to cover or nothing may cover it). */
	coverFrom?: EnvelopeId | null;
	/** groceries only, when the meal vouchers count that month: the part of planCents and spentCents that
	 * is the meal voucher card (the plan line itself is on the main account; spent is estimated pro rata) */
	mealVouchers?: { planCents: Cents; spentCents: Cents };
}

export interface MonthFlow {
	inCents: Cents;
	outCents: Cents; // consumption
	setAsideCents: Cents; // pockets + the loan
	netCents: Cents;
	exceptionalInCents: Cents;
	exceptionalOutCents: Cents;
}

export interface MonthView {
	/** written: only what was told and written, so a month of the past is not judged */
	source?: MoneySource;
	month: MonthKey;
	start: Day;
	end: Day; // day before next payday (expected)
	isCurrent: boolean;
	/** it goes from one pay day to the next; false: from the 1st to its last day */
	byPay: boolean;
	/** the current month is short (safe to spend below zero): the move rule then lets no reserved pot
	 * (Unexpected, the family pot, Giving) pay for another envelope, and the envelopes' coverFrom already
	 * follows it. Always false for another month. Always set by the engine. */
	short?: boolean;
	daysElapsed: number;
	daysTotal: number;
	/** days left of the month, until payday when a pay opens it, today included (0 for a past month).
	 * Always set by the engine. */
	daysLeft?: number;
	flow: MonthFlow;
	savingsRate: {
		actual: number;
		projected: number;
		target: number;
		status: StatusLevel;
	};
	fixedShare: number;
	envelopes: EnvelopeStatus[];
	topExpenses: {
		txId: string;
		day: Day;
		merchant: string;
		amountCents: Cents;
		envelope: EnvelopeId | null;
	}[];
	/** the envelopes and merchants explaining 80% of the gap to plan */
	explanation: string[];
	/** merchant names (bank text, untrusted) quoted in `explanation`. Always set by the engine. */
	explanationUntrusted?: string[];
	toReview: number; // uncategorised or low-confidence transactions
	/** without a bank: what two balances they told show and no line says. Money out, or in when below zero;
	 * it is in `flow` too. Absent when there is none. */
	notWrittenCents?: Cents;
	/** money in other currencies this month, in no figure here: a sentence, null when there is none */
	leftOut: string | null;
	plan: PlanVersion;
	/** expected net minus plan lines, savings and debt targets (meal vouchers count on both sides, so they cancel);
	 * negative when the plan promises more than the salary. Always set by the engine. */
	unallocatedCents?: Cents;
}

export interface GoalStatus {
	/** no bank, and nothing said to be set aside: what is saved already is not known, not zero */
	savedUnknown?: boolean;
	goal: Goal;
	currentCents: Cents;
	progress: number;
	/** emergency levels: what the plan's own transfers do not bring by the target day, per month */
	neededPerMonthCents: Cents | null;
	/** what neededPerMonthCents means, in words ("£120 a month on top of the plan's transfers" for an
	 * emergency level, whose plan transfers already count); null without it. Always set by the engine. */
	neededText?: string | null;
	actualPerMonthCents: Cents; // average of the last 3 months
	projectedDay: Day | null;
	/** where projectedDay comes from: "plan" (the plan's projection: emergency levels, money on its way, the
	 * loan's schedule) or "pace" (the last 3 months); null without a date */
	projectedBasis?: "plan" | "pace" | null;
	status: StatusLevel;
	active: boolean;
	milestones?: { label: string; cents: Cents; reached: boolean }[];
}

export interface DebtView {
	name: string;
	initialCents: Cents;
	repaidCents: Cents;
	leftCents: Cents;
	progress: number;
	plannedLeftCents: Cents; // per the plan at today
	monthsLeftAtPace: number | null;
	projectedPayoffMonth: MonthKey | null;
	/** where projectedPayoffMonth comes from: the plan's end (before it starts, or on or ahead of it) or the
	 * pace of the last 3 months. Always set by the engine. */
	payoffBasis?: "plan" | "pace" | "repaid" | null;
	status: StatusLevel;
	payments: { day: Day; amountCents: Cents; source: "bank" | "manual" }[];
}

export interface ZakatReading {
	basis: NisabBasis;
	nisabCents: Cents;
	zakatableCents: Cents;
	aboveNisab: boolean;
	hawlStart: Day | null; // first day above nisab per the continuity rule
	dueDay: Day | null; // hawlStart + 354 days
	estimatedDueCents: Cents; // 2.5%
}

export interface ZakatView {
	decided: boolean; // settings complete
	readings: ZakatReading[]; // one if decided, both otherwise
	/** while deductDebts is undecided: the same readings with the loan deducted */
	withDebtsDeducted?: ZakatReading[];
	/** the continuity rule the readings use: the person's choice, or start_end while undecided */
	continuityUsed?: "strict" | "start_end";
	/** they chose the continuity rule (false: continuityUsed is the start_end default while undecided) */
	continuityChosen?: boolean;
	/** null: no gold or silver price given yet, so no reading */
	pricesAsOf: Day | null;
	deductedDebtCents: Cents;
	status: StatusLevel;
	message: string;
}

export interface GoalsView {
	goals: GoalStatus[];
	/** null: no loan */
	debt: DebtView | null;
	/** null: the person does not follow zakat (settings.rules.zakat) */
	zakat: ZakatView | null;
}

export interface RecurringItem {
	merchant: string;
	envelope: EnvelopeId | null;
	amountCents: Cents; // latest
	cadence: "weekly" | "monthly" | "yearly";
	annualCents: Cents;
	lastDay: Day;
	nextDay: Day;
	priceChange: { fromCents: Cents; toCents: Cents } | null;
	isNew: boolean; // first seen within the last 2 cycles
	stopped: boolean; // missed 2 cycles
	/** a stopped charge replaced by a new one in the same envelope (one gym by another): that charge's
	 * merchant, bank text to show as untrusted data; null otherwise. Nothing came back in the plan then. */
	replacedBy?: string | null;
}

export interface HistoryPoint {
	month: MonthKey;
	incomeCents: Cents;
	spentCents: Cents;
	savedCents: Cents;
	debtRepaidCents: Cents;
	savingsRate: number;
	netWorthCents: Cents;
	plannedNetWorthCents: Cents | null;
	emergencyMonths: number;
	verdict: StatusLevel; // good | watch | neutral only: never retro red
	label: string | null;
	/** a month without a salary (its label says "No salary"): screens test this, never the label */
	noSalary?: boolean;
}

export interface ReviewView {
	month: MonthKey; // the month being reviewed (last closed, or current if asked)
	/** the months go from one pay day to the next */
	byPay: boolean;
	/** without a bank, nothing was written of this month: there is nothing to look back on */
	unwritten?: boolean;
	verdict: { status: StatusLevel; sentence: string };
	questions: {
		envelope: EnvelopeId;
		label: string;
		planCents: Cents;
		spentCents: Cents;
		hours: number;
		answer: ReviewAnswer["worthIt"] | null;
	}[];
	win: string | null;
	lesson: string | null;
	/** merchant names (bank text, untrusted) quoted in `lesson`. Always set by the engine. */
	lessonUntrusted?: string[];
	suggestedDecision: string | null;
	/** the plan change behind suggestedDecision, when it is one (null for advice only, e.g. "keep £200
	 * and plan one outing less a week"): screens show Apply only when this is set and fill Edit plan
	 * from it */
	suggestedChange?: {
		fromMonth: MonthKey;
		envelope: EnvelopeId;
		amountCents: Cents;
		donor: EnvelopeId | null;
		donorAmountCents: Cents | null;
	} | null;
	toConfirm: TxRow[]; // at most 10
	progressLine: string; // the month in one line, to paste in a journal
	history: HistoryPoint[]; // last 12 months, oldest first
	successCount: { good: number; total: number }; // "x good months out of the last 12"
}

export interface WeeklyCheckin {
	weekStart: Day;
	safePerDayCents: Cents;
	lastWeekSpentCents: Cents;
	lastWeekPaceCents: Cents;
	upcoming: UpcomingCharge[];
	toReview: number;
	nudge: Nudge | null;
}

export type AffordVerdict =
	| "yes"
	| "yes_from_envelope" // fits if it comes out of another envelope
	| "wait" // fits after a date (payday, goal reached), or after some months of saving when none is sure
	| "choice" // no pay to come: the money is there, over the month's plan, and it then lasts less long
	| "no"; // only by touching the emergency fund

export interface AffordAnswer {
	verdict: AffordVerdict;
	amountCents: Cents;
	envelope: EnvelopeId | null;
	fromEnvelope: EnvelopeId | null;
	waitUntil: Day | null;
	/** a wait nothing can put a day on: how many months of setting `aMonthCents` aside for it */
	waitMonths?: { months: number; aMonthCents: Cents } | null;
	/** choice: until when the money there lasts on the plan, without the purchase and with it (null: years) */
	lasts?: { before: Day | null; after: Day | null };
	/** the wait date comes from the savings projection (not from payday): an estimate */
	waitIsEstimate?: boolean;
	hoursOfLife: number;
	/** nobody said what an hour of theirs is worth: 160 hours a month are supposed */
	hoursSupposed?: boolean;
	/** yes_from_envelope: every other envelope the purchase takes from this month, in order, and how much
	 * (the envelope's own part is the amount minus these). A dated yes that leans on next month's other
	 * envelopes or on a smaller savings transfer this month: those parts, "savings" for the transfer, each
	 * with its month. A yes now from a pot whose share of the month's gap the savings transfer then closes:
	 * that part as "savings", this month (savingsCutCents). Empty otherwise. Always set by the engine. */
	takes?: {
		envelope: EnvelopeId | "savings";
		amountCents: Cents;
		month: MonthKey;
	}[];
	effects: {
		label: string;
		beforeCents: Cents;
		afterCents: Cents;
		/** what the row is about, so screens never parse `label` */
		kind?: "safe_to_spend" | "envelope" | "donor" | "emergency" | "goal";
		/** the envelope row exists because no envelope was named (the engine checked its default) */
		defaulted?: boolean;
	}[];
	/** the reasons for people. Never contains the hours sentence (see hoursOfLife) nor the shortfall
	 * (see shortfall): screens show those from the fields below. */
	reasons: string[];
	alternatives: string[];
	/** how much the current month is already short (safe to spend below zero), 0 when it is not */
	shortfallCents?: Cents;
	/** set when the month is short and the purchase is for now: the lead sentence ("You are still
	 * £143 short this month.") and how to close the gap (null when no option), as separate strings;
	 * `card`: Today shows the shortfall card (R3), so a screen may point to it instead of repeating the
	 * option (false once dismissed) */
	shortfall?: { lead: string; option: string | null; card?: boolean } | null;
	/** a wait that counts on moving that much less to savings this month (part of a pot's share of the
	 * month's gap), which delays a fund or the goals: 0 when buying on `waitUntil` delays nothing */
	waitSavingsCutCents?: Cents;
	/** how much less goes to savings this month because of this purchase, for any verdict (a yes from a
	 * pot included), 0 when none */
	savingsCutCents?: Cents;
	/** what a smaller savings transfer pushes back ("the emergency fund", "your savings" or "the savings
	 * goals"), null when savingsCutCents is 0. When it is the emergency fund, the "emergency" effect row
	 * shows the fund after this month's transfer, with and without the cut. */
	savingsCutDelays?: string | null;
	/** the purchase is for the current budget month (not a later date) */
	forNow?: boolean;
	/** a yes that safe to spend pays, not the envelope: how far over its plan the envelope ends, 0 when it
	 * holds the price. Never said as "it fits in the envelope". Always set by the engine. */
	overEnvelopeCents?: Cents;
	/** what the answer rests on when it is not their bank: the demo, or what they told and wrote. Always set
	 * by the engine. */
	basis?: string | null;
	source?: MoneySource;
}

export interface TransactionQuery {
	q?: string;
	envelope?: EnvelopeId | "none";
	category?: CategoryCode;
	accountId?: string;
	from?: Day;
	to?: Day;
	minCents?: number; // absolute value, in the person's currency: a line in another one never matches
	maxCents?: number;
	toReview?: boolean;
	limit?: number; // default 50, max 200
	cursor?: string;
}

export interface TransactionPage {
	items: TxRow[];
	totalCount: number;
	sumCents: Cents; // signed sum of the matching set, in the person's currency
	/** the same for the lines in other currencies, each on its own: never in sumCents */
	otherSums: { currency: string; cents: Cents }[];
	nextCursor: string | null;
}

/** What a person asked for and what they did not: a line, a card or a word about something that is not
 * theirs is never shown. The engine's views follow it already. */
export interface Shown {
	/** the name of the loan as it reads in a sentence; null: no loan */
	loan: string | null;
	/** who a repayment goes to, as it reads in a sentence. Said as soon as a payment is known, before what is left
	 * of it: null, no loan */
	repays: string | null;
	zakat: boolean;
	interestFree: boolean;
	mealVouchers: boolean;
	/** no bank is connected: the lines are theirs to write */
	written?: boolean;
	/** no pay to count on: none is asked, expected nor shared */
	noPay?: boolean;
	/** the day of their last balance, while nobody said if the pay is in it. Money in of that day worth `from` or
	 * more may be that pay: it is asked while it is written */
	askPayIn?: { day: Day; from: Cents };
}

export function shownFor(s: Settings): Shown {
	const name = s.loan.name.trim();
	const loan = name && s.loan.initialCents > 0 ? name : null;
	const last = (s.balances ?? []).reduce<ToldBalance | null>(
		(a, b) => (a && a.day > b.day ? a : b),
		null,
	);
	return {
		loan,
		repays: loan ?? (s.loan.monthlyCents ? name || "your loan" : null),
		zakat: s.rules.zakat,
		interestFree: s.rules.interestFree,
		mealVouchers:
			s.mealVouchersMonthlyCents > 0 ||
			Object.values(s.mealVouchersByMonth ?? {}).some((c) => c > 0),
		...(isIrregular(s.payday.rhythm)
			? { noPay: true }
			: last &&
				last.payIn === undefined && {
					askPayIn: { day: last.day, from: s.payday.minSalaryCents },
				}),
	};
}

// ---------------------------------------------------------------------------------------------
// The engine (pure). Implemented in src/finance/engine/index.ts.
// ---------------------------------------------------------------------------------------------

export interface Engine {
	monthOf(s: Snapshot, day: Day): { month: MonthKey; start: Day; end: Day };
	today(s: Snapshot): TodayView;
	month(s: Snapshot, month?: MonthKey): MonthView;
	goals(s: Snapshot): GoalsView;
	recurring(s: Snapshot): RecurringItem[];
	history(s: Snapshot, months?: number): HistoryPoint[];
	review(s: Snapshot, month?: MonthKey): ReviewView;
	weekly(s: Snapshot): WeeklyCheckin;
	canIAfford(
		s: Snapshot,
		q: {
			amountCents: Cents;
			envelope?: EnvelopeId;
			day?: Day;
			goalId?: string;
		},
	): AffordAnswer;
	nudges(s: Snapshot): Nudge[]; // all active, unfiltered, sorted by severity
	closeMonth(s: Snapshot, month: MonthKey): MonthClose;
	planFor(s: Snapshot, month: MonthKey): PlanVersion;
}

// ---------------------------------------------------------------------------------------------
// The service (data side). Implemented in src/server/finance/service.server.ts, used by the server
// functions and by the tools, so a screen and the assistant always do the same thing.
// ---------------------------------------------------------------------------------------------

export interface FinanceService {
	snapshot(): Promise<Snapshot>;
	// reads (thin wrappers: load snapshot, call the engine)
	today(): Promise<TodayView>;
	month(month?: MonthKey): Promise<MonthView>;
	goals(): Promise<GoalsView>;
	recurring(): Promise<RecurringItem[]>;
	review(month?: MonthKey): Promise<ReviewView>;
	weekly(): Promise<WeeklyCheckin>;
	canIAfford(q: {
		amountCents: Cents;
		envelope?: EnvelopeId;
		day?: Day;
		goalId?: string;
	}): Promise<AffordAnswer>;
	transactions(q: TransactionQuery): Promise<TransactionPage>;
	settings(): Promise<Settings>;
	plans(): Promise<PlanVersion[]>;
	/** every account, those in another currency included: read `currency` before adding balances up */
	accounts(): Promise<AccountRow[]>;
	// writes
	categorize(input: {
		txId: string;
		category: CategoryCode;
		always: boolean;
	}): Promise<TxRow>;
	setNote(input: { txId: string; note: string | null }): Promise<TxRow>;
	/** which pocket a move left or reached, when the bank line does not say; null: not known */
	setPocket(input: { txId: string; pocketId: string | null }): Promise<TxRow>;
	markDebtRepayment(input: {
		txId: string;
		isDebtRepayment: boolean;
	}): Promise<TxRow>;
	/** Money in that may be their pay: what they answer holds for this sender from now on. */
	sayPay(input: { txId: string; isPay: boolean }): Promise<TxRow>;
	setExceptional(input: { txId: string; exceptional: boolean }): Promise<TxRow>;
	updatePlan(input: {
		fromMonth: MonthKey;
		lines?: PlanLine[];
		savingsTargetCents?: Cents;
		debtTargetCents?: Cents;
		expectedNetCents?: Cents;
		/** no pay to count on: what an ordinary month costs them, the home included. The plan is shared out
		 * from it */
		livingCents?: Cents;
		reason: string;
	}): Promise<PlanVersion>;
	moveBudget(input: {
		month: MonthKey;
		from: EnvelopeId;
		to: EnvelopeId;
		amountCents: Cents;
	}): Promise<PlanVersion>;
	/** An income or an expense becomes a line of Activity, on no account; the others are kept apart. The
	 * category is more precise than the envelope. */
	recordManual(
		input: Omit<ManualEntry, "id"> & {
			category?: CategoryCode | null;
			/** an expense paid with cash taken out before: the account already lost it */
			fromCash?: boolean;
		},
	): Promise<ManualEntry>;
	deleteManual(id: string): Promise<void>;
	/** The three below touch only lines that were written here, never one of the bank. */
	editLine(input: EditLineInput): Promise<TxRow>;
	/** how many went */
	removeLines(input: { ids: string[] }): Promise<number>;
	importLines(input: ImportInput): Promise<ImportResult>;
	/** Without a bank: the figures start from it. */
	sayBalance(input: SayBalanceInput): Promise<ToldBalance>;
	setGoal(
		input: Partial<Goal> & { name: string; targetCents: Cents; kind: GoalKind },
	): Promise<Goal>;
	archiveGoal(id: string): Promise<void>;
	addExpected(
		input: Omit<ExpectedEvent, "id" | "matchedTxId">,
	): Promise<ExpectedEvent>;
	deleteExpected(id: string): Promise<void>;
	/** The role of an account, and the name of a pocket derived from the main account's lines (the
	 * bank gives it no name). */
	setAccountRole(input: {
		accountId: string;
		role: AccountRole;
		name?: string;
	}): Promise<AccountRow>;
	updateSettings(patch: SettingsPatch): Promise<Settings>;
	answerReview(input: ReviewAnswer): Promise<void>;
	dismissNudge(key: string): Promise<void>;
	syncNow(opts?: {
		attended?: { ipAddress: string; userAgent?: string };
	}): Promise<{ added: number; updated: number; lastSyncAt: string }>;
}

export type DeepPartial<T> = {
	[K in keyof T]?: T[K] extends object
		? T[K] extends unknown[]
			? T[K]
			: DeepPartial<T[K]>
		: T[K];
};

/** A change to the settings: only the fields given change. In mealVouchersByMonth, a month set to null goes
 * back to the monthly default (its own amount is removed). */
export type SettingsPatch = DeepPartial<
	Omit<Settings, "mealVouchersByMonth">
> & {
	mealVouchersByMonth?: Record<MonthKey, Cents | null>;
};
