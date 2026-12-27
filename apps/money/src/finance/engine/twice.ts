// One payment, twice: the person wrote it by hand (or gave a file of their bank), then a bank was connected
// and brought it too. Both count, so the month says they spent it two times. Nothing is removed for them:
// two coffees of one day are two coffees. They are shown the pairs and choose.

import { daysBetween } from "@lifewright/app/dates";

import { isDerivedPocket } from "#/bank/pockets";
import { isWritten } from "#/bank/written";

import type { Nudge, Snapshot, TwiceWritten } from "../contract";
import type { Ctx } from "./context";
import { n } from "./nudges/make";
import { byHand, isMoneyIn, saysPay } from "./pay";

/** A bank books a payment up to a few days after it was made. */
const NEAR_DAYS = 3;

/** A pay is told in round figures ("2 150") and the bank sends 2 143.17, some days around its day. */
const PAY_NEAR_DAYS = 5;
const PAY_NEAR_SHARE = 0.1;

/** The written lines the bank has too: same amount, days apart at the most, each line of the bank once; a
 * pay when it is close. Cash is left out: a withdrawal is not what it paid for. */
export function writtenTwice(
	s: Pick<Snapshot, "provider" | "transactions" | "settings">,
): TwiceWritten[] {
	// the demo's bank is nobody's: what they wrote cannot be in it
	if (s.provider !== "enablebanking" && s.provider !== "none") return [];
	// without a bank, a file of theirs is what the bank says; import_lines already looked at the same amounts
	const bank = s.provider === "enablebanking";
	const written = s.transactions.filter((t) =>
		bank ? isWritten(t) : byHand(t),
	);
	if (!written.length) return [];
	const byAmount = new Map<number, Snapshot["transactions"]>();
	for (const t of s.transactions) {
		if (!bank || isWritten(t) || isDerivedPocket({ id: t.accountId })) continue;
		if (t.category === "CASH") continue;
		const list = byAmount.get(t.amountCents);
		if (list) list.push(t);
		else byAmount.set(t.amountCents, [t]);
	}
	const used = new Set<string>();
	const pairs: TwiceWritten[] = [];
	for (const w of written) {
		const apart = (day: string) => Math.abs(daysBetween(w.bookingDate, day));
		const same = (byAmount.get(w.amountCents) ?? [])
			.filter((t) => !used.has(t.id) && apart(t.bookingDate) <= NEAR_DAYS)
			.sort((a, b) => apart(a.bookingDate) - apart(b.bookingDate))[0];
		if (!same) continue;
		used.add(same.id);
		pairs.push({ written: w, bank: same });
	}
	const paired = new Set(pairs.map((p) => p.written.id));
	for (const w of written) {
		if (paired.has(w.id) || !isMoneyIn(w)) continue;
		if (saysPay(w, s.settings) === "other") continue;
		const [pay] = s.transactions.filter(
			(t) =>
				!(bank ? isWritten(t) : byHand(t)) &&
				!used.has(t.id) &&
				isMoneyIn(t) &&
				(t.isSalary || saysPay(t, s.settings) === "pay") &&
				Math.abs(t.amountCents - w.amountCents) <=
					w.amountCents * PAY_NEAR_SHARE &&
				Math.abs(daysBetween(t.bookingDate, w.bookingDate)) <= PAY_NEAR_DAYS,
		);
		if (!pay) continue;
		used.add(pay.id);
		pairs.push({ written: w, bank: pay });
	}
	return pairs;
}

const isPayPair = (p: TwiceWritten) =>
	p.written.category === "INCOME" && p.written.amountCents > 0;

/** The snapshot every figure is made from: a pay they wrote and their bank sent is one pay, the bank's. An
 * expense there twice makes what is left too low until they look; a pay there twice would make it too high. */
export function countedOnce(s: Snapshot): Snapshot {
	const twice = new Set(
		writtenTwice(s)
			.filter(isPayPair)
			.map((p) => p.written.id),
	);
	return twice.size
		? { ...s, transactions: s.transactions.filter((t) => !twice.has(t.id)) }
		: s;
}

export function twiceRule(c: Ctx): Nudge[] {
	const pairs = writtenTwice(c.told);
	if (!pairs.length) return [];
	const one = pairs.length === 1;
	// a new pair brings back a card that was dismissed
	const last = pairs.map((p) => p.written.id).sort();
	const pays = pairs.filter(isPayPair).length;
	const from = c.written ? "of the file you gave" : "your bank sent";
	const like = `like ${one ? "one" : "lines"} ${from}: same amount${pays ? ", or nearly for a pay" : ""}, about the same day.`;
	const counts =
		pays === pairs.length
			? `Only the ${c.written ? "file" : "bank"}'s counts.`
			: `${pays ? "Both count, except for the pay," : "Both count,"} so the month looks more expensive than it was.`;
	return [
		n(
			"B1",
			`B1:${pairs.length}:${last.at(-1)}`,
			"watch",
			one ? "One line is there twice" : `${pairs.length} lines are there twice`,
			`${one ? "A line you wrote looks" : `${pairs.length} lines you wrote look`} ${like} ${counts} Look at ${one ? "it" : "them"} in Settings and remove yours if it is the same payment.`,
			[{ label: "Look at them", href: "/settings#bank" }],
		),
	];
}
