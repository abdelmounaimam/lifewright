// Waiting: until payday, on next month's envelope (or the pot after next payday) and next month's donors;
// on a provision's pot alone, payday by payday; and a wait that turns into a dated yes when the purchase
// was asked for a day the money is there by.

import type { Cents, Day, EnvelopeId } from "../../contract";
import { ENVELOPE_BY_ID } from "../../envelopes";
import { planLine } from "../budget";
import { emergencyName, savingsDelay } from "../shortfall";
import { listOf } from "../text";
import {
	type AffordDraft,
	type AffordInputs,
	cutFor,
	donorLinesOf,
	type PotStep,
	potAt,
} from "./context";

/** Next month's envelope (or the pot after payday) and next month's donors cover it: wait for payday. */
export function paydayCovers(x: AffordInputs): boolean {
	return x.amount <= x.nextEnv + x.nextDonors;
}

/** Wait until payday; beyond the envelope's own part: next month's donors in order, each up to its plan
 * line. */
export function waitForPayday(x: AffordInputs, d: AffordDraft): void {
	const { amount, label, nextEnv, provision, until } = x;
	d.verdict = "wait";
	d.waitUntil = x.sts.nextPayday;
	let need = amount - nextEnv;
	for (const donor of x.nextDonorLines) {
		if (need <= 0) break;
		const take = Math.min(need, donor.line);
		d.laterTakes.push({
			envelope: donor.id,
			amountCents: take,
			month: x.nextKey,
		});
		need -= take;
	}
	const donorNames = d.laterTakes.map(
		(t) => ENVELOPE_BY_ID[t.envelope as EnvelopeId].label,
	);
	d.reasons.push(
		amount <= nextEnv
			? provision
				? `After payday on ${until}, the ${label} pot holds ${x.c.say.money(nextEnv)} (${x.c.say.money(x.potNow)} now and next month's ${x.c.say.money(nextEnv - x.potNow)}): it covers it.`
				: `After payday on ${until}, next month's ${label} (${x.c.say.money(nextEnv)}) covers it.`
			: `After payday on ${until}, ${provision ? `the ${label} pot` : `next month's ${label}`} holds ${x.c.say.money(nextEnv)}: with ${x.c.say.money(amount - nextEnv)} from next month's ${listOf(donorNames)}, it covers it.`,
	);
	if (provision) {
		potGapNote(x, d, cutFor(x, nextEnv));
		noCutNote(x, d);
	}
}

/** Wait on the pot alone: it fills by its plan line each payday and holds enough after `hit`. */
export function waitOnPot(x: AffordInputs, d: AffordDraft, hit: PotStep): void {
	d.verdict = "wait";
	d.waitUntil = hit.day;
	d.reasons.push(
		`The ${x.label} pot gets ${x.c.say.money(hit.line)} each payday in the plan: after payday on ${x.c.say.dayAround(hit.day, x.today)} it holds ${x.c.say.money(hit.pot)}, enough for it.`,
	);
	potGapNote(x, d, cutFor(x, hit.pot));
	noCutNote(x, d);
}

/** Said once a wait counts (part of) the pot's share of this month's gap as closed by the savings
 * transfer. */
export function potGapNote(
	x: AffordInputs,
	d: AffordDraft,
	cut: Cents = x.gapToSavings,
): void {
	if (cut <= 0) return;
	d.savingsCut = cut;
	d.reasons.push(
		`This counts ${x.c.say.money(cut)} of the pot the gap plan would take: close that part of the gap by moving ${x.c.say.money(cut)} less to savings this month instead, which delays ${savingsDelay(x.c)}.`,
	);
}

/** A dated wait on the pot that leans on the savings cut: the date without it too (the pot then closes
 * its whole share of this month's gap and the savings transfer goes to the emergency fund as planned). */
function noCutNote(x: AffordInputs, d: AffordDraft): void {
	if (d.savingsCut <= 0) return;
	const plain = x.potSteps.find((p) => p.pot - x.gapToSavings >= x.amount);
	d.reasons.push(
		plain
			? `Without touching savings (${emergencyName(x.c)} first): after payday on ${x.c.say.dayAround(plain.day, x.today)}.`
			: `Without touching savings (${emergencyName(x.c)} first), the ${x.label} pot alone does not get there within a year.`,
	);
}

/** A date was asked for and the money is there by then, on what the wait leans on (said): a yes. A day
 * later than the wait is answered on that day (onAskedDay). Any other answer keeps no later takes. */
export function datedYes(x: AffordInputs, d: AffordDraft): void {
	const day = x.q.day;
	if (!(d.verdict === "wait" && d.waitUntil && day && d.waitUntil <= day)) {
		d.laterTakes.length = 0;
		return;
	}
	if (day > d.waitUntil && onAskedDay(x, d, day)) return;
	d.verdict = "yes";
	if (d.savingsCut > 0)
		d.laterTakes.push({
			envelope: "savings",
			amountCents: d.savingsCut,
			month: x.m.key,
		});
	const fromNext = d.laterTakes.filter((t) => t.envelope !== "savings");
	const conditions = [
		...(fromNext.length
			? [
					`${x.c.say.money(fromNext.reduce((t, t2) => t + t2.amountCents, 0))} from next month's ${listOf(fromNext.map((t) => ENVELOPE_BY_ID[t.envelope as EnvelopeId].label))}`,
				]
			: []),
		...(d.savingsCut > 0
			? [`${x.c.say.money(d.savingsCut)} less to savings this month`]
			: []),
	];
	d.reasons.unshift(
		`By ${x.c.say.dayAround(day, x.today)} it fits${conditions.length ? `, with ${conditions.join(" and ")}` : ""}.`,
	);
}

/**
 * The yes for a day later than the wait, read on that day rather than on next payday: a provision's pot
 * as it is then (potAt), with no savings cut when it covers the price beyond its share of this month's
 * gap, else only the cut still needed then; a flexible envelope on the plan lines of that day's month
 * (its own, then that month's donors), named. False when that day's own money does not cover it: the
 * wait's answer stands.
 */
function onAskedDay(x: AffordInputs, d: AffordDraft, day: Day): boolean {
	const when = x.c.say.dayAround(day, x.today);
	if (x.provision) {
		const pot = potAt(x, day);
		if (pot < x.amount) return false;
		const cut = cutFor(x, pot);
		d.verdict = "yes";
		d.reasons.length = 0;
		d.savingsCut = 0;
		d.laterTakes.length = 0;
		d.reasons.push(
			`By ${when} it fits${cut > 0 ? `, with ${x.c.say.money(cut)} less to savings this month` : ""}.`,
			`With its plan line each payday, the ${x.label} pot holds ${x.c.say.money(pot)} by then${cut > 0 ? "" : x.gapToSavings > 0 ? ": enough for it even once it has closed its share of this month's gap" : ": enough for it"}.`,
		);
		if (cut > 0) {
			potGapNote(x, d, cut);
			d.laterTakes.push({
				envelope: "savings",
				amountCents: cut,
				month: x.m.key,
			});
		}
		return true;
	}
	const bm = x.c.cal.of(day);
	if (bm.key === x.nextKey) return false;
	const own = planLine(x.c, bm, x.env);
	const takes: AffordDraft["laterTakes"] = [];
	let need = x.amount - own;
	for (const donor of donorLinesOf(x.c, bm, x.env)) {
		if (need <= 0) break;
		const take = Math.min(need, donor.line);
		takes.push({ envelope: donor.id, amountCents: take, month: bm.key });
		need -= take;
	}
	if (need > 0) return false;
	const month = x.c.say.monthName(bm.key);
	const names = listOf(
		takes.map((t) => ENVELOPE_BY_ID[t.envelope as EnvelopeId].label),
	);
	const fromOthers = x.c.say.money(
		takes.reduce((t, x2) => t + x2.amountCents, 0),
	);
	d.verdict = "yes";
	d.reasons.length = 0;
	d.savingsCut = 0;
	d.laterTakes = takes;
	d.reasons.push(
		`By ${when} it fits${takes.length ? `, with ${fromOthers} from ${month}'s ${names}` : ""}.`,
		takes.length
			? `${month}'s ${x.label} holds ${x.c.say.money(own)}: with ${fromOthers} from ${month}'s ${names}, it covers it.`
			: `${month}'s ${x.label} (${x.c.say.money(own)}) covers it.`,
	);
	return true;
}
