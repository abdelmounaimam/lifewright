// Nudges, a fact with a number, one precise move, a deadline, never guilt.
// Each rule family lives in its own file; this one runs them in order, drops dismissed and duplicate keys,
// sorts by severity, and picks the few shown today.

import type { Nudge, StatusLevel } from "../../contract";
import { asksToSetAside } from "../budget";
import type { Ctx } from "../context";
import { toldRules } from "../told-lines";
import { twiceRule } from "../twice";
import { waitsForPay } from "../written";
import { categoryRules } from "./categories";
import { chargeRules } from "./charges";
import { faithRules } from "./faith";
import { debtRules } from "./goals";
import { bigSpendRule, overdueRules, paceRules } from "./pace";
import { payRules } from "./pay";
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
	"S1 P0 P1 P2 P3 P4 P5 P6 P7 B1 R2 R3 R4 R5 C1 C2 C3 C4 C5 E2 E3 E4 E5 E6 E7 F1 W2 W3 W8".split(
		" ",
	),
);

/** Every figure rests on the pay and the home: a doubt on them is asked before any warning worked out from it. */
const QUESTIONS = new Set(["P0", "P1", "P3", "P4", "P5", "P6", "P7"]);

/** What judges a month against its plan: not the month somebody without a bank starts in, which the plan does
 * not ask anything of, nor who has no pay to set anything aside from. */
const PLAN_RULES = new Set("R1 R2 C1 C2 C3 C4 C5 E2 E4 E5 E6".split(" "));
/** A day of what is free beside a day of the plan: it judges no month, but where a pay opens it. */
const PACE_RULES = new Set("R1 R2".split(" "));
const PAY_PLAN_RULES = new Set("E2 E3 E4 E5 E6".split(" "));

function holds(c: Ctx, rule: string): boolean {
	if (c.irregular && PAY_PLAN_RULES.has(rule)) return false;
	if (!c.written) return true;
	if (!WRITTEN_RULES.has(rule)) return false;
	// how long the money lasts says it better than a pace to the end of the month
	if (c.irregular) return !PACE_RULES.has(rule);
	if (!c.byPay && PACE_RULES.has(rule)) return !waitsForPay(c);
	return !PLAN_RULES.has(rule) || asksToSetAside(c, c.current);
}

export function allNudges(c: Ctx): Nudge[] {
	return c.cached("nudges", () => {
		// nothing is known yet: the screen asks for the balance, and that is all
		if (c.needsBalance) return [];
		const dismissed = new Set(
			c.s.nudgeLog.filter((l) => l.dismissedAt).map((l) => l.key),
		);
		const byKey = new Map<string, Nudge>();
		const rules = [
			paceRules,
			payRules,
			toldRules,
			chargeRules,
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
				if (!dismissed.has(x.key) && !byKey.has(x.key) && holds(c, x.rule))
					byKey.set(x.key, x);
		return [...byKey.values()].sort(
			(a, b) =>
				Number(QUESTIONS.has(b.rule)) - Number(QUESTIONS.has(a.rule)) ||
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
