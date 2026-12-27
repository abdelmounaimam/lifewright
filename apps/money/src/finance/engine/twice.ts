// One payment, twice: the person wrote it by hand (or gave a file of their bank), then a bank was connected
// and brought it too. Both count, so the month says they spent it two times. Nothing is removed for them:
// two coffees of one day are two coffees. They are shown the pairs and choose.

import { daysBetween } from "@lifewright/app/dates";

import { isDerivedPocket } from "#/bank/pockets";
import { isWritten } from "#/bank/written";

import type { Nudge, Snapshot, TwiceWritten } from "../contract";
import type { Ctx } from "./context";
import { n } from "./nudges/make";

/** A bank books a payment up to a few days after it was made. */
const NEAR_DAYS = 3;

/** The written lines the bank has too: same amount, days apart at the most, each line of the bank once.
 * Cash is left out: a withdrawal is not what it paid for. */
export function writtenTwice(
	s: Pick<Snapshot, "provider" | "transactions">,
): TwiceWritten[] {
	// the demo's bank is nobody's: what they wrote cannot be in it
	if (s.provider !== "enablebanking") return [];
	const written = s.transactions.filter(isWritten);
	if (!written.length) return [];
	const byAmount = new Map<number, Snapshot["transactions"]>();
	for (const t of s.transactions) {
		if (isWritten(t) || isDerivedPocket({ id: t.accountId })) continue;
		if (t.category === "CASH") continue;
		const same = byAmount.get(t.amountCents);
		if (same) same.push(t);
		else byAmount.set(t.amountCents, [t]);
	}
	const used = new Set<string>();
	const pairs: TwiceWritten[] = [];
	for (const w of written) {
		const apart = (day: string) => Math.abs(daysBetween(w.bookingDate, day));
		const bank = (byAmount.get(w.amountCents) ?? [])
			.filter((t) => !used.has(t.id) && apart(t.bookingDate) <= NEAR_DAYS)
			.sort((a, b) => apart(a.bookingDate) - apart(b.bookingDate))[0];
		if (!bank) continue;
		used.add(bank.id);
		pairs.push({ written: w, bank });
	}
	return pairs;
}

export function twiceRule(c: Ctx): Nudge[] {
	const pairs = writtenTwice(c.s);
	if (!pairs.length) return [];
	const one = pairs.length === 1;
	// a new pair brings back a card that was dismissed
	const last = pairs.map((p) => p.written.id).sort();
	return [
		n(
			"B1",
			`B1:${pairs.length}:${last.at(-1)}`,
			"watch",
			one ? "One line is there twice" : `${pairs.length} lines are there twice`,
			`${one ? "A line you wrote looks" : `${pairs.length} lines you wrote look`} like ${one ? "one" : "lines"} your bank sent: same amount, about the same day. Both count, so the month looks more expensive than it was. Look at ${one ? "it" : "them"} in Settings and remove yours if it is the same payment.`,
			[{ label: "Look at them", href: "/settings#bank" }],
		),
	];
}
