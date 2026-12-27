// Debt and goals: D1 to D3 (the loan's schedule, the goals and the first level).

import { addDays, daysBetween } from "@lifewright/app/dates";

import type { Nudge } from "../../contract";
import { emergencyMonths } from "../budget";
import type { Ctx } from "../context";
import { debtView } from "../debt";
import { goalStatuses } from "../goals";
import { emergencyOutlook } from "../projection";
import { emergencyName, shortfallPlan } from "../shortfall";
import { round10 } from "../text";
import { n } from "./make";

export function debtRules(c: Ctx): Nudge[] {
	const out: Nudge[] = [];
	const today = c.s.today;
	const m = c.current;
	const debt = debtView(c);
	const b = c.s.settings.loan;
	const firstPlan = [...b.plan].map((p) => p.month).sort()[0];
	if (debt && debt.leftCents > 0 && firstPlan && m.key >= firstPlan) {
		const last = debt.payments[0]?.day ?? null;
		if (!last || daysBetween(last, today) > 45) {
			const due = b.plan.find((p) => p.month === m.key)?.amountCents ?? 0;
			out.push(
				n(
					"D1",
					`D1:${m.key}`,
					"watch",
					`No payment to ${c.loan}`,
					`No payment to ${c.loan} since ${last ? c.say.dayAround(last, today) : "the start"}.${due ? ` The plan has ${c.say.money(due)} this month,` : ""} ${c.say.money(debt.leftCents)} left. A transfer before ${c.say.dayAround(addDays(m.end, 1), today)} keeps the plan.`,
					[{ label: "See the debt", href: "/goals#debt" }],
				),
			);
		}
	}
	// D2: the first level was drawn this month
	const emergency = new Set(
		c.s.accounts.filter((a) => a.role === "emergency").map((a) => a.id),
	);
	const drawn = c.s.transactions
		.filter(
			(t) =>
				emergency.has(t.accountId) &&
				t.amountCents < 0 &&
				t.bookingDate >= m.start &&
				t.bookingDate <= today,
		)
		.reduce((s, t) => s - t.amountCents, 0);
	const refilled = c.s.transactions
		.filter(
			(t) =>
				emergency.has(t.accountId) &&
				t.amountCents > 0 &&
				t.bookingDate >= m.start &&
				t.bookingDate <= today,
		)
		.reduce((s, t) => s + t.amountCents, 0);
	if (drawn > refilled && drawn > 0) {
		const net = drawn - refilled;
		const bal = c.balances.emergency(today);
		out.push(
			n(
				"D2",
				`D2:${m.key}`,
				"watch",
				`${c.say.money(net)} taken from savings`,
				`${c.say.money(net)} taken from ${emergencyName(c)} this month (${c.say.money(bal)} left, ${c.say.months(emergencyMonths(c))}). Rebuild it over 3 months with ${c.say.money(round10(net / 3, c.scale))} more ${c.byPay ? "on each payday" : "each month"}?`,
				[{ label: "Open goals", href: "/goals#goals" }],
			),
		);
	}
	for (const g of goalStatuses(c)) {
		const k = g.goal.kind;
		if (
			!g.active ||
			(k !== "emergency" &&
				k !== "provision" &&
				k !== "project" &&
				k !== "custom") ||
			g.status === "good" ||
			g.status === "neutral"
		)
			continue;
		const target = g.goal.targetDay
			? c.say.monthName(g.goal.targetDay.slice(0, 7))
			: null;
		const keep = target ?? "the date";
		const isEmergency = g.goal.kind === "emergency";
		// money already on its way, on the same outlook as the goal row and can I afford it
		const o = isEmergency ? emergencyOutlook(c, g.goal, g.currentCents) : null;
		const parts: string[] = [];
		if (o && o.waitingCents > 0)
			parts.push(
				`${c.say.money(o.waitingCents)} of exceptional income waiting in the main account`,
			);
		if (o && o.leftoverCents > 0)
			parts.push(
				`${c.say.money(o.leftoverCents)} left over from earlier months`,
			);
		for (const e of o?.incoming ?? [])
			parts.push(
				`${e.label} expected on ${c.say.dayAround(e.day, today)} (${c.say.money(e.amountCents)})`,
			);
		// expected spending of later months before the target day comes out of the same transfers
		if (o && o.spendingCents > 0 && parts.length)
			parts[parts.length - 1] +=
				`, less ${c.say.money(o.spendingCents)} of expected spending before then,`;
		const onTheWay = o?.onTheWayCents ?? 0;
		const after = g.currentCents + onTheWay;
		const withSavings = o ? o.expectedCents : after;
		// what the plan's own transfers leave missing on the target day (the goal row's projection)
		const byTarget =
			o?.byTargetCents != null
				? Math.max(g.currentCents, o.byTargetCents)
				: null;
		const rest = Math.max(0, g.goal.targetCents - (byTarget ?? withSavings));
		let way = "";
		if (onTheWay > 0 && parts.length)
			way = `${parts.join(" and ")} bring${parts.length > 1 ? "" : "s"} it to ${c.say.money(after)} once moved there.`;
		if (o && o.savingsLeftCents + o.savingsShortCents > 0) {
			const planned = o.savingsLeftCents + o.savingsShortCents;
			// the part of the gap R3 asks of the savings transfer (the projection's assumption); when R3 offers
			// another way too, said as a condition
			const plan = o.savingsShortCents > 0 ? shortfallPlan(c) : null;
			const twoWays =
				plan !== null && plan.named.length > Object.keys(plan.expected).length;
			way += `${way ? " " : ""}${
				o.savingsShortCents > 0
					? o.savingsLeftCents <= 0
						? // nothing left of it for the fund: never "adds only £0"
							twoWays
							? `The ${c.say.money(planned)} savings transfer still to make this month goes entirely to closing the gap if you take the gap from savings: ${c.say.money(withSavings)}.`
							: `The ${c.say.money(planned)} savings transfer still to make this month goes entirely to closing the gap until ${c.turn}: ${c.say.money(withSavings)}.`
						: twoWays
							? `The ${c.say.money(planned)} savings transfer still to make this month adds only ${c.say.money(o.savingsLeftCents)} if you take the ${c.say.money(o.savingsShortCents)} gap from savings: ${c.say.money(withSavings)}.`
							: `The ${c.say.money(planned)} savings transfer still to make this month adds only ${c.say.money(o.savingsLeftCents)}, ${c.say.money(o.savingsShortCents)} of it closing the gap until ${c.turn}: ${c.say.money(withSavings)}.`
					: `With the ${c.say.money(planned)} savings transfer still to make this month, ${c.say.money(withSavings)}.`
			}`;
		}
		const alert = g.status === "alert";
		if (g.goal.targetDay && g.goal.targetDay < today) {
			// the date passed short of the target: a new date to pick, never "keeps December"
			const estimate = g.projectedDay
				? `estimate ${c.say.dayAround(g.projectedDay, today)}`
				: "no date in sight at the plan's pace";
			out.push(
				n(
					"D3",
					`D3:${g.goal.id}:${m.key}`,
					alert ? "alert" : "watch",
					`${g.goal.name}: pick a new date`,
					`${g.goal.name}: ${c.say.money(g.currentCents)} of ${c.say.money(g.goal.targetCents)}. ${way ? `${way} ` : ""}${c.say.dayAround(g.goal.targetDay, c.s.today)} passed: pick a new date (${estimate}). ${alert ? "It is still far: choose this week between a bigger transfer and a later date." : "Nothing urgent, only the date moves."}`,
					[{ label: "Open goals", href: "/goals#goals" }],
				),
			);
			continue;
		}
		if (g.neededPerMonthCents === null || g.neededPerMonthCents <= 0) continue;
		// emergency levels are judged on the plan's projection (their status), the others on their pace
		if (!isEmergency && g.actualPerMonthCents >= 0.7 * g.neededPerMonthCents)
			continue;
		let when: string;
		if (way && byTarget !== null && g.goal.targetDay)
			when = `${way} The next ${c.byPay ? "paydays" : "months"} bring it to about ${c.say.money(byTarget)} on ${c.say.dayAround(g.goal.targetDay, today)}.${rest > 0 ? ` To finish by ${c.say.dayAround(g.goal.targetDay, today)}, add ${c.say.money(rest)} on top of the planned transfers.` : ""}`;
		else if (way)
			when = `${way}${rest > 0 ? ` ${c.say.money(rest)} more keeps ${keep}.` : ""}`;
		else
			when = g.projectedDay
				? `With the plan's transfers, around ${c.say.dayAround(g.projectedDay, today)}${target ? ` instead of ${target}` : ""} (estimate).${byTarget !== null && rest > 0 && g.goal.targetDay ? ` To finish by ${c.say.dayAround(g.goal.targetDay, today)}, add ${c.say.money(rest)} on top of the planned transfers.` : ""}`
				: `${c.say.money(g.neededPerMonthCents)} a month would keep ${keep}.`;
		out.push(
			n(
				"D3",
				`D3:${g.goal.id}:${m.key}`,
				alert ? "alert" : "watch",
				`${g.goal.name} behind`,
				`${g.goal.name}: ${c.say.money(g.currentCents)} of ${c.say.money(g.goal.targetCents)}. ${when} ${alert ? `${isEmergency ? "On this course" : "At this pace"} ${keep} is missed: choose this week between a bigger transfer and a later date.` : "Nothing urgent, only the date moves."}`,
				[{ label: "Open goals", href: "/goals#goals" }],
			),
		);
	}
	return out;
}
