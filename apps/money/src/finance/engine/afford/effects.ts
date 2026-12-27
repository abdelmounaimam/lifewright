// The answer's rows and fields once the verdict is known: the alternatives, how much less goes to savings,
// what paying today does to safe to spend, the envelope, its donors, the emergency fund and a goal, the
// takes, and the shortfall of a short month.

import type { AffordAnswer, Cents, EnvelopeId } from "../../contract";
import { emergencyPath } from "../projection";
import { shortfallCardShown } from "../safe-to-spend";
import { emergencyName, savingsDelay, shortfallPlan } from "../shortfall";
import { type AffordDraft, type AffordInputs, realLeft } from "./context";

/** No "keep it on the list" nor "second hand" for food. */
export function alternativesFor(x: AffordInputs, d: AffordDraft): string[] {
	const alternatives: string[] = [];
	if (d.verdict !== "yes" && x.env !== "groceries") {
		alternatives.push(
			"Keep it on the list and look again at the monthly review.",
		);
		if (x.amount > 5_000 * x.c.scale)
			alternatives.push(
				"A second hand or refurbished option often halves the price.",
			);
	}
	return alternatives;
}

/** How the verdict reads in time: paid now, or later (a wait, or a dated yes). */
export interface Timing {
	now: boolean;
	later: boolean;
	/** how much less goes to savings this month because of this purchase */
	savingsCutCents: Cents;
	/** what that smaller transfer delays, said */
	delays: string | null;
	/** the smaller transfer delays the emergency fund itself */
	fundDelayed: boolean;
}

/** How much less goes to savings this month because of this purchase, whatever the verdict: a yes now
 * from a pot whose share of the gap the savings transfer then closes, or a wait / dated yes that counts
 * on it. Never for a "no" (nothing is bought). */
export function timingOf(x: AffordInputs, d: AffordDraft): Timing {
	const now = d.verdict === "yes" || d.verdict === "yes_from_envelope";
	const later = !now || (d.verdict === "yes" && d.waitUntil !== null);
	const savingsCutCents =
		d.verdict === "no"
			? 0
			: d.waitUntil === null
				? d.leftToSavings
				: d.savingsCut;
	const delays = savingsCutCents > 0 ? savingsDelay(x.c) : null;
	const fundDelayed = delays !== null && delays === emergencyName(x.c);
	return { now, later, savingsCutCents, delays, fundDelayed };
}

/** The rows say what paying today does: from the envelope, the donors and safe to spend as the text says.
 * A purchase dated after this month has no "if paid today" rows (it is not paid today): the emergency
 * fund and a goal only. */
export function effectsOf(
	x: AffordInputs,
	d: AffordDraft,
	t: Timing,
): AffordAnswer["effects"] {
	const { amount, emergency, envLeft, envReal, label, period } = x;
	// a choice says until when the money lasts: "short" would deny that it is there
	const effects: AffordAnswer["effects"] =
		x.future || d.verdict === "choice"
			? []
			: [
					{
						label: t.later ? "Safe to spend if paid today" : "Safe to spend",
						kind: "safe_to_spend",
						beforeCents: period,
						// a reserved pot's money is already outside safe to spend: only the part beyond it counts
						afterCents:
							period -
							(t.later
								? x.envReserved
									? Math.max(0, amount - envLeft)
									: amount
								: d.cost),
					},
					{
						// no envelope named: Personal & shopping was checked, and the row says it was a default
						label: `${label}${x.q.envelope ? "" : " (default)"} left`,
						kind: "envelope",
						defaulted: !x.q.envelope,
						beforeCents: envReal,
						afterCents:
							envReal - (t.later || d.viaSurplus ? amount : d.ownTake),
					},
				];
	for (const take of d.takes)
		effects.push({
			label: `${take.e.label} left`,
			kind: "donor",
			beforeCents: realLeft(take.e),
			afterCents: realLeft(take.e) - take.take,
		});
	// without a bank nobody knows what the fund holds: no row about it
	if (!x.c.written)
		effects.push(
			t.fundDelayed
				? {
						// a smaller savings transfer this month: the fund ends the month with that much less
						label: "Emergency fund after this month's transfer",
						kind: "emergency",
						// the transfer as the projection counts it: less the part of the gap R3 asks of it first
						beforeCents: emergency + emergencyPath(x.c).savingsLeftCents,
						afterCents:
							emergency +
							emergencyPath(x.c).savingsLeftCents -
							t.savingsCutCents,
					}
				: {
						label: "Emergency fund",
						kind: "emergency",
						beforeCents: emergency,
						afterCents:
							// the fund cannot give more than it holds: never below zero
							d.verdict === "no"
								? Math.max(
										Math.min(emergency, 0),
										emergency - Math.max(0, amount - Math.max(0, period)),
									)
								: emergency,
					},
		);
	if (x.gs && x.goal)
		// a goal cannot give more than it holds: never a negative goal
		effects.push({
			label: x.goal.name,
			kind: "goal",
			beforeCents: x.gs.currentCents,
			afterCents: Math.max(0, x.gs.currentCents - amount),
		});
	return effects;
}

/** A goal asked that does not hold the whole price: the rest is not saved for, said. */
export function goalNotSavedNote(x: AffordInputs, d: AffordDraft): void {
	const { gs, goal } = x;
	if (!gs || !goal) return;
	const notSaved = Math.max(0, x.amount - gs.currentCents);
	if (notSaved > 0 && goal.kind !== "emergency" && goal.kind !== "debt")
		d.reasons.push(
			`${goal.name} holds ${x.c.say.money(gs.currentCents)}: ${x.c.say.money(notSaved)} of the price is not saved for yet.`,
		);
}

/** This month's donors for a yes from another envelope; for a dated yes, what the wait leaned on; a yes
 * now that makes the savings transfer smaller: that part, as "savings". */
export function takesOf(
	x: AffordInputs,
	d: AffordDraft,
	t: Timing,
): NonNullable<AffordAnswer["takes"]> {
	if (d.laterTakes.length) return d.laterTakes;
	return [
		...d.takes.map((take) => ({
			envelope: take.e.envelope as EnvelopeId | "savings",
			amountCents: take.take,
			month: x.m.key,
		})),
		...(t.now && d.waitUntil === null && t.savingsCutCents > 0
			? [
					{
						envelope: "savings" as const,
						amountCents: t.savingsCutCents,
						month: x.m.key,
					},
				]
			: []),
	];
}

/** The month is short and the purchase is for now: the shortfall and what closes it, as fields. */
export function shortfallOf(x: AffordInputs): AffordAnswer["shortfall"] {
	return x.short && !x.future
		? {
				lead: `You are still ${x.c.say.money(-x.period)} short this month.`,
				option: (x.gapPlan ?? shortfallPlan(x.c)).option || null,
				card: shortfallCardShown(x.c),
			}
		: null;
}
