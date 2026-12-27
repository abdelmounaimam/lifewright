// P6: a charge they told, or that their lines show every month, had to leave some days ago and no line says it.
// It stays taken off what can be spent; one question settles it.

import { daysBetween } from "@lifewright/app/dates";

import type { Nudge } from "../../contract";
import type { Ctx } from "../context";
import { openCharges } from "../written";
import { n } from "./make";

/** People write a payment some days after it. */
const ASK_AFTER_DAYS = 3;

export function chargeRules(c: Ctx): Nudge[] {
	if (!c.written) return [];
	const asked = new Set(
		c.s.nudgeLog.filter((l) => l.dismissedAt).map((l) => l.key),
	);
	for (const { of: x, day } of openCharges(c)) {
		const key = `P6:${x.key}:${day}`;
		if (daysBetween(day, c.s.today) <= ASK_AFTER_DAYS || asked.has(key))
			continue;
		const what =
			x.key === "home"
				? "your rent"
				: x.key === "loan"
					? "the payment of your loan"
					: `your payment to ${x.name}`;
		const on = { what: x.key, day };
		return [
			n(
				"P6",
				key,
				"watch",
				`Did ${what} of ${c.say.dayAround(day, c.s.today)} leave?`,
				`No line says it, so ${c.say.money(x.cents)} stays taken off what you can spend. Another amount left? Write that one instead.`,
				[
					{
						label: "Yes, it left",
						mutation: {
							type: "charge_left",
							...on,
							left: {
								amountCents: x.cents,
								label:
									x.key === "home" && !x.paid.length
										? "Home"
										: x.key === "loan"
											? c.s.settings.loan.name || "Loan"
											: x.name,
								category: x.category,
							},
						},
					},
					{
						label: "No, it did not",
						mutation: { type: "charge_left", ...on, left: null },
					},
				],
				false,
				// a name of a line, quoted: theirs is not
				x.kind === "seen" ? [x.name] : [],
			),
		];
	}
	return [];
}
