// "Can I afford it?": yes, yes from another envelope, wait (until payday, or until the emergency fund and
// some saving), or no (only by touching the emergency fund). Always with the price in hours of life.
// Never "yes" when the cash is not there: safe to spend must stay at zero or above once it is paid. Money
// taken from Unexpected, the family pot or Giving is already kept aside inside safe to spend, so it does
// not cost safe to spend a second time. While safe to spend is negative those pots pay only for their own
// purpose (a yes from the pot, with the answer's `shortfall`), never for another envelope, and only up to what
// they hold beyond the part of the gap the shortfall plan asks of them, or beyond it when the savings
// transfer can close that part instead (said plainly). Verdicts only get stricter as the amount grows.

import type { AffordAnswer, AffordVerdict } from "../contract";
import { type AffordQuery, affordInputs, newDraft } from "./afford/context";
import {
	alternativesFor,
	effectsOf,
	goalNotSavedNote,
	shortfallOf,
	takesOf,
	timingOf,
} from "./afford/effects";
import { chooseOnWhatIsThere } from "./afford/lasts";
import { buyNow, goalPays, payFromGoal, shortCaveat } from "./afford/now";
import { saveForIt } from "./afford/savings-route";
import { datedYes, nextMonthCovers, waitForPayday } from "./afford/wait";
import type { Ctx } from "./context";
import { basisOf, sourceOf } from "./written";

export type { AffordQuery };

/**
 * The answer, in steps that each read the inputs and add to the draft: a goal that holds the price, then
 * buying now (this month only), then waiting (payday, the pot, the savings route) when nothing fits now,
 * then the caveat of a short month, and the rows and fields the verdict implies.
 */
export function canIAfford(c: Ctx, q: AffordQuery): AffordAnswer {
	const x = affordInputs(c, q);
	const d = newDraft(x);
	if (goalPays(x)) payFromGoal(x, d);
	else if (!x.future) buyNow(x, d);
	if (d.verdict === null && c.irregular) {
		d.reasons.length = 0;
		chooseOnWhatIsThere(x, d);
	}
	if (d.verdict === null) {
		if (nextMonthCovers(x)) waitForPayday(x, d);
		else saveForIt(x, d);
		datedYes(x, d);
	}
	// only for a purchase now: one in April does not touch this month's pot or gap
	if (
		(d.verdict === "yes" || d.verdict === "yes_from_envelope") &&
		x.short &&
		!x.future &&
		d.waitUntil === null
	)
		shortCaveat(x, d);
	const alternatives = alternativesFor(x, d);
	const t = timingOf(x, d);
	const effects = effectsOf(x, d, t);
	goalNotSavedNote(x, d);
	return {
		// every path above settles it: the wait steps always end on a verdict
		verdict: d.verdict as AffordVerdict,
		amountCents: x.amount,
		envelope: x.env,
		fromEnvelope: d.fromEnvelope,
		waitUntil: d.waitUntil,
		waitMonths: d.verdict === "wait" ? d.waitMonths : null,
		...(d.lasts && { lasts: d.lasts }),
		waitIsEstimate:
			d.waitUntil !== null && (d.estimate || d.waitUntil !== x.sts.nextPayday),
		hoursOfLife: x.hoursOfLife,
		...(x.hoursSupposed && { hoursSupposed: true }),
		effects,
		takes: takesOf(x, d, t),
		reasons: d.reasons,
		alternatives,
		shortfallCents: x.short ? -x.period : 0,
		shortfall: shortfallOf(x),
		waitSavingsCutCents: d.verdict === "wait" ? d.savingsCut : 0,
		savingsCutCents: t.savingsCutCents,
		savingsCutDelays: t.delays,
		overEnvelopeCents: d.viaSurplus ? Math.max(0, x.amount - x.envReal) : 0,
		forNow: !x.future,
		basis: basisOf(c),
		source: sourceOf(c.s),
	};
}
