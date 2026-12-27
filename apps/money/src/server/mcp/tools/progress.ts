// get_trends, get_goals, get_recurring, get_zakat: the "move forward" tools.

import { z } from "zod";

import type { HistoryPoint, Snapshot, ZakatView } from "#/finance/contract";
import { engine } from "#/finance/engine";
// the engine's own M11 rule (close.ts), on the engine context of this snapshot
import { lifestyleCreep as engineCreep } from "#/finance/engine/close";
import { ctxOf } from "#/finance/engine/context";

import { data, defineTool, fail, READ } from "../define";
import {
	accountNames,
	BANK_TEXT_NOTE,
	bankText,
	engineText,
	type Kit,
	ratio,
} from "./present";

// ---- trends ----

const avg = (xs: number[]) =>
	xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;

/** Months that count in an average: with income and no label ("No salary", "One-off month"). */
const counted = (points: HistoryPoint[]) =>
	points.filter((p) => !p.label && p.incomeCents > 0);

/** Savings rate over several months, weighted by income: Σ(income − spent) / Σ income, labelled
 * months left out (a month with no salary would drag a plain average of rates far below zero). */
export function averageSavingsRate(points: HistoryPoint[]): number | null {
	const ms = counted(points);
	const income = ms.reduce((a, p) => a + p.incomeCents, 0);
	if (income <= 0) return null;
	return ms.reduce((a, p) => a + p.incomeCents - p.spentCents, 0) / income;
}

/** M11, the engine's own rule (flexible spending of the last 3 months with pay against their plan,
 * alert only when the savings rate is also under plan), plus how much of a pay rise went into
 * spending, from the same live history. Estimates. */
export function lifestyleCreep(
	{ units }: Pick<Kit, "units">,
	snap: Snapshot,
	points: HistoryPoint[],
) {
	const creep = engineCreep(ctxOf(snap));
	const ms = counted(points);
	const last3 = ms.slice(-3);
	const prev3 = ms.slice(-6, -3);
	let absorption: number | null = null;
	if (last3.length === 3 && prev3.length === 3) {
		const base = avg(prev3.map((m) => m.incomeCents));
		const dIncome = avg(last3.map((m) => m.incomeCents)) - base;
		const dSpent =
			avg(last3.map((m) => m.spentCents)) - avg(prev3.map((m) => m.spentCents));
		if (base > 0 && dIncome > base * 0.05) absorption = dSpent / dIncome;
	}
	if (!creep && absorption === null) return null;
	return {
		flexible_spent_avg: creep ? units(creep.averageCents) : null,
		flexible_plan_avg: creep ? units(creep.referenceCents) : null,
		drift_vs_plan: creep ? ratio(creep.drift) : null,
		pay_rise_absorbed: ratio(absorption),
		status: creep?.status ?? "neutral",
	};
}

export function trendsSummary(
	k: Kit,
	points: HistoryPoint[],
	creep: ReturnType<typeof lifestyleCreep>,
): string {
	const { money, pct, monthText, monthsText } = k;
	if (!points.length)
		return "No closed month yet: trends start after the first full budget month.";
	const parts: string[] = [];
	const rate = averageSavingsRate(points);
	const ms = counted(points);
	if (rate !== null && ms.length) {
		const best = ms.reduce((a, b) => (b.savingsRate > a.savingsRate ? b : a));
		const left = points.length - ms.length;
		parts.push(
			`Over the last ${points.length} month${points.length === 1 ? "" : "s"}: savings rate ${pct(rate)} of income${left ? ` (${left} month${left === 1 ? "" : "s"} without salary or one-off left out)` : ""}, best ${monthText(best.month)} at ${pct(best.savingsRate)}.`,
		);
	}
	const last = points[points.length - 1];
	parts.push(
		last.plannedNetWorthCents == null
			? `Net worth ${money(last.netWorthCents)} in ${monthText(last.month)}.`
			: `Net worth ${money(last.netWorthCents)} in ${monthText(last.month)}, against ${money(last.plannedNetWorthCents)} planned (${last.netWorthCents >= last.plannedNetWorthCents ? `${money(last.netWorthCents - last.plannedNetWorthCents)} ahead` : `${money(last.plannedNetWorthCents - last.netWorthCents)} behind`}; read at the month's end with the exceptional income paid with its closing pay).`,
	);
	parts.push(
		`The emergency fund covers ${monthsText(last.emergencyMonths)} of essentials.`,
	);
	if (creep?.drift_vs_plan != null)
		parts.push(
			`Flexible spending is ${pct(creep.drift_vs_plan, true)} against plan over the last 3 months with pay (estimate).`,
		);
	return parts.join(" ");
}

export const getTrends = (k: Kit) => {
	const { units, svc, shown } = k;
	return defineTool({
		name: "get_trends",
		title: "Trends",
		description: `Month by month history (up to 12 months), recomputed from the current data: income, spending, money set aside, ${shown.loan ? "loan repayments, " : ""}savings rate, net worth against the planned trajectory, emergency fund months, each month's verdict; the average savings rate weighted by income (months without salary left out); spending per envelope month by month; lifestyle creep (flexible spending against plan, share of a pay rise absorbed by spending); and the last monthly review (verdict, win, lesson, suggested decision, the 'worth it?' questions with hours of work, one line that sums the month up for a journal). Use for 'where does my money go since my raise', 'has my lifestyle grown', 'am I on my trajectory', 'do the monthly review'.`,
		inputSchema: {
			months: z
				.number()
				.int()
				.min(1)
				.max(12)
				.optional()
				.describe("how many recent months, default 12"),
		},
		annotations: READ,
		run: async (args) => {
			const [review, snap] = await Promise.all([svc.review(), svc.snapshot()]);
			const n = args.months ?? 12;
			// one live source for every figure: the engine on today's data, never the closes stored at the
			// time (a recategorised line or a fixed plan would otherwise disagree between two tables)
			const all = engine.history(snap, 12);
			const points = all.slice(-n);
			const byEnvelope: Record<
				string,
				{ month: string; plan: number | null; spent: number | null }[]
			> = {};
			for (const p of points)
				for (const e of engine.closeMonth(snap, p.month).envelopes) {
					const series = byEnvelope[e.envelope] ?? [];
					series.push({
						month: p.month,
						plan: units(e.planCents),
						spent: units(e.spentCents),
					});
					byEnvelope[e.envelope] = series;
				}
			const creep = lifestyleCreep(k, snap, all);
			const summary =
				snap.provider === "none"
					? `There is no history without a bank: months are compared on its lines. ${review.verdict.sentence}`
					: trendsSummary(k, points, creep);
			return data(summary, {
				note: BANK_TEXT_NOTE,
				net_worth_reading: `net_worth: on the budget month's last day (before payday), plus exceptional income paid with its closing pay (paid leave), the salary of that payday left out; planned_net_worth: the plan's trajectory on the same basis (from its starting point, each month adds the savings ${shown.loan ? "and loan targets" : "target"} of its plan version and its exceptional expected one-offs), so following the plan reads on plan`,
				months: points.map((p) => ({
					month: p.month,
					income: units(p.incomeCents),
					spent: units(p.spentCents),
					set_aside: units(p.savedCents),
					...(shown.loan ? { loan_repaid: units(p.debtRepaidCents) } : {}),
					savings_rate: ratio(p.savingsRate),
					net_worth: units(p.netWorthCents),
					planned_net_worth: units(p.plannedNetWorthCents),
					emergency_months: ratio(p.emergencyMonths, 1),
					verdict: p.verdict,
					...(p.label ? { label: p.label } : {}),
				})),
				average_savings_rate: ratio(averageSavingsRate(points)),
				good_months: review.successCount,
				last_review: {
					month: review.month,
					verdict: review.verdict.status,
					sentence: review.verdict.sentence,
					win: review.win,
					// may quote a merchant name: then inside bank_text
					lesson: review.lesson
						? engineText(review.lesson, review.lessonUntrusted, 300)
						: null,
					suggested_decision: review.suggestedDecision,
					// the plan change behind it, ready for update_plan (null: advice only)
					suggested_change: review.suggestedChange
						? {
								from_month: review.suggestedChange.fromMonth,
								envelope: review.suggestedChange.envelope,
								amount: units(review.suggestedChange.amountCents),
								donor: review.suggestedChange.donor,
								donor_amount: units(review.suggestedChange.donorAmountCents),
							}
						: null,
					worth_it_questions: review.questions.map((q) => ({
						envelope: q.envelope,
						label: q.label,
						plan: units(q.planCents),
						spent: units(q.spentCents),
						hours_of_work: ratio(q.hours, 1),
						their_answer: q.answer,
					})),
					to_confirm: review.toConfirm.length,
					progress_line: review.progressLine,
				},
				spending_by_envelope: byEnvelope,
				lifestyle_creep: creep,
			});
		},
	});
};

// ---- goals ----

export const getGoals = (k: Kit) => {
	const {
		units,
		money,
		pct,
		dayText,
		monthText,
		payoffText,
		svc,
		shown,
		currency,
	} = k;
	return defineTool({
		name: "get_goals",
		title: "Goals",
		description: `Their goals in priority order (emergency fund, safety fund, planned purchases, provisions, projects): target, amount reached, share, the monthly amount needed with needed_text saying what it means (for emergency goals it is on top of the plan's own transfers, so never compare it to actual_per_month or call it a shortfall of the pace; quote needed_text), the actual pace of the last 3 months, projected date, status${shown.loan ? `; and the loan (${shown.loan}): repaid, left, the plan, months left at the current pace, projected payoff month, every payment` : ""}. Use for 'where am I on my emergency fund', ${shown.loan ? "'when is the loan paid off', " : ""}'when can I afford the big trip at this pace'.`,
		inputSchema: {},
		annotations: READ,
		run: async () => {
			const [g, accounts] = await Promise.all([svc.goals(), svc.accounts()]);
			const names = accountNames(accounts);
			const pocketBalance = (id: string | null) =>
				accounts.find((a) => a.id === id && a.currency === currency)
					?.balanceCents ?? null;
			const active = g.goals
				.filter((s) => s.active && !s.goal.archived && s.goal.kind !== "debt")
				.sort((a, b) => a.goal.priority - b.goal.priority);
			const parts: string[] = [];
			for (const s of active.slice(0, 3))
				parts.push(
					`${s.goal.name}: ${s.savedUnknown ? `a target of ${money(s.goal.targetCents)}, what is saved already is not known here` : `${money(s.currentCents)} of ${money(s.goal.targetCents)} (${pct(s.progress)})`}${s.projectedDay ? (s.projectedBasis === "plan" ? `, reached in ${monthText(s.projectedDay.slice(0, 7))} on the plan` : `, around ${monthText(s.projectedDay.slice(0, 7))} at this pace (estimate)`) : ""}${s.goal.targetDay ? ` for a target of ${dayText(s.goal.targetDay)}` : ""}${s.neededText && s.neededPerMonthCents ? `; needs ${s.neededText}` : ""}.`,
				);
			const d = g.debt;
			if (d)
				parts.push(
					d.leftCents <= 0
						? `Loan (${shown.loan}): fully repaid.`
						: `Loan (${shown.loan}): ${money(d.leftCents)} left of ${money(d.initialCents)}${payoffText(d)}.`,
				);
			const later = g.goals.filter((s) => !s.active && !s.goal.archived).length;
			if (later)
				parts.push(`${later} goal${later === 1 ? "" : "s"} not started yet.`);
			return data(parts.join(" "), {
				goals: g.goals
					.filter((s) => !s.goal.archived)
					.sort((a, b) => a.goal.priority - b.goal.priority)
					.map((s) => ({
						id: s.goal.id,
						name: s.goal.name,
						kind: s.goal.kind,
						priority: s.goal.priority,
						active: s.active,
						...(s.goal.activeFrom ? { starts: s.goal.activeFrom } : {}),
						target: units(s.goal.targetCents),
						target_date: s.goal.targetDay,
						reached: s.savedUnknown ? null : units(s.currentCents),
						share: s.savedUnknown ? null : ratio(s.progress),
						needed_per_month: units(s.neededPerMonthCents),
						// what needed_per_month means: for emergency goals, on top of the plan's own transfers
						needed_text: s.neededText,
						actual_per_month: units(s.actualPerMonthCents),
						projected_date: s.projectedDay,
						projected_basis: s.projectedBasis ?? null,
						status: s.status,
						pocket: s.goal.accountId
							? (names.get(s.goal.accountId) ?? "a pocket")
							: null,
						...(pocketBalance(s.goal.accountId) !== null
							? { pocket_balance: units(pocketBalance(s.goal.accountId) ?? 0) }
							: {}),
						...(s.goal.note ? { note: s.goal.note } : {}),
						...(s.milestones
							? {
									milestones: s.milestones.map((m) => ({
										label: m.label,
										amount: units(m.cents),
										reached: m.reached,
									})),
								}
							: {}),
					})),
				...(d
					? {
							loan: {
								name: d.name,
								owed_at_start: units(d.initialCents),
								repaid: units(d.repaidCents),
								left: units(d.leftCents),
								share_repaid: ratio(d.progress),
								left_per_plan_today: units(d.plannedLeftCents),
								// the engine's count is to the plan's end when the date comes from the plan: never called a pace
								months_left_at_pace:
									d.payoffBasis === "pace"
										? ratio(d.monthsLeftAtPace, 1)
										: null,
								months_left_on_plan:
									d.payoffBasis === "plan"
										? ratio(d.monthsLeftAtPace, 1)
										: null,
								projected_payoff_month: d.projectedPayoffMonth,
								// "plan": the plan's end (before it starts, or on or ahead of it); "pace": the last 3 months
								payoff_basis: d.payoffBasis ?? null,
								status: d.status,
								payments: d.payments.map((p) => ({
									date: p.day,
									amount: units(p.amountCents),
									source: p.source,
								})),
							},
						}
					: {}),
			});
		},
	});
};

// ---- recurring ----

export const getRecurring = (k: Kit) => {
	const { units, money, svc } = k;
	return defineTool({
		name: "get_recurring",
		title: "Subscriptions and recurring charges",
		description:
			"Subscriptions and recurring charges detected from the bank: amount, cadence, yearly cost, last and next date, price rises, new ones, stopped ones and the charge that replaced a stopped one. Use for 'what are my subscriptions', 'what is this 12.99 every month', 'what costs me the most per year'.",
		inputSchema: {},
		annotations: READ,
		run: async () => {
			const items = await svc.recurring();
			const active = items.filter((r) => !r.stopped);
			const yearly = active.reduce((a, r) => a + r.annualCents, 0);
			const rises = active.filter(
				(r) => r.priceChange && r.priceChange.toCents > r.priceChange.fromCents,
			);
			const fresh = active.filter((r) => r.isNew);
			const stopped = items.filter((r) => r.stopped && !r.replacedBy);
			const replaced = items.filter((r) => r.stopped && r.replacedBy);
			const parts = [
				active.length
					? `${active.length} active recurring charge${active.length === 1 ? "" : "s"}: ${money(yearly)} a year, about ${money(Math.round(yearly / 12))} a month.`
					: "No recurring charge detected yet.",
			];
			if (rises.length)
				parts.push(
					`${rises.length} price rise${rises.length === 1 ? "" : "s"}.`,
				);
			if (fresh.length)
				parts.push(`${fresh.length} new one${fresh.length === 1 ? "" : "s"}.`);
			if (stopped.length)
				parts.push(`${stopped.length} stopped (missed two cycles).`);
			if (replaced.length)
				parts.push(
					`${replaced.length} replaced by another charge in the same envelope (nothing back in the plan).`,
				);
			return data(parts.join(" "), {
				note: BANK_TEXT_NOTE,
				yearly_total: units(yearly),
				items: [...items]
					.sort((a, b) => b.annualCents - a.annualCents)
					.map((r) => ({
						envelope: r.envelope,
						amount: units(r.amountCents),
						cadence: r.cadence,
						per_year: units(r.annualCents),
						last_date: r.lastDay,
						next_date: r.stopped ? null : r.nextDay,
						...(r.priceChange
							? {
									price_change: {
										from: units(r.priceChange.fromCents),
										to: units(r.priceChange.toCents),
									},
								}
							: {}),
						...(r.isNew ? { new: true } : {}),
						...(r.stopped ? { stopped: true } : {}),
						// a stopped charge another one replaced: nothing came back in the plan
						...(r.replacedBy ? { replaced: true } : {}),
						bank_text: bankText({
							merchant: r.merchant,
							replaced_by: r.replacedBy ?? null,
						}),
					})),
			});
		},
	});
};

// ---- zakat ----

export function zakatSummary(k: Kit, z: ZakatView): string {
	const { money, dayText, shown } = k;
	// "above it since" is a fact only on the strict reading (a dip restarts the hawl); on the start and end
	// reading the wealth may have dipped below in between, so the start is said as that reading's
	const since = (day: string) =>
		z.continuityUsed === "strict"
			? `, above it since ${dayText(day)}`
			: `, hawl counted from ${dayText(day)} on the start-and-end reading (${z.continuityChosen ? "their choice" : "continuity not chosen"}: a dip in between does not restart it)`;
	const reading = (r: ZakatView["readings"][number]) => {
		const basis = r.basis === "gold" ? "gold" : "silver";
		if (!r.aboveNisab)
			return `${basis} nisab (${money(r.nisabCents)}): zakatable wealth ${money(r.zakatableCents)} is below it, nothing due.`;
		return `${basis} nisab (${money(r.nisabCents)}): zakatable wealth ${money(r.zakatableCents)}${r.hawlStart ? since(r.hawlStart) : ""}${r.dueDay ? `, due ${dayText(r.dueDay)}` : ""}, about ${money(r.estimatedDueCents)} (estimate).`;
	};
	const parts = [
		z.decided
			? `Zakat, with their settings: ${z.readings.map(reading).join(" ")}`
			: `Zakat settings are not decided yet, so both readings: ${z.readings.map(reading).join(" ")} They choose with their religious reference.`,
	];
	// the debt choice is undecided too: the reading with the loan deducted, so the text is whole
	if (shown.loan && z.withDebtsDeducted?.length)
		parts.push(
			`With the loan (${shown.loan}) deducted: ${z.withDebtsDeducted.map(reading).join(" ")}`,
		);
	parts.push(`Metal prices as of ${dayText(z.pricesAsOf)}.`);
	return parts.join(" ");
}

export const getZakat = (k: Kit) => {
	const { units, svc } = k;
	return defineTool({
		name: "get_zakat",
		title: "Zakat",
		description:
			"Zakat estimate: zakatable wealth, nisab in gold and silver at the stored metal prices, start of the hawl, due date, estimated amount (2.5%). While they have not set their choices (nisab basis, hawl continuity, deducting what they owe) both readings come back side by side: never pick one for them. Use for 'how much zakat do I owe, and when'.",
		inputSchema: {},
		annotations: READ,
		run: async () => {
			const [g, settings] = await Promise.all([svc.goals(), svc.settings()]);
			const z = g.zakat;
			if (!z)
				return fail("Zakat is not followed: it is turned on in Settings.");
			const s = settings.zakat;
			// without a bank there is no wealth to read: the engine says it
			return data(z.readings.length ? zakatSummary(k, z) : z.message, {
				decided: z.decided,
				their_choices: {
					nisab: s.nisab ?? "not decided",
					hawl_continuity: s.continuity ?? "not decided",
					deduct_debts: s.deductDebts ?? "not decided",
					paid_this_hawl: s.paidThisHawl,
				},
				prices: {
					gold_per_gram: s.goldPerGram,
					silver_per_gram: s.silverPerGram,
					as_of: z.pricesAsOf,
				},
				deducted_debt: units(z.deductedDebtCents),
				readings: z.readings.map((r) => ({
					basis: r.basis,
					nisab: units(r.nisabCents),
					zakatable_wealth: units(r.zakatableCents),
					above_nisab: r.aboveNisab,
					hawl_start: r.hawlStart,
					due_date: r.dueDay,
					estimated_due: units(r.estimatedDueCents),
				})),
				readings_with_debt_deducted: z.withDebtsDeducted?.map((r) => ({
					basis: r.basis,
					nisab: units(r.nisabCents),
					zakatable_wealth: units(r.zakatableCents),
					above_nisab: r.aboveNisab,
					hawl_start: r.hawlStart,
					due_date: r.dueDay,
					estimated_due: units(r.estimatedDueCents),
				})),
				status: z.status,
				message: z.message,
			});
		},
	});
};
