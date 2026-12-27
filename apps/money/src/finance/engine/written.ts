// Without a bank there is no balance to start from. The month's money is then what the person said lands on
// their pay day, less what they wrote since: true from the first day, with nothing invented. What only a
// bank can tell (what they own, a net worth, months of savings) has no figure here.

import { addDays, daysBetween } from "@lifewright/app/dates";

import { isFromFile } from "#/bank/written";

import type { Cents, Day, MoneySource, Snapshot } from "../contract";
import { ENVELOPE_BY_ID } from "../envelopes";
import { FLEXIBLE, planLine, provisionCarry } from "./budget";
import type { Ctx } from "./context";
import { dueBetween } from "./recurring";
import { listOf } from "./text";

export const sourceOf = (s: Pick<Snapshot, "provider">): MoneySource =>
	s.provider === "none" ? "written" : s.provider === "mock" ? "demo" : "bank";

/** What an answer rests on, when it is not the person's bank. */
export function basisOf(c: Ctx): string | null {
	const source = sourceOf(c.s);
	if (source === "demo")
		return "This is the demo: the figures are invented, they are nobody's money.";
	return source === "written"
		? "This counts only what you told and wrote here: no bank is connected."
		: null;
}

/** The day the app started to count for them. */
export const startedOn = (s: Snapshot): Day =>
	s.settings.writtenSince ?? s.settings.loan.startDay;

interface Part {
	label: string;
	amountCents: Cents;
}

export interface WrittenMonth {
	/** what stands for the balance of the main account, the pots of earlier months included */
	main: Cents;
	/** the same as lines, without those pots */
	lines: Part[];
	/** the fixed charges of the plan not written yet */
	fixed: Cents;
	fixedLines: Part[];
	/** what the pots brought from earlier months */
	carry: Cents;
}

/** Everyday spending of the days before the person started, as the plan has it: they did not write it, and
 * it is not left either. What is written of those days comes off it, and a file of their bank that covers
 * them says it instead. */
function beforeStart(c: Ctx): Cents {
	const m = c.current;
	let from = startedOn(c.s);
	for (const t of c.s.transactions)
		if (isFromFile(t) && t.bookingDate < from) from = t.bookingDate;
	if (from <= m.start || from > m.end) return 0;
	const total = daysBetween(m.start, m.end) + 1;
	const plan = FLEXIBLE.reduce((t, e) => t + planLine(c, m, e), 0);
	const known = c.ledger.monthUpTo(m, addDays(from, -1));
	const written = FLEXIBLE.reduce(
		(t, e) => t + (known.byEnvelope.get(e) ?? 0),
		0,
	);
	return Math.max(
		0,
		Math.round((plan * daysBetween(m.start, from)) / total) - written,
	);
}

/** The current month's money, from what was told and written. */
export function writtenMonth(c: Ctx): WrittenMonth {
	return c.cached("written-month", () => {
		const m = c.current;
		const today = c.s.today;
		const t = c.ledger.monthUpTo(m, today);
		const told = m.payday?.cents === null;
		const pay = told ? c.plan(m.key).expectedNetCents : (m.payday?.cents ?? 0);
		const otherIn = t.income + t.exceptionalIn + t.loanIn - pay;
		const spent = t.spend + t.exceptionalOut;
		const aside = t.saved + t.debtRepaid;
		const before = beforeStart(c);
		const carry = [...provisionCarry(c, m).values()].reduce(
			(sum, x) => sum + x,
			0,
		);
		const due = dueBetween(c.recurring, m.start, today, m.end);
		const fixed = c
			.plan(m.key)
			.lines.filter((l) => ENVELOPE_BY_ID[l.envelope].kind === "fixed")
			.map((l) => ({
				id: l.envelope,
				cents: Math.max(
					0,
					planLine(c, m, l.envelope) - (t.byEnvelope.get(l.envelope) ?? 0),
					// a charge seen every month that the plan has too small
					due
						.filter((x) => x.item.envelope === l.envelope)
						.reduce((sum, x) => sum + x.cents, 0),
				),
			}))
			.filter((l) => l.cents > 0);
		const home = fixed.find((l) => l.id === "housing")?.cents ?? 0;
		const rest = fixed.filter((l) => l.id !== "housing");
		const restCents = rest.reduce((sum, l) => sum + l.cents, 0);
		const lines: Part[] = [
			{
				label: told ? "Your pay, as you told it" : "Your pay",
				amountCents: pay,
			},
			{ label: "Other money in, as written", amountCents: otherIn },
			{ label: "Spent, as written", amountCents: -spent },
			{
				label: c.shown.loan
					? "Set aside and paid back, as written"
					: "Set aside, as written",
				amountCents: -aside,
			},
			{
				label: "Everyday spending before you started, as in the plan",
				amountCents: -before,
			},
		];
		return {
			main: carry + lines.reduce((sum, l) => sum + l.amountCents, 0),
			lines,
			fixed: home + restCents,
			fixedLines: [
				{ label: "Your home, in the plan", amountCents: -home },
				{
					label: `${listOf(rest.map((l) => ENVELOPE_BY_ID[l.id].label))}, in the plan`,
					amountCents: -restCents,
				},
			],
			carry,
		};
	});
}
