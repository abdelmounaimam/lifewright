// Pace and the month's cash: S1 (no pay in the plan yet), R1 to R3 (safe to spend, the daily pace, a short month), R4 (one big
// spend) and R5 (an expected one-off whose date has passed).

import { addDays, weekOf } from "@lifewright/app/dates";

import { merchantKey } from "#/bank/merchant";

import type { Nudge } from "../../contract";
import { ENVELOPE_BY_ID } from "../../envelopes";
import { coverOf, mayMove, monthTotal } from "../budget";
import type { Ctx } from "../context";
import {
	moveContext,
	overdueExpected,
	safeToSpend,
	shortfallKey,
} from "../safe-to-spend";
import { emergencyName, shortfallPlan } from "../shortfall";
import { ratio } from "../util";
import { n } from "./make";

/** Without a bank: what makes them short, and only that. */
function whyShort(c: Ctx): string {
	const there = c.balances.mainNow();
	const more = safeToSpend(c).parts.fixed;
	if (there >= 0)
		return "more must still leave your account than what is on it";
	return `your account is ${c.say.money(-there)} below zero${more ? `, and ${c.say.money(more)} must still leave it` : ""}`;
}

export function paceRules(c: Ctx): Nudge[] {
	const m = c.current;
	const sts = safeToSpend(c);
	// S1: nothing to measure against until the pay and the lines are known
	if (c.irregular) {
		if (sts.safe.paceCents <= 0)
			return [
				n(
					"S1",
					`S1:${m.key}`,
					"info",
					"What do you live on in a month?",
					"Say what an ordinary month costs you, your home included: then you see until when your money lasts, and how much of it is for this month.",
					[{ label: "Set the plan", href: "/settings#plan" }],
				),
			];
	} else if (c.plan(m.key).expectedNetCents <= 0)
		return [
			n(
				"S1",
				`S1:${m.key}`,
				"info",
				"Your plan has no pay yet",
				c.written
					? "Say what lands on your account each month, and how you want to share it: until then nothing is kept for the month after, and no pay is expected. It takes two minutes in Settings."
					: "Say what lands on your account each month, and how you want to share it: until then nothing can tell what is left to spend. It takes two minutes in Settings.",
				[{ label: "Set the plan", href: "/settings#plan" }],
			),
		];
	const {
		periodCents: period,
		perDayCents: perDay,
		paceCents: pace,
	} = sts.safe;
	const until = c.about ? c.turn : c.say.dayAround(sts.nextPayday, c.s.today);
	// the pay of this month has not landed yet: the balance is not the month's, never an alarm
	if (sts.salaryPending && period < 0) return [];
	const key = shortfallKey(c);
	if (key) {
		const missing = -period;
		const option = shortfallPlan(c).option;
		return [
			n(
				"R3",
				key,
				"alert",
				`${c.say.money(missing)} short until ${c.turn}`,
				`You are ${c.say.money(missing)} short until ${c.turnOn}: ${c.written ? whyShort(c) : "the money in the account is already promised (savings transfer, envelopes, expected one-offs, buffer)"}. ${option}`,
				[{ label: "See the month", href: "/month" }],
			),
		];
	}
	// after days without a word it is an estimate: the balance is asked, nobody is judged
	if (pace <= 0 || sts.safe.estimate) return [];
	const r = ratio(perDay, pace);
	// the gap to plan over the days to payday, said as it is: a calm week only closes a small one
	const gap = Math.max(0, (pace - perDay) * sts.daysLeft);
	const close =
		r >= 0.7
			? "A calm week and it is caught up."
			: r >= 0.5
				? "A few quiet days this week and a planned grocery run bring it back."
				: `That is ${c.say.money(gap)} less than the plan leaves for the ${sts.daysLeft} days to ${c.turn}: quiet days will not bring it back. Keep to groceries and what is already planned until ${until}, and look at what pushed it at the monthly review.`;
	const total = monthTotal(c, m);
	if (r >= 1 && total.over > 0)
		return [
			n(
				"R2",
				`R2:${m.key}:over`,
				"watch",
				`${c.say.money(total.over)} over the month's plan`,
				`Spent ${c.say.money(total.spent)} of the ${c.say.money(total.planned)} planned. ${c.say.whole(perDay)} a day is still free until ${c.turnOn}: it is money beyond the plan, not a part of it.`,
				[{ label: "See the month", href: "/month" }],
			),
		];
	if (r >= 1)
		return [
			n(
				"R1",
				`R1:${m.key}:${weekOf(c.s.today, c.s.weekStartsOn)}`,
				"good",
				"On pace",
				`${c.say.whole(perDay)} per day until ${c.turnOn}. You are on pace.`,
				[],
				true,
			),
		];
	return [
		n(
			"R2",
			`R2:${m.key}`,
			r >= 0.7 ? "watch" : "alert",
			`${c.say.whole(perDay)} a day until ${c.turn === "payday" ? until : c.turn}`,
			`${c.say.whole(perDay)} per day until ${until}, against ${c.say.whole(pace)} planned.${sts.parts.toEmergency > 0 ? ` The ${c.say.money(sts.parts.toEmergency)} left over from earlier months goes to ${emergencyName(c)} first, so it is not in the daily amount.` : ""} ${close}`,
			[{ label: "See the month", href: "/month" }],
		),
	];
}

export function bigSpendRule(c: Ctx): Nudge[] {
	const m = c.current;
	const recurring = new Set(c.recurring.map((r) => r.key));
	const moveCtx = moveContext(c, m);
	// what Unexpected has free once the overruns it already covers (C1, the Month view) are counted: one
	// donor is never offered twice for the same money
	const plan = coverOf(c, m, moveCtx);
	const room = plan.free.get("unexpected") ?? 0;
	const out: Nudge[] = [];
	for (const e of c.ledger.month(m).entries) {
		const tx = e.tx;
		if (
			!tx ||
			!e.envelope ||
			e.spend <= 15_000 * c.scale ||
			e.day < addDays(c.s.today, -7)
		)
			continue;
		const kind = ENVELOPE_BY_ID[e.envelope].kind;
		if (kind !== "flexible" && kind !== "watch") continue;
		if (recurring.has(merchantKey(tx.merchant)) || e.expectedId) continue;
		// never a move larger than what Unexpected has left, nor one the move rule refuses (a watch
		// envelope, or the month short): the server refuses both
		const movable = mayMove("unexpected", e.envelope, moveCtx);
		// the purchase took its envelope over and Unexpected already covers that overrun (the envelope's
		// "Cover it", C1): the same money, so no second move here, the envelope's cover is the one
		const earmarked = plan.rows.get(e.envelope);
		const covered =
			earmarked?.by === "unexpected" && earmarked.cents > 0
				? earmarked.cents
				: 0;
		const cover =
			movable && !covered ? Math.min(e.spend, Math.max(0, room)) : 0;
		const offer = covered
			? `Unexpected can cover ${c.say.exactMoney(covered)} of the ${c.say.money(earmarked?.over ?? 0)} ${ENVELOPE_BY_ID[e.envelope].label} is over, this purchase included: cover it from the envelope in Month or mark it as a planned purchase`
			: cover >= e.spend
				? `Cover it from Unexpected (${c.say.money(room - e.spend)} would be left)`
				: cover > 0
					? `Cover ${c.say.money(cover)} of it from Unexpected (all it has left)`
					: kind === "watch"
						? "Put it in its envelope, or mark it as a planned purchase"
						: !movable && room > 0
							? `While the month is short, Unexpected's money goes to closing the gap, not to another envelope: mark it as a planned purchase or leave it`
							: "Unexpected has nothing left: mark it as a planned purchase or leave it";
		out.push(
			n(
				"R4",
				`R4:${tx.id}`,
				"watch",
				`${c.say.money(e.spend)} at ${tx.merchant}`,
				`${c.say.money(e.spend)} at ${tx.merchant}, outside the plan. ${cover > 0 ? `${offer} or mark it as a planned purchase this week?` : `${offer}, this week?`}`,
				[
					...(cover > 0
						? [
								{
									label: "Cover from Unexpected",
									mutation: {
										type: "move_budget" as const,
										from: "unexpected" as const,
										to: e.envelope,
										amountCents: cover,
									},
								},
							]
						: []),
					...(covered ? [{ label: "Cover it in Month", href: "/month" }] : []),
					{ label: "Mark as planned", href: `/transactions?tx=${tx.id}` },
				],
				false,
				[tx.merchant],
			),
		);
	}
	return out.slice(0, 1);
}

/**
 * R5: an expected one-off whose date has passed with nothing matched (overdueExpected). An expense is
 * still kept aside in safe to spend until it is matched or deleted; an income is not counted until it
 * lands. Income safe to spend still awaits with a late pay is left out (it is not late yet).
 */
export function overdueRules(c: Ctx): Nudge[] {
	const today = c.s.today;
	const sts = safeToSpend(c);
	return overdueExpected(c)
		.filter(
			(e) =>
				e.direction === "out" ||
				!(sts.parts.expectedIn > 0 && e.day >= c.current.start),
		)
		.map((e) => {
			const out = e.direction === "out";
			return n(
				"R5",
				`R5:${e.id}`,
				"watch",
				out ? `${e.label}: paid?` : `${e.label}: arrived?`,
				out
					? `${e.label} (${c.say.money(e.amountCents)}) was expected on ${c.say.dayAround(e.day, today)}: paid? still due? Paid in cash or cancelled, no bank line will come: delete it in Settings › Bank › expected one-offs. Until a payment matches it or you delete it, safe to spend keeps the ${c.say.money(e.amountCents)} aside.`
					: `${e.label} (${c.say.money(e.amountCents)}) was expected on ${c.say.dayAround(e.day, today)}: arrived? still due? Nothing counts it until it lands: if it comes later, delete it in Settings › Bank › expected one-offs and add it again with the new date; if it came in cash or will not come, delete it there.`,
				[{ label: "Open expected one-offs", href: "/settings#bank" }],
			);
		});
}
