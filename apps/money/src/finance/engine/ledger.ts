// Every transaction (and manual entry) classified once: regular income, exceptional income, consumption,
// set aside (pockets, repayments), money lent. Expected events are matched to the transactions that fulfil them,
// so paid leave inside the last pay or the profit share stay out of the running savings rate.

import { addDays, daysBetween } from "@lifewright/app/dates";

import { merchantKey } from "#/bank/merchant";
import type { BankTransaction } from "#/bank/types";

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
import { type BudgetMonth, type Calendar, isPay } from "./months";
import type { Recurring } from "./recurring";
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
	Partial<Pick<BankTransaction, "mcc" | "internalTransfer">>;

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
		for (const tx of s.transactions) {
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
		// a pay nobody wrote, which the person said lands that day
		for (const p of cal.paydays) {
			if (p.cents !== null) continue;
			const pay = planFor(s.plans, cal.of(p.day).key).expectedNetCents;
			entries.push({
				...blank(p.day),
				tx: null,
				manual: null,
				income: pay,
				salary: pay,
			});
		}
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
