// get_overview and can_i_afford: the two "decide now" tools.

import { addDays } from "@lifewright/app/dates";
import { z } from "zod";

import {
	ENVELOPES,
	type EnvelopeId,
	type MoneySource,
	type TodayView,
} from "#/finance/contract";

import { data, defineTool, READ } from "../define";
import {
	agoText,
	type Kit,
	BANK_TEXT_NOTE,
	envelopeLabel,
	listText,
	presentNudge,
	ratio,
} from "./present";

export const ENVELOPE_IDS = ENVELOPES.map((e) => e.id) as [
	EnvelopeId,
	...EnvelopeId[],
];
export const DAY = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, "a date as YYYY-MM-DD")
	.refine(
		(s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)),
		"not a real date",
	);
const DEMO_LINE =
	"These are demo figures, invented, not their real money: say so if you quote them.";
const WRITTEN_LINE =
	"No bank is connected: this counts only what they told and wrote here. Say so when you give a figure.";

/** What the figures rest on, when it is not their bank: said by every tool that gives one (toolsWith). */
export const sourceLine = (source: MoneySource): string | null =>
	source === "demo" ? DEMO_LINE : source === "written" ? WRITTEN_LINE : null;

export function overviewSummary(k: Kit, v: TodayView): string {
	const { money, onDay } = k;
	const s = v.safeToSpend;
	const parts: string[] = [];
	if (v.needsBalance)
		return `What is on their account is not known here yet, so nothing says what is left to spend, and no other figure stands for it. Ask what is on the account they pay from right now${v.balance?.payDay ? `, and if the pay of ${onDay(v.balance.payDay).replace(/^on /, "")} is in it already` : ""}, then say_balance.${v.told.planned ? "" : v.told.irregular ? " Then what they live on in an ordinary month, home included: update_plan with living_a_month makes the plan." : " Then what they earn and what their home costs: update_plan with expected_net_pay and the housing envelope makes the rest of the plan."}`;
	if (s.daysAway)
		parts.push(
			`Nobody wrote anything for ${s.daysAway} days: this is an estimate, less their usual spending of these days. Ask what is on the account now, then say_balance.`,
		);
	else if (s.estimate)
		parts.push(
			"This is an estimate: charges they told had to leave the account and are written nowhere, so they are taken off. Their balance (say_balance) settles it.",
		);
	if (v.balance?.payInDoubt)
		parts.push(
			"Nobody said if the pay of these days was in the balance they told: it is taken as in it, the lower figure. Ask them, then say_balance with pay_in_it.",
		);
	const until =
		v.pay.opensMonth || v.pay.toPay
			? `payday ${onDay(v.nextPayday)}`
			: v.pay.about
				? `about ${onDay(v.pay.about).replace(/^on /, "")}`
				: `the month ends ${onDay(addDays(v.nextPayday, -1))}`;
	const there = v.balance?.thereCents ?? 0;
	if (s.periodCents < 0)
		parts.push(
			there < 0
				? `The account is ${money(-there)} below zero: ${money(-s.periodCents)} short before ${until}, unless something comes in.`
				: `Safe to spend is negative: ${money(-s.periodCents)} short before ${until}, unless something moves.`,
		);
	else
		parts.push(
			`Safe to spend: ${money(s.perDayCents)} a day until ${until} (${v.daysLeft} day${v.daysLeft === 1 ? "" : "s"}, ${money(s.periodCents)} in all, ${money(s.weekCents)} this week, which ends ${onDay(s.weekEnd)}).`,
		);
	if (v.lastsUntil !== undefined && there >= 0)
		parts.push(
			`No pay is expected: what is there lasts ${v.lastsUntil ? `until about ${onDay(v.lastsUntil).replace(/^on /, "")}` : "more than five years"} at this plan, with nothing more coming in (estimate).`,
		);
	else if (v.lastsUntil !== undefined) parts.push("No pay is expected.");
	else if (!v.pay.opensMonth)
		parts.push(
			v.pay.next
				? `Next pay: ${onDay(v.pay.next)}.`
				: "The next pay day is not known: never state one.",
		);
	if (s.chargesGuessed)
		parts.push(
			`What must still leave the account comes from what they told and wrote: ${v.balance?.toLeaveFrom ?? ""} A day of it is not known. If they know better, say_balance with home_day or still_to_leave.`,
		);
	if (s.periodCents >= 0) {
		if (s.overPlanCents > 0)
			parts.push(
				`The month is ${money(s.overPlanCents)} over its plan all the same: what is left is money beyond the plan. Say both.`,
			);
		else if (s.status === "good" && s.paceCents > 0)
			parts.push(`On pace (plan: ${money(s.paceCents)} a day).`);
		else if (s.status === "watch" || s.status === "alert")
			parts.push(`Below the planned pace of ${money(s.paceCents)} a day.`);
	}
	if (v.stars.length)
		parts.push(`${v.stars.map((m) => `${m.label}: ${m.display}`).join("; ")}.`);
	const alerts = v.nudges.filter((n) => !n.win).length;
	if (alerts)
		parts.push(`${alerts} point${alerts === 1 ? "" : "s"} to act on (nudges).`);
	if (v.upcoming.length) {
		const out = v.upcoming.reduce((a, u) => a + Math.max(0, u.amountCents), 0);
		parts.push(
			`Next 7 days: ${v.upcoming.length} charge${v.upcoming.length === 1 ? "" : "s"}, ${money(out)}.`,
		);
	}
	if (v.freshness.stale)
		parts.push(
			`Bank data may be out of date (last sync ${agoText(v.freshness.lastSyncAt)}).`,
		);
	if (
		v.freshness.consent.status === "expiring" ||
		v.freshness.consent.status === "expired"
	)
		parts.push(
			`The bank link ${v.freshness.consent.status === "expired" ? "has expired" : "expires soon"}: renew it in Settings.`,
		);
	if (v.leftOut) parts.push(v.leftOut);
	return parts.join(" ");
}

export const getOverview = (k: Kit) => {
	const { units, presentUpcoming, presentKept, svc, shown } = k;
	return defineTool({
		name: "get_overview",
		title: "Today",
		description: `Today's picture of their money: safe to spend (per day until the next pay, or as far as the money has to last when no pay day is known, this week, the whole period, with the arithmetic), the three star metrics (savings rate, emergency fund months, ${shown.loan ? `what is left to repay on the loan (${shown.loan}) or ` : ""}net worth) with their status, up to three nudges (a fact, one move, a deadline), charges due in the next 7 days, data freshness, and what the figures rest on (their bank, only what they told and wrote, or the demo). Without a bank the figure starts from the balance they said and what was written since, and the stars are what was spent and what the plan sets aside, or until when the money lasts for who has no pay to come. Start here for almost any question, and for 'how much can I spend this weekend'.`,
		inputSchema: {},
		annotations: READ,
		run: async () => {
			const v = await svc.today();
			const s = v.safeToSpend;
			return data(overviewSummary(k, v), {
				note: BANK_TEXT_NOTE,
				is_demo: v.isDemo,
				figures_from: v.source,
				...(v.source === "written"
					? {
							written_this_month: v.written.count,
							last_written: v.written.lastDay,
							last_word: v.written.lastWord,
							needs_balance: v.needsBalance,
							estimate: s.estimate ?? false,
							days_without_a_word: s.daysAway ?? 0,
							...(v.lastsUntil !== undefined
								? { lasts_until: v.lastsUntil }
								: {}),
							...(v.balance && {
								on_the_account: v.needsBalance
									? null
									: units(v.balance.thereCents),
								still_to_leave: units(v.balance.toLeaveCents),
								still_to_leave_from: v.balance.toLeaveFrom,
								// they said less: say_balance with already_left takes one off
								...(v.balance.kept.length && {
									kept: presentKept(v.balance.kept),
								}),
								// a balance said today: is the pay of this day in it? null: nothing to ask
								ask_if_pay_in_it: v.balance.payDay,
							}),
						}
					: {}),
				month: v.month,
				month_start: v.monthStart,
				// a pay that does not come once a month has its own days, and none is made up
				...(v.pay.about || v.pay.toPay
					? { lasts_to: addDays(v.nextPayday, -1) }
					: { month_ends: addDays(v.nextPayday, -1) }),
				next_payday: v.pay.next,
				days_left: v.daysLeft,
				// the balance is not known: no figure, not even a 0
				safe_to_spend: v.needsBalance
					? null
					: {
							per_day: units(s.perDayCents),
							this_week: units(s.weekCents),
							this_week_ends: s.weekEnd,
							[v.pay.about || v.pay.toPay ? "in_all" : "until_month_ends"]:
								units(s.periodCents),
							planned_per_day: units(s.paceCents),
							month_over_plan: units(s.overPlanCents),
							status: s.status,
							how_it_is_computed: s.breakdown.map((b) => ({
								label: b.label,
								amount: units(b.amountCents),
							})),
						},
				stars: v.stars.map((m) => ({
					id: m.id,
					label: m.label,
					shown_as: m.display,
					...(m.valueCents !== undefined
						? { amount: units(m.valueCents) }
						: {}),
					...(m.value !== undefined ? { value: ratio(m.value) } : {}),
					status: m.status,
					detail: m.detail,
				})),
				nudges: v.nudges.map(presentNudge),
				next_7_days: v.upcoming.map(presentUpcoming),
				freshness: {
					last_sync: v.freshness.lastSyncAt,
					stale: v.freshness.stale,
					bank_link: v.freshness.consent.status,
					bank_link_valid_until: v.freshness.consent.validUntil,
				},
			});
		},
	});
};

const VERDICT: Record<string, string> = {
	yes: "Yes",
	yes_from_envelope: "Yes, from another envelope",
	wait: "Wait",
	choice: "Their choice: it is there, and then lasts less long",
	no: "No, not without touching the emergency fund",
};

export const canIAfford = (k: Kit) => {
	const { units, toCents, money, hoursText, dayText, monthText, AMOUNT, svc } =
		k;
	return defineTool({
		name: "can_i_afford",
		title: "Can I afford it?",
		description:
			"Weighs one purchase before they make it: verdict (yes, yes if taken from another envelope, wait until a date or for some months, their choice when no pay is to come and the money then lasts less long, or no without touching the emergency fund), the effect on safe to spend, on the envelope, on the emergency fund and goals, its cost in hours of work, reasons and alternatives. Use for 'can I buy X for N €', 'can I eat out tonight', 'can I afford a trip in April'. Amount in whole units of their currency (89.9).",
		inputSchema: {
			amount: AMOUNT,
			envelope: z
				.enum(ENVELOPE_IDS)
				.optional()
				.describe(
					"the envelope it would come from, if known (going_out for a restaurant, personal for clothes)",
				),
			date: DAY.optional().describe(
				"when they would pay, YYYY-MM-DD; default today",
			),
			goal_id: z
				.string()
				.max(100)
				.optional()
				.describe("a goal id from get_goals, when the purchase is that goal"),
		},
		annotations: READ,
		run: async (args) => {
			const a = await svc.canIAfford({
				amountCents: toCents(args.amount),
				envelope: args.envelope,
				day: args.date,
				goalId: args.goal_id,
			});
			const parts: string[] = [];
			const written = (await svc.snapshot()).provider === "none";
			// a purchase after this month: the summary does not open on what paying today would do; a date
			// before payday is still this month, short or not (the engine's forNow)
			const sts =
				a.forNow === false
					? undefined
					: a.effects.find((e) => e.kind === "safe_to_spend");
			// short this month and the purchase is for now: that comes first, whatever the verdict (the engine
			// sets `shortfall` only then)
			const short = a.shortfall ?? null;
			if (short) parts.push(short.lead);
			const takes = a.takes ?? [];
			// a yes by a later date: what it leans on (next month's other envelopes, a smaller savings transfer)
			const dated = a.verdict === "yes" && a.waitUntil !== null && args.date;
			const fromEnvelopes = takes.filter((x) => x.envelope !== "savings");
			const own =
				a.amountCents - fromEnvelopes.reduce((t, x) => t + x.amountCents, 0);
			const cut = takes.find((x) => x.envelope === "savings");
			// what a smaller savings transfer pushes back, said with it
			const delays = a.savingsCutDelays
				? `, which delays ${a.savingsCutDelays}`
				: "";
			const cutCents = a.savingsCutCents ?? 0;
			const leans = [
				...(fromEnvelopes.length
					? [
							`${money(fromEnvelopes.reduce((t, x) => t + x.amountCents, 0))} from the ${monthText(fromEnvelopes[0]?.month)} envelopes (${listText(fromEnvelopes.map((x) => `${envelopeLabel(x.envelope as EnvelopeId)} ${money(x.amountCents)}`))})`,
						]
					: []),
				...(cut
					? [
							`${money(cut.amountCents)} less to savings in ${monthText(cut.month)}${delays}`,
						]
					: []),
			];
			if (dated)
				parts.push(
					`Yes by ${dayText(args.date)}${leans.length ? `, with ${leans.join(" and ")}` : `: ${money(a.amountCents)} fits${a.envelope ? ` in ${envelopeLabel(a.envelope)}` : ""} by then`}.`,
				);
			else if (a.verdict === "yes" && a.envelope && a.overEnvelopeCents)
				parts.push(
					`Yes, safe to spend can pay ${money(a.amountCents)}, but not ${envelopeLabel(a.envelope)}: it would end ${money(a.overEnvelopeCents)} over its plan.`,
				);
			else if (a.verdict === "yes")
				// a yes from a pot can still cost the savings transfer: said in the same sentence
				parts.push(
					`Yes, ${money(a.amountCents)} fits${a.envelope ? ` in ${envelopeLabel(a.envelope)}` : ""}${cutCents > 0 ? `, and ${money(cutCents)} less to savings this month${delays}` : ""}.`,
				);
			else if (a.verdict === "yes_from_envelope")
				parts.push(
					fromEnvelopes.length
						? `Yes, if the ${money(a.amountCents)} comes out of ${listText(fromEnvelopes.map((x) => `${envelopeLabel(x.envelope as EnvelopeId)} ${money(x.amountCents)}`))}${own > 0 && a.envelope ? `, plus the ${money(own)} left in ${envelopeLabel(a.envelope)}` : ""}${cutCents > 0 ? `, and ${money(cutCents)} less to savings this month${delays}` : ""}.`
						: `Yes, if the ${money(a.amountCents)} comes out of ${envelopeLabel(a.fromEnvelope)}.`,
				);
			else if (a.verdict === "wait" && a.envelope === "groceries" && short)
				// food is not put off: the month is short, the basket shrinks to what the days need
				parts.push(
					`Buy only what the days until ${dayText(a.waitUntil)} need: the whole month is short, so ${money(a.amountCents)} of groceries is more than fits now.`,
				);
			else if (a.verdict === "choice")
				parts.push(
					`The money is there, but ${money(a.amountCents)} is over what the plan has for this month${a.lasts && a.lasts.before !== a.lasts.after ? `: it would last until ${dayText(a.lasts.after)} instead of ${a.lasts.before ? dayText(a.lasts.before) : "more than five years from now"} (estimate)` : ""}. They choose.`,
				);
			else if (a.verdict === "wait" && !a.waitUntil) {
				const w = a.waitMonths;
				parts.push(
					w && w.aMonthCents > 0
						? `Better to wait: about ${w.months === 1 ? "a month" : `${w.months} months`} of setting ${money(w.aMonthCents)} aside (estimate). No day can be promised: never state one.`
						: "Better to wait for next month: this one does not hold it. No day can be promised: never state one.",
				);
			} else if (a.verdict === "wait") {
				// what buying on that date costs: nothing delayed, or a smaller savings transfer this month
				const cut = a.savingsCutCents ?? a.waitSavingsCutCents ?? 0;
				parts.push(
					`Better to wait${a.waitUntil ? ` until ${a.waitIsEstimate ? "around " : ""}${dayText(a.waitUntil)}${a.waitIsEstimate ? " (estimate)" : ""}` : ""}: ${a.waitUntil ? "from then" : "later"} ${money(a.amountCents)} fits${cut > 0 ? `, with ${money(cut)} less to savings this month${delays}` : " with nothing delayed"}.`,
				);
			} else
				parts.push(
					written
						? `Not now: ${money(a.amountCents)} is more than what is left and what the plan sets aside can pay for.`
						: `Not now: ${money(a.amountCents)} would mean touching the emergency fund.`,
				);
			if (sts)
				parts.push(
					`${sts.label}: ${money(sts.beforeCents)} → ${money(sts.afterCents)}.`,
				);
			if (Number.isFinite(a.hoursOfLife) && a.hoursOfLife > 0)
				parts.push(
					`That is ${hoursText(a.hoursOfLife)} of work${a.hoursSupposed ? ", an estimate: 160 hours a month are supposed until they say their net hourly pay in Settings" : ""}.`,
				);
			if (a.verdict !== "yes" && a.alternatives.length)
				parts.push(
					`${a.alternatives.length} alternative${a.alternatives.length === 1 ? "" : "s"} below.`,
				);
			return data(parts.join(" "), {
				verdict: a.verdict,
				verdict_text:
					written && a.verdict === "no"
						? "No, not with what the plan leaves"
						: (VERDICT[a.verdict] ?? a.verdict),
				rests_on: a.basis ?? "their bank",
				amount: units(a.amountCents),
				envelope: a.envelope,
				take_from_envelope: a.fromEnvelope,
				takes: takes.map((x) => ({
					envelope: x.envelope,
					amount: units(x.amountCents),
					month: x.month,
				})),
				wait_until: a.waitUntil,
				wait_until_is_estimate: a.waitIsEstimate ?? false,
				wait_months: a.waitMonths?.months ?? null,
				set_aside_a_month: units(a.waitMonths?.aMonthCents || null),
				...(a.lasts
					? { lasts_until: { now: a.lasts.before, after: a.lasts.after } }
					: {}),
				hours_of_work: Math.round(a.hoursOfLife * 10) / 10,
				effects: a.effects.map((e) => ({
					label: e.label,
					...(e.kind ? { kind: e.kind } : {}),
					...(e.defaulted ? { defaulted: true } : {}),
					before: units(e.beforeCents),
					after: units(e.afterCents),
				})),
				envelope_over_plan: units(a.overEnvelopeCents ?? 0),
				short_this_month: units(a.shortfallCents ?? 0),
				less_to_savings_this_month: units(cutCents),
				less_to_savings_delays: a.savingsCutDelays ?? null,
				for_now: a.forNow ?? true,
				shortfall: a.shortfall
					? { lead: a.shortfall.lead, option: a.shortfall.option }
					: null,
				reasons: a.reasons,
				alternatives: a.alternatives,
			});
		},
	});
};
