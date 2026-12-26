// The pay of someone who did not say it, read from a few months of bank lines: who sends a large amount
// month after month, how much, and around which day. Pure.

import { addDays } from "@lifewright/app/dates";

import { merchantKey } from "#/bank/merchant";

import type { Cents, Day, TxRow } from "./contract";
import { addMonths, dom, ymOf } from "./engine/dates";
import { median } from "./engine/util";

export interface FoundPay {
	cents: Cents;
	/** a day of the month, when it clearly comes before the last days of it */
	day: number | null;
}

type Line = Pick<
	TxRow,
	| "amountCents"
	| "bookingDate"
	| "category"
	| "counterparty"
	| "internalTransfer"
	| "merchant"
	| "status"
>;

/** The largest amount that came at least twice in the last four months, once a month, from one sender and
 * still coming; null when nothing does. Two amounts from one sender in a month count as one. */
export function findPay(lines: readonly Line[], today: Day): FoundPay | null {
	const since = `${addMonths(ymOf(today), -3)}-01`;
	const bySender = new Map<
		string,
		Map<string, { cents: number; day: Day; largest: number }>
	>();
	for (const t of lines) {
		if (t.category !== "INCOME" || t.internalTransfer || t.amountCents <= 0)
			continue;
		if (t.status !== "booked" || t.bookingDate < since) continue;
		const key = merchantKey(t.counterparty ?? t.merchant);
		if (!key) continue;
		const months = bySender.get(key) ?? new Map();
		bySender.set(key, months);
		const month = ymOf(t.bookingDate);
		const m = months.get(month) ?? { cents: 0, day: t.bookingDate, largest: 0 };
		months.set(month, {
			cents: m.cents + t.amountCents,
			day: t.amountCents > m.largest ? t.bookingDate : m.day,
			largest: Math.max(m.largest, t.amountCents),
		});
	}
	let best: FoundPay | null = null;
	for (const months of bySender.values()) {
		const seen = [...months.values()].sort((a, b) =>
			a.day.localeCompare(b.day),
		);
		const last = seen.at(-1);
		if (seen.length < 2 || !last || last.day < addDays(today, -45)) continue;
		const cents = Math.round(median(seen.map((m) => m.cents)));
		if (best && best.cents >= cents) continue;
		const days = seen.map((m) => dom(m.day));
		best = {
			cents,
			day: Math.max(...days) <= 25 ? Math.round(median(days)) : null,
		};
	}
	return best;
}
