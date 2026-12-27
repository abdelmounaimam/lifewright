// Every transaction (and manual entry) classified once: regular income, exceptional income, consumption,
// set aside (pockets, repayments), money lent. Expected events are matched to the transactions that fulfil them,
// so paid leave inside the last pay or the profit share stay out of the running savings rate.

import { addDays, daysBetween } from "@lifewright/app/dates";

import { merchantKey } from "#/bank/merchant";
import type { BankTransaction } from "#/bank/types";
import { isPaidInCash, WRITTEN_ACCOUNT } from "#/bank/written";

import type {
	Cents,
	Day,
	EnvelopeId,
	ExpectedEvent,
	ManualEntry,
	MonthKey,
	PlanLine,
	PlanVersion,
	Settings,
	Snapshot,
	TxRow,
} from "../contract";
import { envelopeOf } from "../envelopes";
import { notWritten, settledOn } from "./balance";
import {
	type BudgetMonth,
	type Calendar,
	isPay,
	NEAR_PAY_DAYS,
	readMoneyIn,
} from "./months";
import { type MonthPay, PART_OF_PAY, stillExpected } from "./pay";
import type { Recurring } from "./recurring";
import { isIrregular, PAYS_A_MONTH, payDays } from "./rhythm";
import { norm, scaleOf } from "./util";

export interface Entry {
	tx: TxRow | null;
	manual: ManualEntry | null;
	day: Day;
	envelope: EnvelopeId | null;
	/** regular income (salary and other) */
	income: Cents;
	salary: Cents;
	exceptionalIn: Cents;
	/** consumption, positive out, negative for refunds */
	spend: Cents;
	exceptionalOut: Cents;
	/** to pockets, net of pull-backs */
	saved: Cents;
	debtRepaid: Cents;
	loanIn: Cents;
	expectedId: string | null;
	interest: boolean;
	/** no line says it: the balances they told do */
	notWritten?: true;
}

const INTEREST_WORD = /\b(interets?|interest|dividends?|return)\b/;
/** How banks label the interest they credit on a savings pocket or account. */
const BANK_INTEREST_RE =
	/\b(savings interest|vault interest|interest earned|interest payment|interets? (du coffre|crediteurs?|verses?|percus?)|flexible (cash )?funds? (interest|return))\b/;

/**
 * Interest credited by the person's own bank (F1): counterparty or merchant is the bank of the consent
 * and the text speaks of interest, or the description is one of the usual interest labels with no third
 * party named. An incoming transfer from anyone else whose reference says "interest"
 * is not interest.
 */
export function isBankInterest(
	tx: Pick<
		TxRow,
		| "amountCents"
		| "description"
		| "counterparty"
		| "merchant"
		| "internalTransfer"
	>,
	bankName?: string | null,
): boolean {
	if (tx.amountCents <= 0) return false;
	const bank = norm(bankName);
	const isBank = (x: string | null | undefined) =>
		bank.length >= 3 && `${norm(x)} `.startsWith(`${bank} `);
	const desc = norm(tx.description);
	const fromBank =
		isBank(tx.counterparty) || (!tx.counterparty && isBank(tx.merchant));
	if (fromBank && INTEREST_WORD.test(desc)) return true;
	return BANK_INTEREST_RE.test(desc) && (!tx.counterparty || fromBank);
}

type LoanTx = Pick<
	BankTransaction,
	"description" | "counterparty" | "merchant" | "amountCents"
> &
	Partial<Pick<BankTransaction, "mcc" | "internalTransfer" | "accountId">>;

const TRANSFER_TO =
	/^(to|from|payment (to|from)|virement( a| de)?|transfer (to|from)) /;

function namesLender(tx: LoanTx, settings: Pick<Settings, "loan">) {
	const matchers = settings.loan.matchers
		.map(norm)
		.filter((m) => m.length >= 3);
	if (!matchers.length) return false;
	// whole words, in any alphabet (\b only knows the Latin one): norm leaves one space between words
	const party = ` ${norm(tx.counterparty)} `;
	const desc = `${norm(tx.description)} `;
	// what they wrote, or a file with one text a line, has no lender apart: its name counts anywhere
	if (
		tx.accountId === WRITTEN_ACCOUNT &&
		matchers.some((m) => ` ${desc}`.includes(` ${m} `))
	)
		return true;
	return matchers.some(
		(m) =>
			party.includes(` ${m} `) ||
			// banks that send no counterparty: "To <name>", "Payment from <name>", "Virement <name>"
			(desc.replace(TRANSFER_TO, "").startsWith(`${m} `) &&
				TRANSFER_TO.test(desc)),
	);
}

/**
 * A repayment sent to the loan: an outgoing transfer (never a card payment, which carries an MCC, never
 * an internal move) whose counterparty, or "To <name>" description, names one of settings.loan.matchers
 * as a whole word. Used by the engine and by the data layer's sync.
 */
export function matchesLoan(
	tx: LoanTx,
	settings: Pick<Settings, "loan">,
): boolean {
	if (tx.amountCents >= 0 || tx.mcc || tx.internalTransfer) return false;
	return namesLender(tx, settings);
}

/** Money received from the lender (the loan itself): same matching, incoming, no card. */
export function matchesLoanReceived(
	tx: LoanTx,
	settings: Pick<Settings, "loan">,
): boolean {
	if (tx.amountCents <= 0 || tx.mcc || tx.internalTransfer) return false;
	return namesLender(tx, settings);
}

export function isLoanRepayment(tx: TxRow, settings: Settings): boolean {
	if (tx.amountCents >= 0) return false;
	return (
		tx.isDebtRepayment || (tx.category === "DEBT" && matchesLoan(tx, settings))
	);
}

/**
 * The one rule for the plan version in force for `month`: the last one effective on or before it, the
 * latest made for a tie (versions of the same month apply in the order they were made), else the first
 * version; an empty placeholder (id "empty") when there is no plan at all. Exported from
 * #/finance/engine for the service, the MCP tools and the screens.
 */
export function planFor(plans: PlanVersion[], month: MonthKey): PlanVersion {
	const sorted = [...plans].sort(
		(a, b) =>
			a.effectiveMonth.localeCompare(b.effectiveMonth) ||
			a.createdAt.localeCompare(b.createdAt),
	);
	let pick = sorted[0];
	for (const p of sorted) if (p.effectiveMonth <= month) pick = p;
	return (
		pick ?? {
			id: "empty",
			effectiveMonth: month,
			lines: [],
			savingsTargetCents: 0,
			debtTargetCents: 0,
			expectedNetCents: 0,
			reason: "No plan yet",
			createdAt: "1970-01-01T00:00:00.000Z",
		}
	);
}

/**
 * The one-off moves of `month` per envelope (+ moved in, − moved out): its versions of kind "move" (never
 * told by their reason), each against the version in force just before it was made.
 */
export function oneOffMoves(
	plans: PlanVersion[],
	month: MonthKey,
): Map<EnvelopeId, Cents> {
	const out = new Map<EnvelopeId, Cents>();
	const byTime = [...plans].sort((a, b) =>
		a.createdAt.localeCompare(b.createdAt),
	);
	byTime.forEach((v, i) => {
		if (v.effectiveMonth !== month || v.kind !== "move") return;
		const prior = planFor(byTime.slice(0, i), month);
		if (prior.effectiveMonth > month) return;
		for (const l of v.lines) {
			const was =
				prior.lines.find((x) => x.envelope === l.envelope)?.amountCents ?? 0;
			if (l.amountCents !== was)
				out.set(l.envelope, (out.get(l.envelope) ?? 0) + l.amountCents - was);
		}
	});
	return out;
}

/**
 * The plan of `month` as planned, its one-off moves left out: the version in force minus the month's
 * moves (oneOffMoves). A plan change made in a month that already has moves stores the amount asked plus
 * those moves (the moves keep their effect), so this gives back the amounts asked for.
 */
export function plannedLines(
	plans: PlanVersion[],
	month: MonthKey,
): PlanLine[] {
	const moves = oneOffMoves(plans, month);
	const v = planFor(plans, month);
	return v.lines.map((l) => ({
		envelope: l.envelope,
		amountCents: l.amountCents - (moves.get(l.envelope) ?? 0),
	}));
}

/** How late a payment may land and still be matched to its expected one-off (an overdue one stays
 * counted until then: safe-to-spend.ts overdueExpected). */
export const LATE_MATCH_DAYS = 45;

/** Below this an expected one-off matches within 10 % and 3 days of its date only (matchExpected). */
export const SMALL_MATCH_CENTS = 5_000;

export interface Match {
	event: ExpectedEvent;
	/** part of the transaction that is the event (the rest stays regular) */
	portion: Cents;
	/** matched inside the pay (the excess over the expected net): only `portion` of it is the event */
	insidePay: boolean;
}

/** A line of a recurring charge (recurring.ts): same merchant as a detected item, amount within 10 %. */
function isRecurringLine(t: TxRow, items: Recurring[]): boolean {
	if (t.amountCents >= 0) return false;
	const k = merchantKey(t.merchant);
	return items.some(
		(r) =>
			r.key === k &&
			Math.abs(-t.amountCents - r.amountCents) <= 0.1 * r.amountCents,
	);
}

/**
 * The one rule matching expected one-offs to the transactions that fulfil them, for the engine and for
 * the data layer (sync.server.ts matchExpected persists the new matches). An event already matched keeps
 * its transaction. An open one dated up to 3 days from today looks from 10 days before its date to
 * LATE_MATCH_DAYS after it, at the same direction, never an internal transfer nor a line of a recurring
 * charge (a subscription is not a one-off), a booked line only (the server persists only those), the
 * amount within 30 % up to 3 days from its date, 15 % up to 10 days, 10 % beyond (so a later regular
 * charge is not taken for it); under SMALL_MATCH_CENTS (50, times the scale), 10 % and 3 days either side only. The
 * closest amount wins, then the closest date. A line matches one event at most. An income may instead be
 * paid inside the pay (the excess over the expected net).
 */
export function matchExpected(
	s: Snapshot,
	cal: Calendar,
	recurring: Recurring[],
): Map<string, Match> {
	const out = new Map<string, Match>();
	const byId = new Map(s.transactions.map((t) => [t.id, t]));
	const scale = scaleOf(s);
	const pending = [...s.expected].sort((a, b) => a.day.localeCompare(b.day));
	for (const ev of pending) {
		if (ev.matchedTxId) {
			const t = byId.get(ev.matchedTxId);
			if (t && !out.has(t.id))
				out.set(t.id, {
					event: ev,
					portion: Math.min(ev.amountCents, Math.abs(t.amountCents)),
					insidePay: isPay(t, s),
				});
		}
	}
	for (const ev of pending) {
		if (ev.matchedTxId || ev.day > addDays(s.today, 3)) continue;
		// a small amount is matched only near its day and close to its amount: a line of 20 a week off is
		// more likely another coffee or ticket than the expected one
		const small = ev.amountCents < SMALL_MATCH_CENTS * scale;
		const near = s.transactions.filter((t) => {
			// booked lines only, as the server persists only those (a pending line changes id)
			if (out.has(t.id) || t.internalTransfer || t.status !== "booked")
				return false;
			const lag = daysBetween(ev.day, t.bookingDate);
			return small ? Math.abs(lag) <= 3 : lag >= -10 && lag <= LATE_MATCH_DAYS;
		});
		// the wide tolerance only near the expected day: a week early or late, a 25 % different line is
		// more likely another purchase (an expected item carries no category to tell them apart)
		const tolAt = (tol: number, t: TxRow) => {
			const lag = daysBetween(ev.day, t.bookingDate);
			if (small) return Math.min(tol, 0.1);
			if (lag > 10) return Math.min(tol, 0.1);
			if (Math.abs(lag) > 3) return Math.min(tol, 0.15);
			return tol;
		};
		const close = (c: Cents, tol: number, t: TxRow) =>
			Math.abs(c - ev.amountCents) <= tolAt(tol, t) * ev.amountCents;
		// closest amount first, then closest date
		const nearest = (a: TxRow, b: TxRow) =>
			Math.abs(Math.abs(a.amountCents) - ev.amountCents) -
				Math.abs(Math.abs(b.amountCents) - ev.amountCents) ||
			Math.abs(daysBetween(ev.day, a.bookingDate)) -
				Math.abs(daysBetween(ev.day, b.bookingDate));
		let best: TxRow | undefined;
		let portion = ev.amountCents;
		let insidePay = false;
		if (ev.direction === "in") {
			const incomes = near.filter(
				(t) => t.category === "INCOME" && t.amountCents > 0,
			);
			best = incomes
				.filter((t) => !isPay(t, s) && close(t.amountCents, 0.3, t))
				.sort(nearest)[0];
			if (!best) {
				// paid inside the pay: the excess over the expected net
				best = incomes.find((t) => {
					if (!isPay(t, s)) return false;
					const net = planFor(
						s.plans,
						cal.of(t.bookingDate).key,
					).expectedNetCents;
					return close(t.amountCents - net, 0.35, t);
				});
				if (best) {
					portion = Math.min(ev.amountCents, best.amountCents);
					insidePay = true;
				}
			}
		} else {
			best = near
				.filter(
					(t) =>
						t.amountCents < 0 &&
						envelopeOf(t.category) !== null &&
						!isRecurringLine(t, recurring) &&
						close(-t.amountCents, 0.3, t),
				)
				.sort(nearest)[0];
			if (best) portion = -best.amountCents;
		}
		if (best) out.set(best.id, { event: ev, portion, insidePay });
	}
	return out;
}

/** Of the notes taken out up to `day`, what no line says was spent. */
const inHand = (entries: readonly Entry[], day: Day): Cents =>
	entries.reduce(
		(t, e) => t + (e.envelope === "cash" && e.day <= day ? e.spend : 0),
		0,
	);

function blank(day: Day): Omit<Entry, "tx" | "manual"> {
	return {
		day,
		envelope: null,
		income: 0,
		salary: 0,
		exceptionalIn: 0,
		spend: 0,
		exceptionalOut: 0,
		saved: 0,
		debtRepaid: 0,
		loanIn: 0,
		expectedId: null,
		interest: false,
	};
}

export interface Totals {
	income: Cents;
	salary: Cents;
	exceptionalIn: Cents;
	spend: Cents;
	exceptionalOut: Cents;
	saved: Cents;
	debtRepaid: Cents;
	loanIn: Cents;
	byEnvelope: Map<EnvelopeId, Cents>;
	entries: Entry[];
}

export function emptyTotals(): Totals {
	return {
		income: 0,
		salary: 0,
		exceptionalIn: 0,
		spend: 0,
		exceptionalOut: 0,
		saved: 0,
		debtRepaid: 0,
		loanIn: 0,
		byEnvelope: new Map(),
		entries: [],
	};
}

export function addTo(t: Totals, e: Entry) {
	t.income += e.income;
	t.salary += e.salary;
	t.exceptionalIn += e.exceptionalIn;
	t.spend += e.spend;
	t.exceptionalOut += e.exceptionalOut;
	t.saved += e.saved;
	t.debtRepaid += e.debtRepaid;
	t.loanIn += e.loanIn;
	if (e.envelope && e.spend !== 0)
		t.byEnvelope.set(e.envelope, (t.byEnvelope.get(e.envelope) ?? 0) + e.spend);
	t.entries.push(e);
}

export class Ledger {
	readonly entries: Entry[];
	readonly matches: Map<string, Match>;
	readonly #months = new Map<MonthKey, Totals>();
	readonly #pays = new Map<MonthKey, MonthPay>();
	readonly #cal: Calendar;

	constructor(s: Snapshot, cal: Calendar, recurring: Recurring[]) {
		this.#cal = cal;
		this.matches = matchExpected(s, cal, recurring);
		const mainLike = new Set(
			s.accounts
				.filter((a) => a.role === "main" || a.type === "current")
				.map((a) => a.id),
		);
		const entries: Entry[] = [];
		// notes before what they paid for
		const lines = s.transactions.some(isPaidInCash)
			? [...s.transactions].sort(
					(a, b) => Number(isPaidInCash(a)) - Number(isPaidInCash(b)),
				)
			: s.transactions;
		for (const tx of lines) {
			const e: Entry = { ...blank(tx.bookingDate), tx, manual: null };
			const amt = tx.amountCents;
			const match = this.matches.get(tx.id);
			if (match) e.expectedId = match.event.id;
			// only an exceptional event splits its part out of the line, and only where the line itself
			// does not already say it: a persisted whole-line match follows tx.exceptional (the sync marks
			// the line, and unmarking it brings it back), so the split is for a match inside the pay and
			// for an in-memory match not yet persisted
			const split =
				match?.event.exceptional &&
				(match.insidePay || match.event.matchedTxId !== tx.id)
					? match
					: null;
			const env = envelopeOf(tx.category);
			if (tx.category === "TRANSFER") {
				// excluded
			} else if (
				isLoanRepayment(tx, s.settings) ||
				(tx.category === "DEBT" && amt < 0)
			) {
				e.debtRepaid = -amt;
			} else if (tx.category === "DEBT") {
				e.loanIn = amt;
			} else if (tx.category === "SAVINGS") {
				if (mainLike.has(tx.accountId) || mainLike.size === 0) e.saved = -amt;
			} else if (tx.category === "INCOME") {
				e.interest = isBankInterest(tx, s.consent.aspsp?.name);
				if (tx.exceptional || e.interest) e.exceptionalIn = amt;
				else if (split) {
					const part = Math.min(split.portion, amt);
					e.exceptionalIn = part;
					e.income = amt - part;
				} else e.income = amt;
				if (e.income > 0 && isPay(tx, s)) e.salary = e.income;
			} else if (env) {
				e.envelope = env;
				if (tx.exceptional) e.exceptionalOut = -amt;
				else if (split && amt < 0) {
					const part = Math.min(split.portion, -amt);
					e.exceptionalOut = part;
					e.spend = -amt - part;
				} else e.spend = -amt;
			}
			entries.push(e);
			// the notes it was paid with were spent when they were taken out: once is enough
			if (isPaidInCash(tx) && e.spend > 0) {
				const back = Math.min(e.spend, inHand(entries, e.day));
				if (back > 0)
					entries.push({
						...blank(e.day),
						tx: null,
						manual: null,
						envelope: "cash",
						spend: -back,
					});
			}
		}
		for (const m of s.manual) {
			const e: Entry = { ...blank(m.day), tx: null, manual: m };
			if (m.kind === "income") e.income = m.amountCents;
			else if (m.kind === "expense") {
				e.envelope = m.envelope ?? "other";
				e.spend = m.amountCents;
			} else if (m.kind === "debt_repayment") e.debtRepaid = m.amountCents;
			else continue; // assets only count in net worth
			entries.push(e);
		}
		// what two balances show and nobody wrote: known by its amount only, in no envelope
		for (const { day, cents } of notWritten(s, (d) => cal.of(d).end))
			entries.push({
				...blank(day),
				tx: null,
				manual: null,
				notWritten: true,
				income: Math.max(0, cents),
				spend: Math.max(0, -cents),
			});
		// the balance says what came; only the pays that are not there yet are left to know
		const now = cal.of(s.today);
		if (s.provider === "none" || s.settings.payday.rhythm)
			this.#pays.set(now.key, this.#readPay(s, now, entries));
		this.entries = entries;
		for (const e of entries) {
			const k = cal.of(e.day).key;
			let t = this.#months.get(k);
			if (!t) {
				t = emptyTotals();
				this.#months.set(k, t);
			}
			addTo(t, e);
		}
	}

	/** The month's pay against what was told of it: without a bank, or while the pays of a month still come.
	 * Null otherwise. */
	payOf(m: Pick<BudgetMonth, "key">): MonthPay | null {
		return this.#pays.get(m.key) ?? null;
	}

	/** Reads the pay of a month against what was told of it, and marks its lines. A pay written in parts, or
	 * smaller than it was told, is not one more income. */
	#readPay(s: Snapshot, m: BudgetMonth, entries: readonly Entry[]): MonthPay {
		const { rhythm } = s.settings.payday;
		const written = s.provider === "none";
		// no pay is ever expected of who has none, or one that changes
		const told =
			written && isIrregular(rhythm)
				? 0
				: planFor(s.plans, m.key).expectedNetCents;
		// without a bank, the balance they told holds the pays up to that day
		const settled = written ? settledOn(s) : "";
		const landed: { day: Day; cents: Cents }[] = [];
		const guesses: TxRow[] = [];
		const ask: TxRow[] = [];
		for (const e of entries) {
			if (!e.tx || e.income <= 0 || e.expectedId) continue;
			if (e.day < m.start || e.day > m.end) continue;
			const reads = readMoneyIn(e.tx, s);
			if (reads === "other") continue;
			if (reads === "ask") {
				ask.push(e.tx);
				continue;
			}
			e.salary = e.income;
			landed.push({ day: e.day, cents: e.income });
			if (reads === "guess") guesses.push(e.tx);
		}
		const received = landed.reduce((t, x) => t + x.cents, 0);
		const opened = !rhythm && m.payday !== null;
		const came =
			opened ||
			(!rhythm &&
				landed.some(
					(x) =>
						x.cents >= told * PART_OF_PAY &&
						daysBetween(m.start, x.day) <= NEAR_PAY_DAYS,
				));
		// what came once the pay is there is more money, whoever sent it: no doubt is left
		const days =
			rhythm &&
			payDays(rhythm, m.start, m.end, s.country, this.#cal.landedDays);
		const paysLeft = days
			? days.filter((d) => d > settled).length -
				new Set(landed.map((x) => x.day).filter((d) => d > settled)).size
			: // once a month, some day of it: this month's may be in the balance already
				rhythm?.every === "month" && (settled >= m.start || landed.length)
				? 0
				: null;
		const open = !came && (paysLeft === null || paysLeft > 0);
		const doubt = open ? ask.reduce((t, x) => t + x.amountCents, 0) : 0;
		return {
			landed: received,
			doubt,
			came,
			expected: stillExpected({
				told,
				received,
				doubt,
				came,
				paysLeft,
				each:
					rhythm?.eachCents ??
					this.#cal.landed.at(-1)?.cents ??
					told / PAYS_A_MONTH[rhythm?.every ?? "month"],
			}),
			ask: [...guesses, ...(open ? ask : [])].sort(
				(a, b) => b.amountCents - a.amountCents,
			),
		};
	}

	month(m: BudgetMonth | MonthKey): Totals {
		const key = typeof m === "string" ? m : m.key;
		return this.#months.get(key) ?? emptyTotals();
	}

	/** Totals of one month up to a day (inclusive). */
	monthUpTo(m: BudgetMonth, day: Day): Totals {
		const t = emptyTotals();
		for (const e of this.month(m).entries) if (e.day <= day) addTo(t, e);
		return t;
	}

	range(from: Day, to: Day): Totals {
		const t = emptyTotals();
		for (const e of this.entries) if (e.day >= from && e.day <= to) addTo(t, e);
		return t;
	}

	get calendar(): Calendar {
		return this.#cal;
	}
}
