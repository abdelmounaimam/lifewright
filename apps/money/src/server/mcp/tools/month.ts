// get_month and search_transactions: the "understand" tools.

import { addDays } from "@lifewright/app/dates";
import { z } from "zod";

import { CATEGORIES, type CategoryCode } from "#/bank/categorize";
import type { MonthView, Shown, TransactionQuery } from "#/finance/contract";
import { categoryIsTheirs } from "#/lib/categories";

import { data, defineTool, READ } from "../define";
import { DAY, ENVELOPE_IDS } from "./overview";
import {
	accountNames,
	BANK_TEXT_NOTE,
	bankText,
	clean,
	engineText,
	type Kit,
	listText,
	ratio,
} from "./present";

export const MONTH = z
	.string()
	.regex(/^\d{4}-(0[1-9]|1[0-2])$/, "a budget month as YYYY-MM");
/** The categories a line can have for this person, as the app's own picker lists them. */
export const categoriesFor = (shown: Shown) =>
	z.enum(
		CATEGORIES.map((c) => c.code).filter((c) => categoryIsTheirs(c, shown)) as [
			CategoryCode,
			...CategoryCode[],
		],
	);

/** One day count everywhere (days_left, Today, the nudges): the days until payday, or the end of a month that starts on the 1st,
 * today included. */
const daysLeftText = (m: MonthView) => {
	const n = Math.max(1, m.daysLeft ?? m.daysTotal - m.daysElapsed + 1);
	const end = m.byPay ? "payday" : "the month ends";
	return n === 1
		? `the last day before ${end}`
		: `${n} days left until ${end}, today included,`;
};

type Env = MonthView["envelopes"][number];
/** The plan as set, before this month's one-off moves (a provision's line can go below zero after one). */
const planOf = (e: Env) => e.planCents - (e.movedCents ?? 0);
/** Spent against what the envelope holds: a provision's pot, else its plan; null when there is none. */
const spentShare = (e: Env): number | null => {
	const base = e.kind === "provision" ? e.availableCents : e.planCents;
	return base > 0 ? ratio(e.spentCents / base) : null;
};

export function monthSummary(k: Kit, m: MonthView): string {
	const { money, pct, monthText, onDay } = k;
	const parts: string[] = [];
	// a later month has no money in nor spent yet: its plan, never a savings rate of 100 %
	if (!m.isCurrent && m.daysElapsed === 0) {
		const planned = m.envelopes.reduce(
			(t, e) => t + Math.max(0, e.planCents),
			0,
		);
		return `${monthText(m.month)} has not started yet: it starts ${onDay(m.start)}. Nothing in or spent so far; its envelopes plan ${money(planned)}.`;
	}
	const head = m.isCurrent
		? `${monthText(m.month)} so far (day ${m.daysElapsed} of ${m.daysTotal}, ${daysLeftText(m)} ${onDay(m.byPay ? addDays(m.end, 1) : m.end)})`
		: monthText(m.month);
	parts.push(
		`${head}: ${money(m.flow.inCents)} in, ${money(m.flow.outCents)} spent, ${money(m.flow.setAsideCents)} set aside.`,
	);
	const unsaid = m.notWrittenCents ?? 0;
	if (unsaid)
		parts.push(
			`${money(Math.abs(unsaid))} of the money ${unsaid > 0 ? "spent" : "in"} is in no line: the balance they said shows it, nobody wrote it down.`,
		);
	const r = m.savingsRate;
	// a rate on a month that is only partly written would say they save everything
	const written = m.source === "written";
	if (!written)
		parts.push(
			m.isCurrent
				? `Savings rate ${pct(r.actual)} so far, ${pct(r.projected)} projected, target ${pct(r.target)}.`
				: `Savings rate ${pct(r.actual)} against a target of ${pct(r.target)}.`,
		);
	const over = m.envelopes
		.filter((e) => e.status === "alert" || e.status === "watch")
		.sort((a, b) => b.spentCents - b.planCents - (a.spentCents - a.planCents))
		.slice(0, 3);
	if (over.length)
		parts.push(
			`To watch: ${listText(over.map((e) => `${e.label} (${money(e.spentCents)} of ${money(e.kind === "provision" ? e.availableCents : e.planCents)})`))}.`,
		);
	else if (m.envelopes.length)
		parts.push(
			written
				? "Nothing that was written goes over the plan."
				: "Every envelope is within plan.",
		);
	if (m.isCurrent && m.short)
		parts.push(
			`The month is short all the same: safe to spend is below zero, less money is there than the plan promises.`,
		);
	const exceptional = m.flow.exceptionalInCents + m.flow.exceptionalOutCents;
	if (exceptional)
		parts.push(
			`Exceptional items kept out of the rate: ${money(m.flow.exceptionalInCents)} in, ${money(m.flow.exceptionalOutCents)} out.`,
		);
	if (m.leftOut) parts.push(m.leftOut);
	if (m.toReview)
		parts.push(
			`${m.toReview} transaction${m.toReview === 1 ? "" : "s"} to review.`,
		);
	return parts.join(" ");
}

export const getMonth = (k: Kit) => {
	const { units, svc, shown } = k;
	return defineTool({
		name: "get_month",
		title: "Month",
		description:
			"One budget month (payday to the day before the next payday, or the 1st to the last day when the pay does not come once a month), plan against actual: money in, spent, set aside, savings rate (actual, projected, target), each envelope (plan, spent, pace, end-of-month projection, status), exceptional items, top expenses, and the envelopes and merchants explaining most of the gap to plan. Default: the current month. Use for 'why was this month bad', 'where am I on eating out', and the monthly review; follow with search_transactions to show the lines behind a gap.",
		inputSchema: {
			month: MONTH.optional().describe(
				"YYYY-MM, a budget month; default the current one",
			),
		},
		annotations: READ,
		run: async (args) => {
			const m = await svc.month(args.month);
			return data(monthSummary(k, m), {
				note: BANK_TEXT_NOTE,
				month: m.month,
				start: m.start,
				end: m.end,
				is_current: m.isCurrent,
				// the current month is short: no reserved pot pays for another envelope (cover_from follows it)
				...(m.isCurrent ? { short: m.short ?? false } : {}),
				days_elapsed: m.daysElapsed,
				days_total: m.daysTotal,
				days_left: m.daysLeft ?? null,
				flow: {
					money_in: units(m.flow.inCents),
					spent: units(m.flow.outCents),
					set_aside: units(m.flow.setAsideCents),
					...(m.notWrittenCents && {
						not_written_down: units(m.notWrittenCents),
					}),
					net: units(m.flow.netCents),
					exceptional_in: units(m.flow.exceptionalInCents),
					exceptional_out: units(m.flow.exceptionalOutCents),
				},
				savings_rate: {
					// not known on what was only partly written
					actual: m.source === "written" ? null : ratio(m.savingsRate.actual),
					projected:
						m.source === "written" ? null : ratio(m.savingsRate.projected),
					target: ratio(m.savingsRate.target),
					status: m.savingsRate.status,
				},
				fixed_share_of_income: ratio(m.fixedShare),
				envelopes: m.envelopes.map((e) => ({
					envelope: e.envelope,
					label: e.label,
					kind: e.kind,
					plan: units(planOf(e)),
					...(e.movedCents
						? {
								moved_this_month: units(e.movedCents),
								plan_after_moves: units(e.planCents),
							}
						: {}),
					spent: units(e.spentCents),
					available: units(e.availableCents),
					left: units(e.leftCents ?? e.availableCents - e.spentCents),
					spent_share: spentShare(e),
					pace: ratio(e.pace),
					projected: units(e.projectedCents),
					status: e.status,
					...(e.note ? { note: e.note } : {}),
					...(e.coverFrom ? { cover_from: e.coverFrom } : {}),
					// the meal vouchers are inside the groceries row: what get_plan_and_rules and update_plan call the
					// groceries line is the main account's part only
					...(e.mealVouchers
						? {
								meal_vouchers: {
									plan: units(e.mealVouchers.planCents),
									estimated_spent: units(e.mealVouchers.spentCents),
									line_on_main_account: units(
										planOf(e) - e.mealVouchers.planCents,
									),
									note: "included in plan and spent above (what was spent on the vouchers' card is estimated pro rata); the groceries line of the plan (get_plan_and_rules, update_plan) is line_on_main_account, without the vouchers",
								},
							}
						: {}),
				})),
				top_expenses: m.topExpenses.map((t) => ({
					id: t.txId,
					date: t.day,
					amount: units(t.amountCents),
					envelope: t.envelope,
					bank_text: bankText({ merchant: t.merchant }),
				})),
				// built by the engine from envelope and merchant names: lines quoting a merchant go in bank_text
				gap_explanation: m.explanation.map((l) =>
					engineText(l, m.explanationUntrusted),
				),
				to_review: m.toReview,
				plan: {
					effective_from: m.plan.effectiveMonth,
					savings_target: units(m.plan.savingsTargetCents),
					...(shown.loan ? { loan_target: units(m.plan.debtTargetCents) } : {}),
					...(!shown.noPay && {
						expected_net_pay: units(m.plan.expectedNetCents),
					}),
					reason: clean(m.plan.reason, 300),
					...(m.unallocatedCents !== undefined && !shown.noPay
						? { unallocated: units(m.unallocatedCents) }
						: {}),
				},
			});
		},
	});
};

export const searchTransactions = (k: Kit) => {
	const {
		units,
		toCents,
		money,
		dayText,
		moneyIn,
		unitsIn,
		presentTx,
		AMOUNT,
		svc,
		currency,
		shown,
	} = k;
	return defineTool({
		name: "search_transactions",
		title: "Search transactions",
		description:
			"Finds and totals transactions. Filters combine: text (matches merchant, description and counterparty: use it for a merchant name), envelope, category, date range, amount range (absolute value), to_review (uncategorised or unsure). Returns the total count, the signed sum of all matches (negative = money out), and up to `limit` lines, newest first, with a cursor for more. Use for 'how much on delivery since September', 'what is this 12.99 charge', and the lines behind a gap in get_month. The id of a line is what categorize takes.",
		inputSchema: {
			text: z
				.string()
				.max(100)
				.optional()
				.describe("words to find in the merchant, description or counterparty"),
			envelope: z
				.enum([...ENVELOPE_IDS, "none"])
				.optional()
				.describe("'none' for income, savings, debt and transfers"),
			category: categoriesFor(shown).optional(),
			from: DAY.optional().describe("first day, YYYY-MM-DD"),
			to: DAY.optional().describe("last day, YYYY-MM-DD"),
			min_amount: AMOUNT.optional().describe(
				`smallest absolute amount, in ${currency}`,
			),
			max_amount: AMOUNT.optional().describe(
				`largest absolute amount, in ${currency}`,
			),
			to_review: z
				.boolean()
				.optional()
				.describe("only lines waiting for a category"),
			limit: z
				.number()
				.int()
				.min(1)
				.max(100)
				.optional()
				.describe("lines to return, default 25, at most 100"),
			cursor: z
				.string()
				.max(500)
				.optional()
				.describe("next_cursor of the previous page"),
		},
		annotations: READ,
		run: async (args) => {
			const q: TransactionQuery = {
				q: args.text?.trim() || undefined,
				envelope: args.envelope,
				category: args.category,
				from: args.from,
				to: args.to,
				minCents:
					args.min_amount === undefined ? undefined : toCents(args.min_amount),
				maxCents:
					args.max_amount === undefined ? undefined : toCents(args.max_amount),
				toReview: args.to_review,
				limit: args.limit ?? 25,
				cursor: args.cursor,
			};
			const [page, accounts] = await Promise.all([
				svc.transactions(q),
				svc.accounts(),
			]);
			const names = accountNames(accounts);
			const items = page.items.slice(0, q.limit);
			const out = items
				.filter((t) => t.amountCents < 0 && t.currency === currency)
				.reduce((a, t) => a - t.amountCents, 0);
			const parts = [
				page.totalCount === 0
					? "No transaction matches."
					: `${page.totalCount} transaction${page.totalCount === 1 ? "" : "s"} match, net total ${money(page.sumCents, true)}${page.sumCents < 0 ? " (money out)" : ""}.`,
			];
			if (page.otherSums.length)
				parts.push(
					`In other currencies, not in that total: ${listText(page.otherSums.map((x) => moneyIn(x.cents, x.currency)))}.`,
				);
			if (page.totalCount > items.length)
				parts.push(
					`Showing the ${items.length} newest${page.nextCursor ? "; pass next_cursor for more" : ""}.`,
				);
			if (items.length && out && page.totalCount > items.length)
				parts.push(`Spent in the lines shown: ${money(out)}.`);
			if (args.from || args.to)
				parts.push(
					`Period: ${args.from ? dayText(args.from) : "the start"} to ${args.to ? dayText(args.to) : "today"}.`,
				);
			return data(parts.join(" "), {
				note: BANK_TEXT_NOTE,
				total_count: page.totalCount,
				net_total: units(page.sumCents),
				...(page.otherSums.length
					? {
							not_in_net_total: page.otherSums.map((x) => ({
								currency: x.currency,
								amount: unitsIn(x.cents, x.currency),
							})),
						}
					: {}),
				shown: items.length,
				next_cursor: page.nextCursor,
				transactions: items.map((t) => presentTx(t, names)),
			});
		},
	});
};
