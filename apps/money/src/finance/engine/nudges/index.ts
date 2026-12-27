// Nudges, a fact with a number, one precise move, a deadline, never guilt.
// Each rule family lives in its own file; this one runs them in order, drops dismissed and duplicate keys,
// sorts by severity, and picks the few shown today.

import type { Nudge, StatusLevel } from "../../contract";
import type { Ctx } from "../context";
import { twiceRule } from "../twice";
import { categoryRules } from "./categories";
import { faithRules } from "./faith";
import { debtRules } from "./goals";
import { bigSpendRule, overdueRules, paceRules } from "./pace";
import { savingsRules } from "./savings";
import { winRules } from "./wins";

const SEVERITY: Record<StatusLevel, number> = {
	alert: 0,
	watch: 1,
	info: 2,
	good: 3,
	neutral: 4,
};

/** Without a bank, the rules that hold on what was told and written. The others speak of a balance, of a
 * transfer nobody would see, or praise a month that is only partly written. */
const WRITTEN_RULES = new Set(
	"S1 R2 R3 R4 R5 C1 C2 C3 C4 C5 E2 E3 E4 E5 E6 E7 F1 W2 W3 W8".split(" "),
);

export function allNudges(c: Ctx): Nudge[] {
	return c.cached("nudges", () => {
		const dismissed = new Set(
			c.s.nudgeLog.filter((l) => l.dismissedAt).map((l) => l.key),
		);
		const byKey = new Map<string, Nudge>();
		const rules = [
			paceRules,
			bigSpendRule,
			categoryRules,
			overdueRules,
			twiceRule,
			savingsRules,
			debtRules,
			faithRules,
			winRules,
		];
		for (const rule of rules)
			for (const x of rule(c))
				if (
					!dismissed.has(x.key) &&
					!byKey.has(x.key) &&
					(!c.written || WRITTEN_RULES.has(x.rule))
				)
					byKey.set(x.key, x);
		return [...byKey.values()].sort(
			(a, b) =>
				SEVERITY[a.status] - SEVERITY[b.status] ||
				Number(a.win) - Number(b.win) ||
				Number(b.push) - Number(a.push),
		);
	});
}

/** At most 3: the serious ones by severity, and one win when nothing is alarming. */
export function pickForToday(all: Nudge[], max = 3): Nudge[] {
	const serious = all.filter((x) => !x.win && x.status !== "good");
	const picked = serious.slice(0, max);
	if (!picked.some((x) => x.status === "alert") && picked.length < max) {
		const win = all.find((x) => x.win || x.status === "good");
		if (win) picked.push(win);
	}
	return picked;
}
