// Buying now: from a goal saved for it, from the envelope, from safe to spend's room beyond every
// envelope's plan, or from this month's donors. Never a yes without the cash: safe to spend must stay at
// zero or above once it is paid (fits).

import { RESERVED } from "../safe-to-spend";
import { savingsDelay } from "../shortfall";
import { type AffordDraft, type AffordInputs, fits } from "./context";

/** A goal saved for this purchase already holds the price (never the emergency fund nor the debt). */
export function goalPays(x: AffordInputs): boolean {
	const { gs, goal } = x;
	return Boolean(
		gs &&
		goal &&
		goal.kind !== "emergency" &&
		goal.kind !== "debt" &&
		gs.currentCents >= x.amount,
	);
}

/** Yes from the goal: nothing leaves safe to spend nor the envelope. */
export function payFromGoal(x: AffordInputs, d: AffordDraft): void {
	if (!x.goal || !x.gs) return;
	d.verdict = "yes";
	d.cost = 0;
	d.ownTake = 0;
	d.reasons.push(
		`${x.goal.name} already holds ${x.c.say.money(x.gs.currentCents)}: this is what it was saved for.`,
	);
}

/** The purchase this month: the first way that fits, else why not now (the wait steps come next). */
export function buyNow(x: AffordInputs, d: AffordDraft): void {
	if (x.amount <= x.envLeft) payFromEnvelope(x, d);
	else if (
		!x.envReserved &&
		x.amount <= x.envLeft + x.surplus &&
		fits(x, x.amount)
	)
		payViaSurplus(x, d);
	else if (!x.short && x.amount <= x.envLeft + x.donorsLeft)
		payFromDonors(x, d);
	if (d.verdict === null) notWithoutCash(x, d);
}

/** The envelope has it. While short a pot pays for its own purpose only beyond its share of the gap, or
 * with the savings transfer closing that share instead. */
function payFromEnvelope(x: AffordInputs, d: AffordDraft): void {
	const { amount, envLeft, label, period } = x;
	d.cost = x.envReserved ? 0 : amount;
	const beyond = x.short && x.envReserved ? Math.max(0, amount - x.potFree) : 0;
	if (beyond <= x.savingsSpare && fits(x, d.cost)) {
		d.leftToSavings = beyond;
		d.verdict = "yes";
		d.reasons.push(
			d.cost === 0 && period < 0
				? `${label} has ${x.c.say.money(envLeft)} left this month, kept aside already: paid from the pot, safe to spend does not move.`
				: `${label} has ${x.c.say.money(envLeft)} left this month.`,
		);
		tight(x, d);
	}
}

/** The envelope is short but safe to spend has room beyond every envelope's plan. */
function payViaSurplus(x: AffordInputs, d: AffordDraft): void {
	const { amount, envLeft, label, surplus } = x;
	d.verdict = "yes";
	d.cost = amount;
	d.viaSurplus = true;
	d.reasons.push(
		`${envLeft > 0 ? `${label} has ${x.c.say.money(envLeft)} left; the` : "The"} ${envLeft > 0 ? "rest" : `${x.c.say.money(amount)}`} fits in safe to spend: ${x.c.say.money(surplus)} is free beyond what the envelopes still plan until payday on ${x.until}.`,
	);
}

/** This month's donors in order, each up to what it has free. Never while short: a pot then pays only for
 * its own purpose, no envelope covers another. */
function payFromDonors(x: AffordInputs, d: AffordDraft): void {
	const { amount, envLeft, label } = x;
	let need = amount - envLeft;
	for (const donor of x.donors) {
		if (need <= 0) break;
		const take = Math.min(need, donor.left);
		d.takes.push({ e: donor.e, take });
		need -= take;
	}
	const fromReserved = d.takes
		.filter((t) => RESERVED.includes(t.e.envelope))
		.reduce((t, t2) => t + t2.take, 0);
	d.cost = amount - fromReserved - (x.envReserved ? envLeft : 0);
	if (fits(x, d.cost)) {
		d.verdict = "yes_from_envelope";
		d.fromEnvelope = d.takes[0]?.e.envelope ?? null;
		const used = d.takes.map(
			(t) =>
				`${t.e.label} (${x.c.say.money(t.take)} of the ${x.c.say.money(x.free.get(t.e.envelope) ?? t.take)} it has free)`,
		);
		d.reasons.push(
			`${label} has ${x.c.say.money(envLeft)} left; the other ${x.c.say.money(amount - envLeft)} would come out of ${used.join(" and ")}.`,
		);
		if (used.length > 1)
			d.reasons.push(
				"It takes from more than one envelope: the rest of the month gets tight.",
			);
		tight(x, d);
	} else d.takes.length = 0;
}

/** The envelopes have room on paper, the account does not: never a yes without the cash. */
function notWithoutCash(x: AffordInputs, d: AffordDraft): void {
	const { amount, envLeft, label, period } = x;
	d.cost = amount;
	d.ownTake = Math.min(amount, envLeft);
	// short: said by the answer's `shortfall`, not here
	if (period >= 0 && amount <= envLeft + x.donorsLeft)
		d.reasons.push(
			`Safe to spend is ${x.c.say.money(period)} today: paying ${x.c.say.money(amount)} now would leave ${x.c.say.money(period - amount)} before payday on ${x.until}.`,
		);
	// food is not put off: the envelope has it, the month does not
	if (x.short && x.env === "groceries" && envLeft > 0)
		d.reasons.push(
			`${label} still has ${x.c.say.money(envLeft)} left, but the whole month is short: keep the basket to what the days until payday need.`,
		);
}

/** A yes that leaves safe to spend under what the other envelopes still plan this month: said. */
function tight(x: AffordInputs, d: AffordDraft): void {
	const after = x.period - d.cost;
	const need = Math.max(
		0,
		x.sts.parts.flexibleLeft - (x.envReserved ? 0 : d.ownTake),
	);
	if (d.cost > 0 && after < need)
		d.reasons.push(
			`Safe to spend goes from ${x.c.say.money(x.period)} to ${x.c.say.money(after)}, under the ${x.c.say.money(need)} the other envelopes still plan this month: keep the rest of the month calm.`,
		);
}

/** A yes now while safe to spend is negative: what the pot leaves for the gap (the shortfall itself is
 * the answer's `shortfall`, never a reason). */
export function shortCaveat(x: AffordInputs, d: AffordDraft): void {
	const { envLeft, label, potExpected } = x;
	if (x.envReserved && potExpected > 0 && d.ownTake > 0) {
		const after = Math.max(0, envLeft - d.ownTake);
		d.reasons.push(
			d.leftToSavings > 0
				? `${label} was set to close ${x.c.say.money(potExpected)} of that gap: after these ${x.c.say.money(d.ownTake)} it has ${x.c.say.money(after)} left, so ${x.c.say.money(d.leftToSavings)} of the gap has to come from moving ${x.c.say.money(d.leftToSavings)} less to savings this month, which delays ${savingsDelay(x.c)}.`
				: `${label} is also one way to close that gap: after these ${x.c.say.money(d.ownTake)} it has ${x.c.say.money(after)} left, still enough for the ${x.c.say.money(potExpected)} it is set to close.`,
		);
	}
}
