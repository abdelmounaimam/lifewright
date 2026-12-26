// Money in other currencies: no rate is known here, so none of it is in any figure. This says how much was
// left out, so a total never reads as complete when it is not.

import { formatFor } from "#/lib/money";

import type { Day, Snapshot } from "../contract";
import { listOf, plain } from "./text";

/** "In other currencies, not counted here: ¥3,000 out, $50.00 in, $1,200.00 on an account." for the lines
 * booked from `from` to `to`, and what the accounts hold now when `withAccounts`. Null when there is
 * nothing. Moves between the person's own accounts are neither money in nor out. */
export function leftOut(
	s: Pick<Snapshot, "foreign" | "style">,
	from: Day,
	to: Day,
	withAccounts: boolean,
): string | null {
	const sums = new Map<string, { in: number; out: number; held: number }>();
	const of = (currency: string) => {
		const sum = sums.get(currency) ?? { in: 0, out: 0, held: 0 };
		sums.set(currency, sum);
		return sum;
	};
	for (const t of s.foreign.transactions) {
		if (t.internalTransfer || t.bookingDate < from || t.bookingDate > to)
			continue;
		const sum = of(t.currency);
		if (t.amountCents < 0) sum.out -= t.amountCents;
		else sum.in += t.amountCents;
	}
	if (withAccounts)
		for (const a of s.foreign.accounts) of(a.currency).held += a.balanceCents;
	const parts: string[] = [];
	for (const [currency, sum] of [...sums].sort(([a], [b]) =>
		a.localeCompare(b),
	)) {
		const f = formatFor({ locale: s.style.locale, currency });
		if (sum.out) parts.push(`${plain(f.money(sum.out))} out`);
		if (sum.in) parts.push(`${plain(f.money(sum.in))} in`);
		if (sum.held) parts.push(`${plain(f.money(sum.held))} on an account`);
	}
	return parts.length
		? `In other currencies, not counted here: ${listOf(parts)}.`
		: null;
}
