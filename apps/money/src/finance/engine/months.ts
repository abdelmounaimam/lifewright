// Budget months: payday to the day before the next payday, named after the calendar month most of their
// days fall in. Past paydays come from detected salaries, future ones from settings.payday.rule. A past
// month without salary (between jobs) falls back to calendar boundaries.

import { addDays, daysBetween } from "@lifewright/app/dates";

import { isWritten } from "#/bank/written";

import type { Day, MonthKey, Settings, Snapshot, TxRow } from "../contract";
import {
	addMonths,
	dom,
	firstDay,
	lastDay,
	monthsBetween,
	paydayIn,
	ymOf,
} from "./dates";
import { norm } from "./util";

/** What arrives beside a pay: profit share, leave paid out, a bonus, expenses, a refund, interest. */
const NOT_SALARY =
	/interessement|participation|indemnite|conges payes|prime|bonus|refund|remboursement|reimbursement|expenses|profit share|severance|holiday pay|cashback|interest|interets/;
const SALARY_WORD =
	/salaire|salary|payroll|\bpaie\b|\bwages?\b|\bgehalt\b|\blohn\b|\bnomina\b|\bstipendio\b/;

/** Salary: flagged, or income at or above minSalaryCents that calls itself a salary or comes from one of
 * the employers named in Settings (from anyone when none is named). */
export function detectSalary(
	tx: Pick<
		TxRow,
		| "category"
		| "amountCents"
		| "description"
		| "counterparty"
		| "merchant"
		| "internalTransfer"
	> & { isSalary?: boolean },
	settings: Pick<Settings, "payday">,
): boolean {
	if (tx.isSalary) return true;
	if (tx.category !== "INCOME" || tx.internalTransfer) return false;
	if (tx.amountCents < settings.payday.minSalaryCents) return false;
	const hay = norm(`${tx.counterparty ?? ""} ${tx.description} ${tx.merchant}`);
	// the line says so itself, a new employer's too
	if (SALARY_WORD.test(hay)) return true;
	if (NOT_SALARY.test(hay)) return false;
	const hints = settings.payday.employerHints.map(norm).filter(Boolean);
	return hints.length === 0 || hints.some((h) => hay.includes(h));
}

export interface Payday {
	day: Day;
	/** null: no line shows it, the person said it lands that day (toldPaydays) */
	cents: number | null;
}

/** detectSalary, and for a line that was written a little more. One of a bank comes from an employer; one
 * that was written can be any large sum ("Sold my bike"): it says it is a salary, or it is near the day the
 * pay is expected. */
export function isPay(
	t: TxRow,
	s: Pick<Snapshot, "settings" | "country">,
): boolean {
	if (!detectSalary(t, s.settings)) return false;
	if (!isWritten(t)) return true;
	if (SALARY_WORD.test(norm(`${t.description} ${t.merchant}`))) return true;
	const ym = ymOf(t.bookingDate);
	return [-1, 0, 1].some(
		(n) =>
			Math.abs(
				daysBetween(
					t.bookingDate,
					paydayIn(addMonths(ym, n), s.settings.payday.rule, s.country),
				),
			) <= 7,
	);
}

/** Without a bank: the pay days since the month the person started in, as they told them, where no line
 * they wrote says otherwise. */
function toldPaydays(s: Snapshot, seen: readonly Payday[]): Payday[] {
	if (s.provider !== "none" || !s.plans.some((p) => p.expectedNetCents > 0))
		return [];
	const since = s.settings.writtenSince ?? s.settings.loan.startDay;
	const days: Day[] = [];
	for (let ym = addMonths(ymOf(since), -1); ; ym = addMonths(ym, 1)) {
		const day = paydayIn(ym, s.settings.payday.rule, s.country);
		if (day > s.today) break;
		// the month they started in began with the last one before it
		if (day <= since) days.length = 0;
		days.push(day);
	}
	return days
		.filter((d) => !seen.some((p) => Math.abs(daysBetween(d, p.day)) <= 15))
		.map((day) => ({ day, cents: null }));
}

/** One payday per pay cycle: a second salary less than 20 days later is not a new month. */
export function detectPaydays(s: Snapshot): Payday[] {
	const out: Payday[] = [];
	const candidates = s.transactions
		.filter((t) => isPay(t, s))
		.sort((a, b) => a.bookingDate.localeCompare(b.bookingDate));
	for (const t of candidates) {
		const prev = out[out.length - 1];
		if (prev && addDays(prev.day, 20) > t.bookingDate) continue;
		out.push({ day: t.bookingDate, cents: t.amountCents });
	}
	const told = toldPaydays(s, out);
	return told.length
		? [...out, ...told].sort((a, b) => a.day.localeCompare(b.day))
		: out;
}

export interface BudgetMonth {
	key: MonthKey;
	start: Day;
	end: Day;
	/** the salary that opened it, null when none landed (yet) */
	payday: Payday | null;
	/** start predicted from the payday rule (future or not yet paid) */
	expected: boolean;
	/** calendar boundaries: a past month without salary */
	calendar: boolean;
}

type PayRule = Settings["payday"]["rule"];

/** A month that starts on this day of the month, or before, is named after the month it starts in: most
 * of its days are there. Later, it is named after the next one. */
const NAMED_AFTER_ITS_START = 16;

/** The key of the first month known. When the pay is near the day it is expected on, that day decides: a
 * pay some days early or late does not name the month otherwise. */
function firstKey(start: Day, rule: PayRule, country: string): MonthKey {
	const ym = ymOf(start);
	const near = [-1, 0, 1]
		.map((n) => addMonths(ym, n))
		.find((m) => Math.abs(daysBetween(start, paydayIn(m, rule, country))) <= 7);
	const day = !near ? dom(start) : rule === "last_business_day" ? 31 : rule;
	return addMonths(near ?? ym, day <= NAMED_AFTER_ITS_START ? 0 : 1);
}

/** The month each pay opens. The first pay names its month, each next one opens the month after, or
 * later when pays are missing in between: read from its own day alone, a pay around the 16th would give
 * one name to two months. A name stays that of the month the pay lands in or of the next one, so with 13
 * pays a year, one of them opens nothing. */
function monthsOfPays(
	paydays: readonly Payday[],
	rule: PayRule,
	country: string,
): Map<MonthKey, Payday> {
	const out = new Map<MonthKey, Payday>();
	let last: { key: MonthKey; day: Day } | null = null;
	for (const p of paydays) {
		const lands = ymOf(p.day);
		let key: MonthKey;
		if (!last) key = firstKey(p.day, rule, country);
		else {
			const months = Math.max(
				1,
				Math.round(daysBetween(last.day, p.day) / 30.44),
			);
			key = addMonths(last.key, months);
			if (key < lands) key = lands;
			if (key > addMonths(lands, 1)) key = addMonths(lands, 1);
			if (key <= last.key) continue;
		}
		out.set(key, p);
		last = { key, day: p.day };
	}
	return out;
}

/** The next expected pay after `day`: the first one more than two weeks later, since a pay can come some
 * days early or late. Returns the calendar month it is expected in. */
function nextPayMonth(day: Day, rule: PayRule, country: string): MonthKey {
	let ym = ymOf(day);
	while (daysBetween(day, paydayIn(ym, rule, country)) <= 14)
		ym = addMonths(ym, 1);
	return ym;
}

export class Calendar {
	readonly months: BudgetMonth[];
	readonly paydays: Payday[];
	readonly #byKey = new Map<MonthKey, BudgetMonth>();

	constructor(s: Snapshot) {
		this.paydays = detectPaydays(s);
		let firstTx = s.today;
		for (const t of s.transactions)
			if (t.bookingDate < firstTx) firstTx = t.bookingDate;
		const rule = s.settings.payday.rule;
		const actual = monthsOfPays(this.paydays, rule, s.country);
		const lastActual = [...actual].at(-1) ?? null;
		const nextPay =
			lastActual && nextPayMonth(lastActual[1].day, rule, s.country);
		/** when the pay that opens `k` is expected, for a month after the last pay */
		const expectedStart = (k: MonthKey): Day | null =>
			lastActual && nextPay && k > lastActual[0]
				? paydayIn(
						addMonths(nextPay, monthsBetween(lastActual[0], k) - 1),
						rule,
						s.country,
					)
				: null;

		const starts: Omit<BudgetMonth, "end">[] = [];
		const lastKey = addMonths(ymOf(s.today), 30);
		for (let k = ymOf(firstTx); k <= lastKey; k = addMonths(k, 1)) {
			const a = actual.get(k);
			const expected = expectedStart(k);
			let m: Omit<BudgetMonth, "end">;
			if (a)
				m = {
					key: k,
					start: a.day,
					payday: a,
					expected: false,
					calendar: false,
				};
			else if (expected)
				m = {
					key: k,
					start: expected,
					payday: null,
					expected: true,
					calendar: false,
				};
			else
				m = {
					key: k,
					start: firstDay(k),
					payday: null,
					expected: false,
					calendar: true,
				};
			// a pay on the 1st takes the place of the month without pay that would start that day
			if (a && starts.at(-1)?.calendar && (starts.at(-1)?.start ?? "") >= a.day)
				starts.pop();
			const prev = starts[starts.length - 1];
			if (prev && m.start <= prev.start) continue;
			starts.push(m);
		}
		this.months = starts.map((m, i) => {
			const next = starts[i + 1];
			const end = next
				? addDays(next.start, -1)
				: addDays(
						expectedStart(addMonths(m.key, 1)) ?? firstDay(addMonths(m.key, 1)),
						-1,
					);
			return { ...m, end: end < m.start ? m.start : end };
		});
		for (const m of this.months) this.#byKey.set(m.key, m);
	}

	/** The budget month containing `day` (calendar month before the first known one). */
	of(day: Day): BudgetMonth {
		const ms = this.months;
		let lo = 0;
		let hi = ms.length - 1;
		let found = -1;
		while (lo <= hi) {
			const mid = (lo + hi) >> 1;
			if ((ms[mid] as BudgetMonth).start <= day) {
				found = mid;
				lo = mid + 1;
			} else hi = mid - 1;
		}
		const m = found >= 0 ? (ms[found] as BudgetMonth) : undefined;
		if (m && day <= m.end) return m;
		const k = ymOf(day);
		const first = ms[0];
		const end = lastDay(k);
		return {
			key: k,
			start: firstDay(k),
			end: first && end >= first.start ? addDays(first.start, -1) : end,
			payday: null,
			expected: false,
			calendar: true,
		};
	}

	byKey(key: MonthKey): BudgetMonth {
		const m = this.#byKey.get(key);
		if (m) return m;
		// outside the built range: calendar month
		return this.of(firstDay(key));
	}

	/** Budget months strictly before `key`, newest first, at most n. */
	before(key: MonthKey, n: number): BudgetMonth[] {
		const out: BudgetMonth[] = [];
		for (let i = this.months.length - 1; i >= 0 && out.length < n; i--) {
			const m = this.months[i] as BudgetMonth;
			if (m.key < key) out.push(m);
		}
		return out;
	}
}
