// Without a bank, what is on the account is what they said was on it, and the lines that came after. This
// file is that one truth, read from a snapshot: the last balance told, what moved since, the day of the last
// word, and what two balances show that nobody wrote down.

import { addDays, daysBetween } from "@lifewright/app/dates";

import { isWritten, WRITTEN_ACCOUNT } from "#/bank/written";

import type {
	AccountRow,
	Cents,
	Day,
	Snapshot,
	ToldBalance,
	TxRow,
} from "../contract";
import { byHand, isMoneyIn, PART_OF_PAY, saysPay } from "./pay";
import { payDayUpTo } from "./rhythm";

type Told = Pick<Snapshot, "provider" | "settings">;

/** The balances they told, the latest last. A bank says its own. */
export const balancesOf = (s: Told): ToldBalance[] =>
	s.provider === "none"
		? [...(s.settings.balances ?? [])].sort(
				(a, b) => a.day.localeCompare(b.day) || a.at.localeCompare(b.at),
			)
		: [];

export const lastBalance = (s: Told): ToldBalance | null =>
	balancesOf(s).at(-1) ?? null;

/** The day the figures start from. */
export const startedOn = (s: Told): Day =>
	balancesOf(s)[0]?.day ?? s.settings.writtenSince ?? s.settings.loan.startDay;

/** A pay can land, or be written, some days after its day: a balance said until then may hold it or not. */
export const PAY_IN_DAYS = 3;

type ToldPay = Told & Pick<Snapshot, "country" | "plans" | "transactions">;

/** The pay day a balance of `day` may hold the pay of: that day, or one of the three before. Null: no pay is
 * told, or not on a day that is known. */
export function payDayAt(s: ToldPay, day: Day): Day | null {
	if (!s.plans.some((p) => p.expectedNetCents > 0)) return null;
	const before = addDays(day, -PAY_IN_DAYS);
	const seen = s.settings.payday.rhythm
		? s.transactions
				.filter((t) => t.bookingDate < before && isThePay(s, t))
				.map((t) => t.bookingDate)
				.sort()
		: [];
	return payDayUpTo(s, day, PAY_IN_DAYS, seen);
}

/** The day the pay a balance may hold is looked for around: its pay day or, when nobody knows it, the day of the
 * balance. */
export const payAround = (s: ToldPay, b: ToldBalance): Day | null =>
	payDayAt(s, b.day) ??
	(b.payIn !== undefined || s.settings.payday.rhythm?.every === "month"
		? b.day
		: null);

/** Money in that reads as the pay, or as a part of it large enough. */
function isThePay(s: Pick<Snapshot, "settings" | "plans">, t: TxRow): boolean {
	const says = isMoneyIn(t) ? saysPay(t, s.settings) : "other";
	const told = Math.max(0, ...s.plans.map((p) => p.expectedNetCents));
	return (
		says === "pay" ||
		(says === null &&
			t.amountCents >=
				(s.settings.payday.rhythm?.eachCents ?? told) * PART_OF_PAY)
	);
}

/** The line of the pay whose day is `day`. */
export const isPayOf = (
	s: Pick<Snapshot, "settings" | "plans">,
	day: Day,
	t: TxRow,
): boolean =>
	Math.abs(daysBetween(day, t.bookingDate)) <= PAY_IN_DAYS && isThePay(s, t);

/** Up to this day no pay is waited for: the balance holds what came, or they said it did not come. A pay they
 * said is not in it yet is still waited for. */
export function settledOn(s: ToldPay): Day {
	const b = lastBalance(s);
	const pay = b?.payIn === false ? payDayAt(s, b.day) : null;
	const said = pay ? addDays(pay, -1) : (b?.day ?? startedOn(s));
	const no = s.settings.payday.settledDay ?? "";
	return no > said ? no : said;
}

/** Did a line move the account after `b` was said? The same day, one written by hand since; a line of a file
 * dated that day is already in it. The pay of these days: as they said, and until they do the balance holds
 * it, the lower figure. */
export function movedAfter(s: ToldPay, b: ToldBalance): (t: TxRow) => boolean {
	const pay = payAround(s, b);
	return (t) => {
		const after =
			t.bookingDate > b.day ||
			(t.bookingDate === b.day &&
				byHand(t) &&
				(!t.writtenAt || t.writtenAt > b.at));
		if (!pay || !isPayOf(s, pay, t)) return after;
		// what a balance holds was there that day: a pay dated after it never is in it, whatever they said
		return b.payIn === false || t.bookingDate > b.day;
	};
}

/** What moved the account after `b`, up to today: the lines, and what they say went back to the lender. */
function movedSince(s: Snapshot, b: ToldBalance): Cents {
	const after = movedAfter(s, b);
	return (
		s.transactions
			.filter(
				(t) =>
					t.accountId === WRITTEN_ACCOUNT &&
					t.bookingDate <= s.today &&
					after(t),
			)
			.reduce((sum, t) => sum + t.amountCents, 0) -
		s.manual
			.filter(
				(m) =>
					m.kind === "debt_repayment" && m.day <= s.today && m.day >= b.day,
			)
			.reduce((sum, m) => sum + m.amountCents, 0)
	);
}

/** The account the engine reads as it reads a bank's; null until they say what is on it. */
export function writtenAccount(s: Snapshot): AccountRow | null {
	const b = lastBalance(s);
	if (!b) return null;
	return {
		id: WRITTEN_ACCOUNT,
		// no bank keeps it: nothing asks one for it
		provider: "none" as AccountRow["provider"],
		name: "Your account",
		iban: null,
		currency: s.style.currency,
		type: "current",
		role: "main",
		balanceCents: b.cents + movedSince(s, b),
		availableCents: null,
	};
}

/** The last day they told or wrote anything, of any month; null when they never did. */
export function lastWordOn(s: Snapshot): Day | null {
	let last = lastBalance(s)?.day ?? null;
	for (const t of s.transactions)
		if (
			isWritten(t) &&
			t.bookingDate <= s.today &&
			(!last || t.bookingDate > last)
		)
			last = t.bookingDate;
	return last;
}

/** What a balance `b` shows over what the one before it and the lines since said; less than 0: under it. */
export const unsaidIn = (s: Snapshot, a: ToldBalance, b: ToldBalance): Cents =>
	b.cents - (a.cents + movedSince(s, a) - movedSince(s, b));

/** What a balance shows that no line said: money out when it is under what was expected, in when over. Spread
 * over the days between the two, one part for each month they touch. */
export function notWritten(
	s: Snapshot,
	monthEnd: (day: Day) => Day,
): { day: Day; cents: Cents }[] {
	const said = balancesOf(s);
	const out: { day: Day; cents: Cents }[] = [];
	said.slice(1).forEach((b, i) => {
		const a = said[i] as ToldBalance;
		const gap = unsaidIn(s, a, b);
		if (!gap) return;
		const days = Math.max(1, daysBetween(a.day, b.day));
		let left = gap;
		let from = a.day === b.day ? b.day : addDays(a.day, 1);
		while (from <= b.day) {
			const last = monthEnd(from);
			const to = last < b.day ? last : b.day;
			const cents =
				to === b.day
					? left
					: Math.round((gap * (daysBetween(from, to) + 1)) / days);
			out.push({ day: to, cents });
			left -= cents;
			from = addDays(to, 1);
		}
	});
	return out;
}
