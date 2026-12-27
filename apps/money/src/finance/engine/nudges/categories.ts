// Envelopes: C1 to C5, an envelope over or heading over its plan, with the cover a move can bring.

import { addDays, daysBetween } from "@lifewright/app/dates";

import type { Nudge, NudgeAction } from "../../contract";
import { ENVELOPE_BY_ID } from "../../envelopes";
import {
	coverOf,
	envelopeStatuses,
	FLEXIBLE,
	noDonorReason,
	PROVISIONS,
} from "../budget";
import type { Ctx } from "../context";
import { dayName } from "../dates";
import { lastOfWeek, moveContext } from "../safe-to-spend";
import { round10 } from "../text";
import { ratio } from "../util";
import { envelopeHref, n } from "./make";

export function categoryRules(c: Ctx): Nudge[] {
	const m = c.current;
	const envs = envelopeStatuses(c, m);
	const out: Nudge[] = [];
	const daysTotal = daysBetween(m.start, m.end) + 1;
	const elapsed = daysBetween(m.start, c.s.today) + 1;
	// an envelope is a matter of its month: its days left, today included (as in get_month)
	const daysLeft = daysBetween(c.s.today, m.end) + 1;
	const weekEnd = lastOfWeek(c);
	const nextWeek =
		weekEnd === c.s.today
			? "tomorrow"
			: c.say.dayAround(addDays(weekEnd, 1), c.s.today);
	const atWeekEnd = weekEnd === c.s.today ? "today" : `on ${dayName(weekEnd)}`;
	const moveCtx = moveContext(c, m);
	// the cover the Month view gives each overrun under the same move context: its donor and how much
	const plan = coverOf(c, m, moveCtx);
	for (const env of FLEXIBLE) {
		const e = envs.find((x) => x.envelope === env);
		if (!e || e.planCents <= 0) continue;
		// over its plan with three days or more after today (the envelope's own alert)
		if (e.progress > 1 && daysLeft > 3) {
			// the same donor and amount as the Month view's cover (coverPlan, moveDonor): one the move rule
			// allows this month, never more than it has free once its other covers are counted, so two C1
			// moves from one donor never add up to more than it holds
			const cover = plan.rows.get(env);
			const from = cover?.by ?? null;
			const over = from
				? Math.min(
						round10(e.spentCents - e.planCents, c.scale),
						cover?.cents ?? 0,
					)
				: round10(e.spentCents - e.planCents, c.scale);
			const fromLabel = from ? ENVELOPE_BY_ID[from].label : null;
			const actions: NudgeAction[] = from
				? [
						{
							label: `Move ${c.say.exactMoney(over)} from ${fromLabel}`,
							mutation: {
								type: "move_budget",
								from,
								to: env,
								amountCents: over,
							},
						},
					]
				: [];
			actions.push({ label: "Its transactions", href: envelopeHref(env, m) });
			// one line (the title already says how much over): the habit until payday, then the move to
			// decide when a donor may give, else why the overrun waits (the short month said in four words)
			const habit = (until: string) =>
				env === "going_out"
					? `No delivery until ${until}`
					: env === "groceries"
						? `One planned grocery run until ${until}`
						: `Park non urgent purchases until ${until}`;
			const reason = fromLabel ? "" : noDonorReason(c.say, env, moveCtx, plan);
			const tip = fromLabel
				? // the pause on eating out lasts until the move is decided; without one it lasts until payday
					`${habit(env === "going_out" ? nextWeek : c.monthTurn)}, and decide ${atWeekEnd} whether to move ${c.say.exactMoney(over)} from ${fromLabel}.`
				: `${habit(c.monthTurn)} (${daysLeft} day${daysLeft > 1 ? "s" : ""}): ${/^while the month is short/.test(reason) ? "the month is short" : reason}.`;
			out.push(
				n(
					"C1",
					`C1:${env}:${m.key}`,
					"alert",
					// one writing per fact: the current overrun in whole units, as on Month and in the sheets
					`${e.label}: ${c.say.whole(e.spentCents - e.planCents)} over`,
					tip,
					actions,
				),
			);
			continue;
		}
		const frac = ratio(elapsed, daysTotal);
		if (
			e.pace > 1 &&
			e.pace <= 1.3 &&
			frac >= 0.3 &&
			frac <= 0.7 &&
			e.progress <= 1
		) {
			const tip =
				env === "groceries"
					? "One planned shop this week rather than day to day trips."
					: env === "going_out"
						? "Pick the one outing that matters most this week."
						: `Keep the next purchase for after ${c.monthTurn}.`;
			out.push(
				n(
					"C2",
					`C2:${env}:${m.key}`,
					"watch",
					`${e.label} slightly fast`,
					`${e.label} at ${c.say.pct(e.progress)} of plan on day ${elapsed} of ${daysTotal}. At this pace: ${c.say.money(e.projectedCents)} for ${c.say.money(e.planCents)}. ${tip}`,
					[{ label: "Its transactions", href: envelopeHref(env, m) }],
				),
			);
		}
	}
	for (const env of PROVISIONS) {
		const e = envs.find((x) => x.envelope === env);
		if (!e || e.spentCents <= 0 || e.spentCents > e.availableCents) continue;
		const big = c.ledger
			.month(m)
			.entries.filter(
				(x) => x.envelope === env && x.tx && x.spend >= 3_000 * c.scale,
			)
			.sort((a, b) => b.spend - a.spend)[0];
		if (!big?.tx) continue;
		out.push(
			n(
				"C3",
				`C3:${env}:${m.key}`,
				"good",
				`Paid by the ${e.label} fund`,
				`${big.tx.merchant} (${c.say.money(big.spend)}) paid by the ${e.label} fund, ${c.say.money(e.availableCents - e.spentCents)} left. That is exactly what it is for.`,
				[{ label: "Its transactions", href: envelopeHref(env, m) }],
				true,
				[big.tx.merchant],
			),
		);
	}
	const other = envs.find((x) => x.envelope === "other");
	const t = c.ledger.month(m);
	if (other && ratio(other.spentCents, t.spend) > 0.1 && other.spentCents > 0) {
		const count = t.entries.filter(
			(x) => x.envelope === "other" && x.spend > 0,
		).length;
		out.push(
			n(
				"C4",
				`C4:${m.key}`,
				"watch",
				`${count} to sort`,
				`${count} transaction${count > 1 ? "s" : ""} without a category (${c.say.money(other.spentCents)}). 30 seconds to sort them before ${dayName(weekEnd)}?`,
				[{ label: "Sort them", href: "/transactions?review=1" }],
			),
		);
	}
	const cash = t.entries
		.filter(
			(x) =>
				x.envelope === "cash" &&
				x.tx &&
				x.spend > 0 &&
				!x.tx.note &&
				x.day >= addDays(c.s.today, -7),
		)
		.sort((a, b) => b.day.localeCompare(a.day));
	const latest = cash[0]?.tx;
	if (latest) {
		const sum = cash.reduce((s, x) => s + x.spend, 0);
		const what =
			cash.length > 1
				? `${cash.length} cash withdrawals (${c.say.money(sum)}) this week`
				: `Cash withdrawal of ${c.say.money(sum)}`;
		out.push(
			n(
				"C5",
				`C5:${latest.id}`,
				"watch",
				"Cash without a note",
				`${what}. Note what it was for in one word today, or this money drops off the radar.`,
				[{ label: "Add a note", href: `/transactions?tx=${latest.id}` }],
			),
		);
	}
	return out;
}
