// Budget months: payday to the day before the next payday, named after the calendar month most of their
// days fall in. Past paydays come from detected salaries, future ones from settings.payday.rule. A past
// month without salary (between jobs) falls back to calendar boundaries.

import { addDays, daysBetween } from "@lifewright/app/dates";

import { isWritten } from "#/bank/written";

import type { Day, MonthKey, Settings, Snapshot, TxRow } from "../contract";
import { lastBalance, payDayAt, settledOn, startedOn } from "./balance";
import {
	addMonths,
	dom,
	firstDay,
	lastDay,
	monthsBetween,
	payDayOf,
	paydayIn,
	ymOf,
} from "./dates";
import { isMoneyIn, PART_OF_PAY, saysPay } from "./pay";
import { payDays, unpaidDays } from "./rhythm";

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
	> & { id?: string; isSalary?: boolean },
	settings: Pick<Settings, "payday">,
): boolean {
	if (tx.isSalary) return true;
	if (!isMoneyIn(tx)) return false;
	if (tx.amountCents < settings.payday.minSalaryCents) return false;
	const says = saysPay(tx, settings);
	return says
		? says === "pay"
		: !settings.payday.employerHints.some((h) => h.trim());
}

export interface Payday {
	day: Day;
	/** null: no line shows it, the person said it lands that day (toldPaydays) */
	cents: number | null;
}

/** A pay later than this is one that did not come. */
const LATE_PAY_DAYS = 27;

/** How far from its day a pay is still that pay. */
export const NEAR_PAY_DAYS = 7;

/** The day a pay was expected that `day` is close to, null when it is close to none. */
function payDayNear(
	day: Day,
	s: Pick<Snapshot, "settings" | "country">,
): Day | null {
	const { rule, rhythm } = s.settings.payday;
	const near = rhythm
		? (payDays(rhythm, addDays(day, -3), addDays(day, 3), s.country) ?? [])
		: [-1, 0, 1].map((n) => paydayIn(addMonths(ymOf(day), n), rule, s.country));
	return (
		near.find((d) => Math.abs(daysBetween(day, d)) <= NEAR_PAY_DAYS) ?? null
	);
}

/** What a line of money in is to somebody whose pay is only told: their pay; taken for it, by its size and
 * its day, until they say; surely something else; or nothing tells. */
export type Reading = "pay" | "guess" | "other" | "ask";

export function readMoneyIn(
	t: TxRow,
	s: Pick<Snapshot, "settings" | "country" | "plans">,
): Reading {
	if (!isMoneyIn(t) || t.exceptional) return "other";
	const says = saysPay(t, s.settings);
	if (says) return says;
	const { rhythm, minSalaryCents } = s.settings.payday;
	const told = Math.max(0, ...s.plans.map((p) => p.expectedNetCents));
	const enough = rhythm ? minSalaryCents : told * PART_OF_PAY;
	return t.amountCents >= enough && payDayNear(t.bookingDate, s)
		? "guess"
		: "ask";
}

/** Without a bank: two pays in a row on another day of the month than the one they told, or when they told none,
 * and the pay comes on that day now. The snapshot read with it; nothing is written in their settings. */
export function withPayDay(s: Snapshot): Snapshot {
	const { rule, rhythm } = s.settings.payday;
	const told = Math.max(0, ...s.plans.map((p) => p.expectedNetCents));
	const unknown = rhythm?.every === "month";
	if (s.provider !== "none" || !told) return s;
	if (rhythm ? !unknown : rule === "last_business_day") return s;
	const [a, b] = s.transactions
		.filter(
			(t) =>
				isMoneyIn(t) &&
				!t.exceptional &&
				saysPay(t, s.settings) !== "other" &&
				t.amountCents >= told * PART_OF_PAY,
		)
		.map((t) => t.bookingDate)
		.sort()
		.slice(-2);
	if (!a || !b || payDayNear(a, s) || payDayNear(b, s)) return s;
	const month = daysBetween(a, b);
	if (month < 26 || month > 35) return s;
	// a balance said around the day they told speaks of the pay of that day
	const said = lastBalance(s);
	if (said && payDayAt(s, said.day)) return s;
	const day = payDayOf([a, b], s.country) ?? (unknown ? dom(b) : null);
	return day
		? {
				...s,
				settings: {
					...s.settings,
					payday: { ...s.settings.payday, rule: day, rhythm: null },
				},
			}
		: s;
}

/** detectSalary, and for a line that was written a little more. One of a bank comes from an employer; one
 * that was written can be any large sum ("Sold my bike"): it says it is a salary, or it is near the day the
 * pay is expected. */
export function isPay(
	t: TxRow,
	s: Pick<Snapshot, "settings" | "country">,
): boolean {
	// the flag was read from the words of the line: here the day counts too
	if (!isWritten(t)) return detectSalary(t, s.settings);
	if (!detectSalary({ ...t, isSalary: false }, s.settings)) return false;
	return (
		saysPay(t, s.settings) === "pay" || payDayNear(t.bookingDate, s) !== null
	);
}

/** Without a bank: the pay days nobody waits for and no line shows. The last one before the app started,
 * and those the balance they told since already holds. The next ones are expected, as with a bank. */
function toldPaydays(s: Snapshot, seen: readonly Payday[]): Payday[] {
	if (s.provider !== "none" || !s.plans.some((p) => p.expectedNetCents > 0))
		return [];
	const since = startedOn(s);
	const settled = settledOn(s);
	const days: Day[] = [];
	for (let ym = addMonths(ymOf(since), -1); ; ym = addMonths(ym, 1)) {
		const day = paydayIn(ym, s.settings.payday.rule, s.country);
		if (day > settled) break;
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

/** The months of a pay that does not come once a month: from the 1st to the last day. `payday` says there is
 * a pay in it: told, or with a bank what landed. */
function calendarMonths(s: Snapshot, from: Day, seen: Payday[]): BudgetMonth[] {
	const told =
		s.provider === "none" && s.plans.some((p) => p.expectedNetCents > 0)
			? ymOf(startedOn(s))
			: null;
	const out: BudgetMonth[] = [];
	const last = addMonths(ymOf(s.today), 30);
	for (let k = ymOf(from); k <= last; k = addMonths(k, 1)) {
		const start = firstDay(k);
		const pays = seen.filter((p) => ymOf(p.day) === k);
		const [first] = pays;
		const payday =
			told !== null && k >= told && start <= s.today
				? { day: start, cents: null }
				: first
					? {
							day: first.day,
							cents: pays.reduce((t, p) => t + (p.cents ?? 0), 0),
						}
					: null;
		out.push({
			key: k,
			start,
			end: lastDay(k),
			payday,
			expected: !payday && lastDay(k) >= s.today,
			calendar: false,
		});
	}
	return out;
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

/** The first budget month a plan made `today` is for: the one already begun, which some days before the pay
 * can still bear the name of the month before. Never later than the calendar month: the pay may be late. */
export function monthOfStart(
	today: Day,
	{ rule, rhythm }: Pick<Settings["payday"], "rule" | "rhythm">,
): MonthKey {
	const ym = ymOf(today);
	if (rhythm) return ym;
	const start = [ym, addMonths(ym, -1)]
		.map((k) => paydayIn(k, rule))
		.find((d) => d <= today);
	const key = start ? firstKey(start, rule, "") : ym;
	return key < ym ? key : ym;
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
	/** the true day of the next pay; null when it is not known */
	readonly nextPay: Day | null;
	/** the last pays that landed, newest last: they say what the next one is worth */
	readonly landed: readonly Payday[];
	readonly landedDays: readonly Day[];
	readonly #byKey = new Map<MonthKey, BudgetMonth>();

	constructor(s: Snapshot) {
		let firstTx = s.today;
		for (const t of s.transactions)
			if (t.bookingDate < firstTx) firstTx = t.bookingDate;
		const { rhythm } = s.settings.payday;
		if (rhythm) {
			const pays = s.transactions
				.filter((t) =>
					isWritten(t)
						? ["pay", "guess"].includes(readMoneyIn(t, s))
						: detectSalary(t, s.settings),
				)
				.map((t) => ({ day: t.bookingDate, cents: t.amountCents }))
				.sort((a, b) => a.day.localeCompare(b.day));
			const since = startedOn(s);
			this.landed = pays;
			this.months = calendarMonths(
				s,
				s.provider === "none" && since < firstTx ? since : firstTx,
				pays,
			);
			this.paydays = this.months.flatMap((m) => m.payday ?? []);
			this.landedDays = pays.map((p) => p.day);
			// today's is still to come until it is there
			this.nextPay =
				this.unpaid(s, addDays(s.today, 45), "").find((d) => d >= s.today) ??
				null;
			for (const m of this.months) this.#byKey.set(m.key, m);
			return;
		}
		this.paydays = detectPaydays(s);
		this.landed = this.paydays;
		this.landedDays = this.landed.map((p) => p.day);
		// the month they are in began with the last pay, before anything was written of it
		const firstPay = this.paydays[0]?.day;
		if (firstPay && firstPay < firstTx) firstTx = firstPay;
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
		this.nextPay = this.paydays.length
			? addDays(this.of(s.today).end, 1)
			: null;
	}

	/** Paid otherwise than once a month: the pay days after `settled` and up to `to` that no pay came for. */
	unpaid(s: Snapshot, to: Day, settled = settledOn(s)): Day[] {
		const { rhythm } = s.settings.payday;
		if (!rhythm) return [];
		const since = addDays(s.today, -LATE_PAY_DAYS);
		const from = settled >= since ? addDays(settled, 1) : since;
		return unpaidDays(
			payDays(rhythm, from, to, s.country, this.landedDays) ?? [],
			this.landedDays.filter((d) => d >= from),
		);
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
