// No pay to come: a purchase is not a matter of waiting for one. Within the month's plan it is a yes; over it,
// the money is there and then lasts less long. They see the two days and choose.

import { lastsUntil } from "../written";
import type { AffordDraft, AffordInputs } from "./context";

export function chooseOnWhatIsThere(x: AffordInputs, d: AffordDraft): void {
	const { c, amount, period, today } = x;
	const { say } = c;
	const { free, planCents = period } = x.sts;
	const fits = Math.min(period, planCents);
	if (!x.future && amount <= fits) {
		d.verdict = "yes";
		d.viaSurplus = amount > x.envLeft;
		d.reasons.push(
			`It fits in what this month's plan still has: ${say.money(fits)}.`,
		);
		return;
	}
	if (amount > free) {
		d.verdict = "no";
		d.reasons.push(
			free > 0
				? `Only ${say.money(free)} of what is on your account waits for nothing else.`
				: "What is on your account already waits for what must leave it.",
		);
		return;
	}
	const before = lastsUntil(c);
	const after = lastsUntil(c, amount);
	const on = (day: string | null) =>
		day ? say.dayAround(day, today) : "more than five years from now";
	d.verdict = "choice";
	d.lasts = { before, after };
	d.reasons.push(
		before === after
			? `The money is there, over what the plan has for the month: it would still last until ${on(after)}.`
			: `The money is there, over what the plan has for the month: it would last until ${on(after)} instead of ${on(before)}, with nothing more coming in (estimate).`,
	);
}
