// What closes a negative safe to spend (R3, the afford sheet's shortfall option) and what a smaller
// savings transfer pushes back: shared by the nudges and "can I afford it".

import type { Cents } from "../contract";
import { donorLeft, envelopeStatuses } from "./budget";
import type { Ctx } from "./context";
import {
	incomeBeforePayday,
	firstLevelTarget,
	safeToSpend,
	safetyGoal,
} from "./safe-to-spend";

export function emergencyName(c: Ctx): string {
	const acc = c.s.accounts.find((a) => a.role === "emergency");
	return acc ? "the emergency fund" : "your savings";
}

/** One promise R3 can give up to close a negative safe to spend. */
export interface ShortfallSource {
	id: "savings" | "unexpected" | "family_travel" | "loan" | "buffer";
	cents: Cents;
	say: (x: Cents) => string;
}

/**
 * What R3 proposes to close a negative safe to spend: the promises that cover it alone (the first two),
 * else the ones that cover it together, in order. `named` are the sources the sentence names; `expected`
 * is what the first proposal asks of each source (an envelope paying for its own purpose keeps that much aside).
 * The family envelope comes first when it covers the gap alone: cutting the savings transfer delays the fund.
 */
export function shortfallPlan(c: Ctx): {
	missing: Cents;
	named: ShortfallSource[];
	expected: Partial<Record<ShortfallSource["id"], Cents>>;
	option: string;
} {
	const m = c.current;
	const sts = safeToSpend(c);
	const missing = Math.max(0, -sts.safe.periodCents);
	// the cash is there but already promised: only giving up part of a promise closes the gap
	// (spending less does not, safe to spend counts no flexible spending), and only the ones that can
	const envs = envelopeStatuses(c, m);
	const pot = (id: string) => {
		const e = envs.find(
			(x) => x.envelope === id && sts.keeps.includes(x.envelope),
		);
		return e ? Math.max(0, donorLeft(e)) : 0;
	};
	const lender = c.loan;
	const delays = savingsDelay(c);
	const promised: ShortfallSource[] = [
		{
			id: "savings",
			cents: sts.parts.savings,
			say: (x) =>
				`move ${c.say.money(x)} less to savings this month (${c.say.money(sts.parts.savings)} still to transfer), which delays ${delays}`,
		},
		{
			id: "unexpected",
			cents: pot("unexpected"),
			say: (x) =>
				`take ${c.say.money(x)} from Unexpected & health (${c.say.money(pot("unexpected"))} left)`,
		},
		{
			id: "family_travel",
			cents: pot("family_travel"),
			say: (x) =>
				`take ${c.say.money(x)} from the Family, travel & gifts envelope (${c.say.money(pot("family_travel"))} left)`,
		},
		{
			id: "loan",
			cents: sts.routing.loanBeyondPlan,
			say: (x) => {
				// expected income before payday that will pay the catch up anyway: name it
				const from = incomeBeforePayday(c).filter((y) => y.loanCents > 0);
				const covered = from.reduce((t, y) => t + y.loanCents, 0);
				if (from.length && covered >= x)
					return `pay ${c.say.money(x)} of ${lender}'s catch up from ${from.map((y) => `${y.event.label} (${c.say.money(y.event.amountCents)} expected ${c.say.dayAround(y.event.day, c.s.today)})`).join(" and ")} instead of from the account (the schedule asks ${c.say.money(sts.routing.loanBeyondPlan)} more than the plan)`;
				return `pay ${c.say.money(x)} of ${lender}'s catch up after ${c.turn} (the schedule asks ${c.say.money(sts.routing.loanBeyondPlan)} more than the plan)`;
			},
		},
		{
			id: "buffer",
			cents: sts.parts.buffer,
			say: (x) =>
				`let the buffer go down by ${c.say.money(x)} (${c.say.money(sts.parts.buffer)} kept)`,
		},
	];
	const sources = promised.filter((x) => x.cents > 0);
	const covers = sources.filter((x) => x.cents >= missing);
	const family = covers.find((x) => x.id === "family_travel");
	const single = (
		family ? [family, ...covers.filter((x) => x !== family)] : covers
	).slice(0, 2);
	const first = single[0];
	if (single.length === 2)
		return {
			missing,
			named: single,
			expected: first ? { [first.id]: missing } : {},
			option: `Two ways to close it: ${single.map((x) => x.say(missing)).join(", or ")}. Which one do you pick?`,
		};
	if (first)
		return {
			missing,
			named: single,
			expected: { [first.id]: missing },
			option: `What closes it: ${first.say(missing)}.`,
		};
	let need = missing;
	const combo: string[] = [];
	const named: ShortfallSource[] = [];
	const expected: Partial<Record<ShortfallSource["id"], Cents>> = {};
	for (const x of sources) {
		if (need <= 0) break;
		const take = Math.min(need, x.cents);
		combo.push(x.say(take));
		named.push(x);
		expected[x.id] = take;
		need -= take;
	}
	return {
		missing,
		named,
		expected,
		option:
			need <= 0
				? `No single one covers it; together: ${combo.join(", ")}.`
				: `${combo.length ? `Even together (${combo.join(", ")}), ${c.say.money(need)} is still missing` : `Nothing promised can be given up`}: unless a payment can wait until after ${c.turn}, it comes out of ${emergencyName(c)}. Pick which one this week.`,
	};
}

/** What a smaller savings transfer pushes back: the emergency fund while it is short, else the goals. */
export function savingsDelay(c: Ctx): string {
	const emergency = c.balances.emergency(c.s.today);
	const safety = safetyGoal(c);
	const floor = Math.max(firstLevelTarget(c), safety?.targetCents ?? 0);
	return emergency < floor ? emergencyName(c) : "the savings goals";
}
