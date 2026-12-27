// The rent, or the payment of the loan, under a name nobody knows. A line of the amount they told, that nothing
// sorted, is asked: "Is this your rent?" Until they say it is read as it: otherwise what left would still be
// waited for. Their yes is remembered for who was paid, so it is asked once.

import { daysBetween } from "@lifewright/app/dates";

import { isWritten } from "#/bank/written";

import type { Cents, Nudge, NudgeAction, Snapshot, TxRow } from "../contract";
import { ENVELOPE_BY_ID, envelopeOf } from "../envelopes";
import type { Ctx } from "./context";
import { ymOf } from "./dates";
import { planFor } from "./ledger";
import { n } from "./nudges/make";

/** From this close to the amount they told, it is that amount: a bank fee, a rounding. */
const SAME = 0.02;
/** One a month: a line that surely is it, this close, leaves nothing to ask. */
const MONTH_APART = 20;

export interface ToldLines {
	home: readonly TxRow[];
	loan: readonly TxRow[];
}

/** The lines read as their home and as the payment of their loan until they say. */
export function maybeTold(s: Snapshot): ToldLines {
	if (s.provider !== "none") return { home: [], loan: [] };
	const plan = planFor(s.plans, ymOf(s.today));
	const { home, loan } = s.settings;
	const nobodySorted = (t: TxRow) =>
		t.category === "OTHER" && !t.userCategorized && t.confidence < 0.5;
	const housing =
		plan.lines.find((l) => l.envelope === "housing")?.amountCents ?? 0;
	const homes = ofAmount(
		s,
		home?.guessed ? 0 : housing,
		(t) => t.category === "HOUSING",
		nobodySorted,
	);
	const taken = new Set(homes.map((t) => t.id));
	const billOrFamily = (t: TxRow) => {
		const env = envelopeOf(t.category);
		return (
			t.category === "FAMILY" ||
			(env && env !== "housing" && ENVELOPE_BY_ID[env].kind === "fixed")
		);
	};
	return {
		home: homes,
		loan: ofAmount(
			s,
			loan.monthlyCents ?? (loan.initialCents > 0 ? plan.debtTargetCents : 0),
			(t) => t.isDebtRepayment,
			// a loan is easily put with the bills, and one from a parent with the family
			(t) =>
				!t.debtUserSet &&
				!taken.has(t.id) &&
				Boolean(nobodySorted(t) || t.category === "DEBT" || billOrFamily(t)),
		),
	};
}

function ofAmount(
	s: Snapshot,
	told: Cents,
	sure: (t: TxRow) => boolean,
	may: (t: TxRow) => boolean,
): TxRow[] {
	if (told <= 0) return [];
	const known = s.transactions
		.filter((t) => sure(t) && -t.amountCents * 2 >= told)
		.map((t) => t.bookingDate);
	const out: TxRow[] = [];
	for (const t of [...s.transactions].sort((a, b) =>
		a.bookingDate.localeCompare(b.bookingDate),
	)) {
		if (!isWritten(t) || sure(t) || !may(t)) continue;
		if (Math.abs(-t.amountCents - told) > told * SAME) continue;
		if (
			known.some((d) => Math.abs(daysBetween(d, t.bookingDate)) < MONTH_APART)
		)
			continue;
		known.push(t.bookingDate);
		out.push(t);
	}
	return out;
}

/** The snapshot with these lines read as what they may be. */
export function withTold(s: Snapshot, { home, loan }: ToldLines): Snapshot {
	if (!home.length && !loan.length) return s;
	const homes = new Set(home.map((t) => t.id));
	const loans = new Set(loan.map((t) => t.id));
	return {
		...s,
		transactions: s.transactions.map((t): TxRow =>
			homes.has(t.id)
				? { ...t, category: "HOUSING" }
				: loans.has(t.id)
					? { ...t, category: "DEBT", isDebtRepayment: true }
					: t,
		),
	};
}

export function toldRules(c: Ctx): Nudge[] {
	const ask = (
		rule: string,
		t: TxRow | undefined,
		[title, amount]: [string, string],
		actions: (txId: string) => NudgeAction[],
	): Nudge[] =>
		t
			? [
					n(
						rule,
						`${rule}:${t.id}`,
						"watch",
						title,
						`${c.say.exactMoney(-t.amountCents)} to ${t.merchant} on ${c.say.dayAround(t.bookingDate, c.s.today)}: the amount you told for ${amount}. Until you say, it counts as it.`,
						actions(t.id),
						false,
						[t.merchant],
					),
				]
			: [];
	return [
		...ask(
			"P5",
			c.maybe.home.at(-1),
			["Is this your rent?", "your home"],
			(txId) => [
				{
					label: "Yes, my home",
					mutation: {
						type: "categorize",
						txId,
						category: "HOUSING",
						always: true,
					},
				},
				{
					label: "No, something else",
					mutation: { type: "categorize", txId, category: "OTHER" },
				},
			],
		),
		...ask(
			"P7",
			c.maybe.loan.at(-1),
			["Is this your loan?", "the payment of your loan"],
			(txId) => [
				{
					label: "Yes, my loan",
					mutation: { type: "repays_loan", txId, repays: true },
				},
				{
					label: "No, something else",
					mutation: { type: "repays_loan", txId, repays: false },
				},
			],
		),
	];
}
