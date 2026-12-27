// Four write tools: categorize, update_plan, record_manual, set_goal (import_lines and edit_line are in
// lines.ts). Each calls the same service
// method as the matching screen (parity.ts). None of them moves money: the bank access is read only.
// Descriptions ask the model to confirm first; clients also ask the person (WRITE annotation).

import { z } from "zod";

import type { CategoryCode } from "#/bank/categorize";
import { isDerivedPocket } from "#/bank/pockets";
import {
	type AccountRow,
	ENVELOPES,
	type EnvelopeId,
	type Goal,
	type GoalKind,
	type PlanLine,
	type PlanVersion,
	type TxRow,
} from "#/finance/contract";
import {
	donorLeft,
	oneOffMoves,
	plannedLines,
	mealVouchersOf,
} from "#/finance/engine";
import { ENVELOPE_BY_ID, envelopeOf } from "#/finance/envelopes";
import { unallocatedOf, withMonthMoves } from "#/server/finance/plans";
import { planAt } from "#/server/finance/rows";
import { addMonths } from "#/server/finance/util";

import { data, defineTool, fail, WRITE } from "../define";
import { categoriesFor, MONTH } from "./month";
import { DAY, ENVELOPE_IDS } from "./overview";
import { versionChanges } from "./plan";
import {
	BANK_TEXT_NOTE,
	bankText,
	categoryLabel,
	clean,
	envelopeLabel,
	type Kit,
	listText,
	without,
} from "./present";

export const CONFIRM =
	"Changes their data: first tell them exactly what will change and wait for their clear yes.";

/** A refusal the model can relay: the service's own message for a FinanceError (written for the
 * person), a generic one otherwise (no SQL or stack in a chat), and what was already saved. */
const failed = (
	what: string,
	err: unknown,
	done: string[] = [],
): ReturnType<typeof fail> => {
	const forPerson = err instanceof Error && err.name === "FinanceError";
	if (!forPerson) console.error(`[mcp] ${what}`, err);
	const why = forPerson
		? clean(err.message, 200).replace(/\.+$/, "")
		: "the server could not do it";
	return fail(
		`Could not ${what}: ${why}. ${done.length ? `Already done before the error: ${done.join("; ")}.` : "Nothing was changed."}`,
	);
};

// ---- categorize ----

export const categorize = (k: Kit) => {
	const { money, dayText, presentTx, svc, shown } = k;
	return defineTool({
		name: "categorize",
		title: "Fix a transaction",
		description: `Corrects one transaction (its id comes from search_transactions or get_month): its category or envelope, optionally as a rule for every future transaction from the same merchant (always), ${shown.repays ? `whether it repays the loan (${shown.repays}), ` : ""}whether it is exceptional (kept out of the running savings rate: paid leave, a bonus, a planned big purchase), their note, and which pocket a move came from when the bank line does not say (pocket: "not known" in search_transactions).${shown.repays ? " Category DEBT on money sent also counts it as a repayment of the loan." : ""} ${CONFIRM}`,
		inputSchema: without(
			{
				transaction_id: z.string().min(1).max(200),
				category: categoriesFor(shown)
					.optional()
					.describe(
						"bank category code, e.g. EATING_OUT, GROCERIES, INCOME, TRANSFER",
					),
				envelope: z
					.enum(ENVELOPE_IDS)
					.optional()
					.describe("or the envelope; its first category is used"),
				always: z
					.boolean()
					.optional()
					.describe(
						"also apply to every future transaction from this merchant; default false",
					),
				repays_loan: z.boolean().optional(),
				exceptional: z.boolean().optional(),
				is_pay: z
					.boolean()
					.optional()
					.describe(
						"money in, when get_overview asks if it is their pay: true, it is; false, it is something else and counts on top of the pay. Holds for this sender from now on",
					),
				note: z
					.string()
					.max(200)
					.nullable()
					.optional()
					.describe("their note; null clears it"),
				pocket: z
					.string()
					.min(1)
					.max(60)
					.nullable()
					.optional()
					.describe(
						"the pocket's name in get_plan_and_rules, for a move whose pocket the bank does not name: the pocket's balance then counts it. null: not known",
					),
			},
			{ repays_loan: !shown.repays },
		),
		annotations: WRITE,
		run: async (args) => {
			const txId = args.transaction_id;
			let code: CategoryCode | undefined = args.category;
			if (code && args.envelope && envelopeOf(code) !== args.envelope)
				return fail(
					`Category ${code} belongs to ${envelopeLabel(envelopeOf(code))}, not ${envelopeLabel(args.envelope)}: give one or the other.`,
				);
			if (!code && args.envelope)
				code = ENVELOPES.find((e) => e.id === args.envelope)?.categories[0];
			const repays = args.repays_loan;
			if (
				!code &&
				repays === undefined &&
				args.exceptional === undefined &&
				args.is_pay === undefined &&
				args.note === undefined &&
				args.pocket === undefined
			)
				return fail(
					`Nothing to change: give a category or envelope, ${shown.repays ? "repays_loan, " : ""}exceptional, is_pay, note or pocket.`,
				);
			let pocket: AccountRow | null = null;
			// the pocket's role decides the category: both at once would undo one another
			if (args.pocket !== undefined && code)
				return fail("Give a pocket or a category, not both: its role decides.");
			if (args.pocket) {
				const asked = args.pocket.trim().toLowerCase();
				const pockets = (await svc.accounts()).filter((a) =>
					isDerivedPocket(a),
				);
				const hits = pockets.filter(
					(a) => clean(a.name, 60).trim().toLowerCase() === asked,
				);
				if (hits.length !== 1)
					return fail(
						`${hits.length ? "Several pockets have" : "No pocket has"} that name. Pockets: ${listText(pockets.map((a) => clean(a.name, 60))) || "none yet"}.`,
					);
				pocket = hits[0] ?? null;
			}
			let tx: TxRow | undefined;
			const done: string[] = [];
			try {
				if (code) {
					tx = await svc.categorize({
						txId,
						category: code,
						always: args.always ?? false,
					});
					const where = tx.envelope
						? `now in ${envelopeLabel(tx.envelope)} (category ${code}, ${categoryLabel(code)})`
						: `now category ${code} (${categoryLabel(code)}), outside the envelopes`;
					done.push(
						`${where}${args.always ? ", and so will every future one from the same merchant" : ""}`,
					);
					// the service counts money sent under DEBT as a repayment of the loan
					if (
						shown.repays &&
						code === "DEBT" &&
						tx.isDebtRepayment &&
						repays === undefined
					)
						done.push("counted as a repayment of the loan");
				}
				if (repays !== undefined) {
					tx = await svc.markDebtRepayment({ txId, isDebtRepayment: repays });
					done.push(
						repays
							? "counted as a repayment of the loan"
							: "no longer counted as a repayment of the loan",
					);
				}
				if (args.exceptional !== undefined) {
					tx = await svc.setExceptional({
						txId,
						exceptional: args.exceptional,
					});
					done.push(
						args.exceptional
							? "marked exceptional (kept out of the running savings rate)"
							: "no longer exceptional",
					);
				}
				if (args.is_pay !== undefined) {
					tx = await svc.sayPay({ txId, isPay: args.is_pay });
					done.push(
						args.is_pay
							? "counted as their pay, like every next one from this sender"
							: "not their pay: it counts on top of it, like every next one from this sender",
					);
				}
				if (args.note !== undefined) {
					const note = args.note?.trim() || null;
					tx = await svc.setNote({ txId, note });
					done.push(note ? "note saved" : "note cleared");
				}
				if (args.pocket !== undefined) {
					tx = await svc.setPocket({ txId, pocketId: pocket?.id ?? null });
					done.push(
						pocket
							? `counted in the balance of the pocket ${clean(pocket.name, 60)}`
							: "its pocket is not known any more",
					);
				}
			} catch (err) {
				return failed(`update transaction ${clean(txId, 60)}`, err, done);
			}
			if (!tx) return fail("Nothing was changed.");
			return data(
				`Done: the ${money(tx.amountCents, true)} transaction from ${dayText(tx.bookingDate)}: ${listText(done)}.`,
				{ note: BANK_TEXT_NOTE, transaction: presentTx(tx) },
			);
		},
	});
};

// ---- update_plan ----

export const updatePlan = (k: Kit) => {
	const {
		units,
		toCents,
		money,
		monthText,
		AMOUNT,
		PLAIN_AMOUNT,
		svc,
		shown,
		currency,
	} = k;
	return defineTool({
		name: "update_plan",
		title: "Change the plan",
		description: `Changes the budget plan from a budget month on, with their reason kept in the plan history: envelope amounts in ${currency} (only the envelopes named change, the others keep their amount), the monthly savings target, ${shown.loan ? "the monthly loan target, " : ""}the expected net pay. ${shown.mealVouchers ? "With meal_vouchers, the meal vouchers of one budget month when they differ from the usual monthly amount (days off, leftover vouchers): that month's income and groceries plan count them, the other months keep the usual amount (changed in the app's Settings). The groceries amount is the main account's line, without the meal vouchers (get_month's groceries plan includes them, get_plan_and_rules shows both): with 100 of vouchers, groceries at 400 in all is a line of 300. " : ""}The change also reaches the later planned versions that still had the old value (their own changes stay); the answer names them and gives what is left unassigned (expected pay minus ${shown.loan ? "envelopes, savings and loan" : "envelopes and savings"}), with a warning when the plan promises more than the pay. In a month that already has one-off moves, an envelope amount is the plan from then on and the month's moves stay on top of it that month (set Personal to 100 after moving 40 into it: 140 this month, 100 after). Or, for the current month only, move an amount from one envelope to another (to cover an overspend) with move: never more than the giver has left this month, never from or to a fixed charge (housing, bills, transport) or Cash / Uncategorised, never from Eating out & fun or Groceries, never from the Family, travel & gifts pot to an everyday envelope (groceries, eating out, personal), and while the month is short (safe to spend below zero) never from a reserved pot (Unexpected & health, Family, travel & gifts, Giving) to another envelope. Read get_plan_and_rules first. ${CONFIRM}`,
		inputSchema: without(
			{
				from_month: MONTH.optional().describe(
					"first budget month the change applies to, YYYY-MM: the current one (default) or later",
				),
				envelopes: z
					.array(
						z.strictObject({
							envelope: z.enum(ENVELOPE_IDS),
							amount: PLAIN_AMOUNT.describe(
								`new monthly amount in ${currency}`,
							),
						}),
					)
					.max(ENVELOPES.length)
					.optional(),
				savings_target: PLAIN_AMOUNT.optional().describe(
					`${currency} a month to savings pockets`,
				),
				loan_target: PLAIN_AMOUNT.optional().describe(
					`${currency} a month to repay the loan`,
				),
				expected_net_pay: PLAIN_AMOUNT.optional(),
				living_a_month: AMOUNT.optional().describe(
					"only for who has no pay to count on (it changes, or none at the moment): what an ordinary month costs them, their home included. The whole plan is shared out again from it",
				),
				move: z
					.strictObject({
						from: z.enum(ENVELOPE_IDS),
						to: z.enum(ENVELOPE_IDS),
						amount: AMOUNT,
					})
					.optional()
					.describe(
						"this budget month only: take amount from one envelope and give it to another (the rules in the description apply; a refused move says why)",
					),
				meal_vouchers: z
					.strictObject({
						month: MONTH.optional().describe(
							"budget month, YYYY-MM: the current one by default",
						),
						amount: PLAIN_AMOUNT.nullable().describe(
							"meal vouchers that month; 0 for none; null to go back to the usual monthly amount",
						),
					})
					.optional()
					.describe(
						"one budget month only: the meal vouchers they actually get that month (get_plan_and_rules shows the usual amount and the months set apart)",
					),
				reason: z
					.string()
					.trim()
					.min(3)
					.max(300)
					.optional()
					.describe(
						"why, in their words: kept in the plan history. Required with envelopes, a target or move",
					),
			},
			{ loan_target: !shown.loan, meal_vouchers: !shown.mealVouchers },
		),
		annotations: WRITE,
		run: async (args) => {
			const lines = args.envelopes ?? [];
			const targets =
				args.savings_target !== undefined ||
				args.loan_target !== undefined ||
				args.living_a_month !== undefined ||
				args.expected_net_pay !== undefined;
			const vouchersAsked = args.meal_vouchers;
			if (!lines.length && !targets && !args.move && !vouchersAsked)
				return fail(
					`Nothing to change: give envelopes, a target, expected_net_pay${shown.mealVouchers ? ", move or meal_vouchers" : " or move"}.`,
				);
			const reason = args.reason;
			if ((lines.length || targets || args.move) && !reason)
				return fail(
					"A plan change needs their reason (reason): it is kept in the plan history.",
				);
			if (new Set(lines.map((l) => l.envelope)).size !== lines.length)
				return fail("An envelope is named twice.");
			if (args.move && args.move.from === args.move.to)
				return fail("move needs two different envelopes.");
			const now = await svc.today();
			const fromMonth = args.from_month ?? now.month;
			if (fromMonth < now.month)
				return fail(
					`Plans change from the current budget month (${now.month}) on: past months keep the plan they had.`,
				);
			if (args.move && fromMonth !== now.month)
				return fail(
					`A move applies to the current budget month only (${monthText(now.month)}): send the change for ${monthText(fromMonth)} without move, or the move alone for ${monthText(now.month)}.`,
				);
			const parts: string[] = [];
			let version: unknown = null;
			let moved: unknown = null;
			let carried: {
				effective_from: string;
				changes: unknown[];
				after_move?: true;
			}[] = [];
			let after: PlanVersion | null = null;
			let groceriesCheck: {
				asked: number | null;
				with_meal_vouchers: number | null;
				line_if_total_meant: number | null;
				sentence: string;
			} | null = null;
			// meal_vouchers: the amount of one month, kept in the settings beside the monthly one
			let mealVouchers: {
				month: string;
				meal_vouchers: number | null;
				before: number | null;
				usual_per_month: number | null;
				set_for_this_month: boolean;
			} | null = null;
			if (vouchersAsked) {
				// a fact of one month, not a plan: any month, past ones included (a month they forgot to set)
				const month = vouchersAsked.month ?? now.month;
				const cents =
					vouchersAsked.amount === null ? null : toCents(vouchersAsked.amount);
				try {
					const was = mealVouchersOf(await svc.settings(), month);
					const s = await svc.updateSettings({
						mealVouchersByMonth: { [month]: cents },
					});
					const set = mealVouchersOf(s, month);
					const usual = s.mealVouchersMonthlyCents;
					parts.push(
						cents === null
							? `${monthText(month)} is back to the usual meal vouchers: ${money(set)}${was !== set ? ` (was ${money(was)})` : ""}.`
							: `Meal vouchers in ${monthText(month)}: ${money(set)}${set !== usual ? `, instead of the usual ${money(usual)}` : ", the usual amount"}${was !== set ? ` (was ${money(was)})` : ""}; that month's income and groceries count it, the other months keep ${money(usual)}.`,
					);
					mealVouchers = {
						month,
						meal_vouchers: units(set),
						before: units(was),
						usual_per_month: units(usual),
						set_for_this_month: s.mealVouchersByMonth?.[month] !== undefined,
					};
				} catch (err) {
					return failed(`set the meal vouchers of ${monthText(month)}`, err);
				}
			}
			// the meal vouchers of the first month changed: its own amount, or the monthly default
			const vouchers = lines.some((l) => l.envelope === "groceries")
				? mealVouchersOf(await svc.settings(), fromMonth)
				: 0;
			/** A month's envelopes after a write: the amount as planned (plannedLines), the month's one-off move
			 * beside it, and for a provision with a move its pot left this month (donorLeft, read after the
			 * write) instead of the line, which can go below zero once the move came out of the carry-over. */
			const monthAmounts = async (month: string, only?: EnvelopeId[]) => {
				const plansNow = await svc.plans();
				const moves = oneOffMoves(plansNow, month);
				const pick = (env: EnvelopeId) => !only || only.includes(env);
				const potMoved = [...moves].some(
					([env, mv]) =>
						mv !== 0 && pick(env) && ENVELOPE_BY_ID[env].kind === "provision",
				);
				const pots = potMoved ? (await svc.month(month)).envelopes : [];
				return plannedLines(plansNow, month)
					.filter((l) => pick(l.envelope))
					.map((l) => {
						const mv = moves.get(l.envelope) ?? 0;
						const pot =
							mv && ENVELOPE_BY_ID[l.envelope].kind === "provision"
								? pots.find((e) => e.envelope === l.envelope)
								: undefined;
						return {
							envelope: l.envelope,
							amount: units(l.amountCents),
							...(mv
								? {
										moved_this_month: units(mv),
										...(pot
											? { pot_left_this_month: units(donorLeft(pot)) }
											: { amount_this_month: units(l.amountCents + mv) }),
									}
								: {}),
						} as {
							envelope: EnvelopeId;
							amount: number | null;
							moved_this_month?: number | null;
							pot_left_this_month?: number | null;
							amount_this_month?: number | null;
						};
					});
			};
			try {
				if (lines.length || targets) {
					const plansBefore = await svc.plans();
					// copies: what the later versions held before the change
					const was = new Map(
						plansBefore.map((p) => [p.id, structuredClone(p)]),
					);
					const base = planAt(plansBefore, fromMonth);
					// the amounts as planned, the month's one-off moves left out: what they ask is compared to these
					const before = new Map(
						plannedLines(plansBefore, fromMonth).map((l) => [
							l.envelope,
							l.amountCents,
						]),
					);
					const monthMoves = new Map(
						withMonthMoves(
							plansBefore,
							fromMonth,
							ENVELOPES.map((e) => ({ envelope: e.id, amountCents: 0 })),
						)
							.filter((l) => l.amountCents !== 0)
							.map((l) => [l.envelope, l.amountCents]),
					);
					const asked: PlanLine[] | undefined = lines.length
						? lines.map((l) => ({
								envelope: l.envelope,
								amountCents: toCents(l.amount),
							}))
						: undefined;
					const v = await svc.updatePlan({
						fromMonth,
						lines: asked,
						savingsTargetCents:
							args.savings_target === undefined
								? undefined
								: toCents(args.savings_target),
						debtTargetCents:
							args.loan_target === undefined
								? undefined
								: toCents(args.loan_target),
						expectedNetCents:
							args.expected_net_pay === undefined
								? undefined
								: toCents(args.expected_net_pay),
						livingCents:
							args.living_a_month === undefined
								? undefined
								: toCents(args.living_a_month),
						reason: reason ?? "",
					});
					// groceries: the main account's line, the meal vouchers on top (get_month adds them)
					const changed = lines.map((l) => {
						const was = before.get(l.envelope) ?? 0;
						const to = toCents(l.amount);
						if (l.envelope !== "groceries" || vouchers <= 0)
							return `${envelopeLabel(l.envelope)} ${money(was)} → ${money(to)}`;
						return `Groceries on the main account ${money(was)} → ${money(to)} (${money(to + vouchers)} with the ${money(vouchers)} meal vouchers)`;
					});
					const groceries = lines.find((l) => l.envelope === "groceries");
					if (groceries && vouchers > 0) {
						const was = before.get("groceries") ?? 0;
						const to = toCents(groceries.amount);
						// close to the plan with the vouchers: they may have meant the total
						if (to !== was && to >= Math.round((was + vouchers) * 0.9))
							groceriesCheck = {
								asked: units(to),
								with_meal_vouchers: units(to + vouchers),
								line_if_total_meant: units(Math.max(0, to - vouchers)),
								sentence: `Check with them: ${money(to)} is close to the ${money(was + vouchers)} groceries plan that includes the ${money(vouchers)} meal vouchers. If they meant ${money(to)} in all, the line should be ${money(Math.max(0, to - vouchers))}: set it with update_plan once they say so.`,
							};
					}
					if (args.savings_target !== undefined)
						changed.push(
							`savings ${money(base?.savingsTargetCents ?? 0)} → ${money(toCents(args.savings_target))}`,
						);
					if (args.loan_target !== undefined)
						changed.push(
							`loan ${money(base?.debtTargetCents ?? 0)} → ${money(toCents(args.loan_target))}`,
						);
					if (args.living_a_month !== undefined)
						changed.push(
							`the whole of it, shared out from ${money(toCents(args.living_a_month))} a month`,
						);
					if (args.expected_net_pay !== undefined)
						changed.push(
							`expected net pay ${money(base?.expectedNetCents ?? 0)} → ${money(toCents(args.expected_net_pay))}`,
						);
					parts.push(
						`Plan changed from ${monthText(fromMonth)}: ${listText(changed)}.`,
					);
					if (groceriesCheck) parts.push(groceriesCheck.sentence);
					// the month's one-off moves stay on top of the new amounts that month. A provision's line can go
					// below zero after a move out (it came out of the carry-over): what it holds is its pot, read after
					// the write, never "holds −£36"
					const movedLines = lines.filter((l) => monthMoves.has(l.envelope));
					const potsAfter = movedLines.some(
						(l) => ENVELOPE_BY_ID[l.envelope].kind === "provision",
					)
						? (await svc.month(fromMonth)).envelopes
						: [];
					const kept = movedLines.map((l) => {
						const mv = monthMoves.get(l.envelope) ?? 0;
						const way = `the ${money(Math.abs(mv))} moved ${mv > 0 ? "in" : "out"}`;
						const pot = potsAfter.find((e) => e.envelope === l.envelope);
						if (pot)
							return `${envelopeLabel(l.envelope)}: its pot has ${money(donorLeft(pot))} left this month with the carry-over, after ${way}`;
						return `${envelopeLabel(l.envelope)} holds ${money(toCents(l.amount) + mv)} in ${monthText(fromMonth)} with ${way} this month`;
					});
					if (kept.length)
						parts.push(
							`The one-off moves of ${monthText(fromMonth)} stay on top of the new amounts that month: ${listText(kept)}; from ${monthText(addMonths(fromMonth, 1))} the new amount${kept.length === 1 ? "" : "s"} alone.`,
						);
					// the later planned versions that held the old values follow (the service carries them)
					carried = (await svc.plans())
						.filter((p) => p.effectiveMonth > fromMonth && was.has(p.id))
						.map((p) => ({
							p,
							changes: versionChanges(k, was.get(p.id) as PlanVersion, p),
						}))
						.filter((x) => x.changes.length)
						.sort((a, b) =>
							a.p.effectiveMonth.localeCompare(b.p.effectiveMonth),
						)
						.map((x) => ({
							effective_from: x.p.effectiveMonth,
							changes: x.changes,
							// the way back to the plan after a one-off move: it now restores the new amounts
							...(x.p.kind === "move_revert"
								? { after_move: true as const }
								: {}),
						}));
					if (carried.length)
						parts.push(
							`Also carried into the planned version${carried.length === 1 ? "" : "s"} from ${listText(carried.map((c) => monthText(c.effective_from)))}.`,
						);
					const back = carried.find((c) => c.after_move);
					if (back)
						parts.push(
							`The one-off move of ${monthText(addMonths(back.effective_from, -1))} stays in that month only: from ${monthText(back.effective_from)} the plan goes back to the new amounts, not the old ones.`,
						);
					after = v;
					version = {
						effective_from: v.effectiveMonth,
						// the amounts as planned, the month's one-off moves beside them (never a provision's line
						// below zero: its pot left this month instead)
						envelopes: await monthAmounts(v.effectiveMonth),
						savings_target: units(v.savingsTargetCents),
						...(shown.loan ? { loan_target: units(v.debtTargetCents) } : {}),
						expected_net_pay: units(v.expectedNetCents),
						unallocated: units(unallocatedOf(v)),
						reason: clean(v.reason, 300),
					};
				}
				if (args.move) {
					const m = args.move;
					const v = await svc.moveBudget({
						month: now.month,
						from: m.from,
						to: m.to,
						amountCents: toCents(m.amount),
					});
					parts.push(
						`For ${monthText(now.month)} only: ${money(toCents(m.amount))} moved from ${envelopeLabel(m.from)} to ${envelopeLabel(m.to)}.`,
					);
					after ??= v;
					const amounts = await monthAmounts(now.month, [m.from, m.to]);
					const pot = amounts.find(
						(a) => a.envelope === m.from && a.pot_left_this_month !== undefined,
					);
					if (pot)
						parts.push(
							`${envelopeLabel(m.from)}: its pot has ${money(toCents(pot.pot_left_this_month ?? 0))} left this month with the carry-over.`,
						);
					moved = {
						month: now.month,
						from: m.from,
						to: m.to,
						amount: m.amount,
						// the two envelopes this month: plan, the move, and a provision's pot left (never a negative line)
						month_amounts: amounts,
					};
				}
			} catch (err) {
				return failed("change the plan", err, parts);
			}
			const unallocated = after ? unallocatedOf(after) : null;
			// every version in force from the change on (the new one, the carried ones, the later ones)
			const from = after?.effectiveMonth ?? fromMonth;
			const plansAfter = after ? await svc.plans() : [];
			// one per month a version starts in, the one in force that month (a month may hold several)
			const starts = [
				from,
				...new Set(
					plansAfter
						.map((p) => p.effectiveMonth)
						.filter((m) => m > from)
						.sort(),
				),
			];
			const versions = plansAfter.length
				? starts.map((month) => {
						const p = planAt(plansAfter, month) ?? (after as PlanVersion);
						return { month, cents: unallocatedOf(p), net: p.expectedNetCents };
					})
				: [];
			// the first month over the pay is the one to warn from (as get_plan_and_rules), the worst beside it
			const first = versions.find((x) => x.cents < 0) ?? null;
			const worst = versions.reduce<(typeof versions)[number] | null>(
				(w, x) => (!w || x.cents < w.cents ? x : w),
				null,
			);
			// with no pay in the plan there is nothing to share out
			if (after && worst && versions.some((x) => x.net > 0))
				parts.push(
					first && worst.cents < 0
						? `Warning: ${first.month === from ? "the plan now promises" : `from ${monthText(first.month)} the plan promises`} ${money(-first.cents)} more than the expected net pay of ${money(first.net)}${worst.month !== first.month && worst.cents < first.cents ? ` (up to ${money(-worst.cents)} from ${monthText(worst.month)})` : ""}.`
						: `Left unassigned each month: ${money(unallocated ?? 0)}${versions.some((x) => x.cents !== unallocated) ? ` (${listText(versions.filter((x) => x.month !== from).map((x) => `${money(x.cents)} from ${monthText(x.month)}`))})` : ""}.`,
				);
			if (reason && (version || moved))
				parts.push(`Reason kept: "${clean(reason, 120)}".`);
			return data(parts.join(" "), {
				...(mealVouchers ? { meal_vouchers: mealVouchers } : {}),
				new_version: version,
				carried_into_later_versions: carried,
				moved_this_month: moved,
				unallocated: units(unallocated),
				unallocated_by_version: versions.map((x) => ({
					effective_from: x.month,
					unallocated: units(x.cents),
				})),
				...(groceriesCheck ? { groceries_check: groceriesCheck } : {}),
				...(first
					? {
							over_promised: true,
							over_promised_from: first.month,
							...(worst &&
							worst.month !== first.month &&
							worst.cents < first.cents
								? {
										over_promised_most: units(-worst.cents),
										over_promised_most_from: worst.month,
									}
								: {}),
						}
					: {}),
			});
		},
	});
};

// ---- record_manual ----

const MANUAL_KINDS = [
	"debt_repayment",
	"savings",
	"asset",
	"income",
	"expense",
	"expected_income",
	"expected_expense",
] as const;

export const recordManual = (k: Kit) => {
	const { units, toCents, money, onDay, AMOUNT, svc, shown, today, currency } =
		k;
	return defineTool({
		name: "record_manual",
		title: "Write down money in or out",
		description: `Writes one thing down. income or expense: a line like the bank's, seen in Activity and in the month (edit_line corrects or removes it). savings: money they moved to their own savings, which is not spent. With a bank connected, only what the bank does not see (cash already withdrawn is already counted: do not record its spending again); without one, every payment they tell you, with from_cash when it was paid with cash whose withdrawal is written. Several lines, or a file from their bank: import_lines. ${shown.repays ? `debt_repayment: they paid the loan back${shown.written ? "" : " outside the bank (cash)"}. ` : ""}asset: money or gold held outside the bank. expected_income or expected_expense: a one-off coming later (paid leave, a tax bill, a trip), so safe to spend and the plan see it coming; it is matched to the bank line that pays it once that line lands (the answer gives matched_transaction when it is already there). An expected item paid in cash or cancelled never gets a bank line: they clear it in the app (Settings › Bank › expected one-offs), so say that instead of waiting for the bank. Amount in ${currency}. ${CONFIRM}`,
		inputSchema: {
			kind: z.enum(
				shown.repays
					? MANUAL_KINDS
					: // the same kinds, without the loan's
						(MANUAL_KINDS.filter(
							(x) => x !== "debt_repayment",
						) as unknown as typeof MANUAL_KINDS),
			),
			amount: AMOUNT,
			date: DAY.optional().describe(
				"YYYY-MM-DD: when it happened (default today), or when it is expected",
			),
			label: z
				.string()
				.trim()
				.min(1)
				.max(100)
				.describe("short, e.g. 'Birthday money', 'Paid leave'"),
			envelope: z
				.enum(ENVELOPE_IDS)
				.optional()
				.describe(
					"expense only: the envelope it belongs to, when they say it or it is clear",
				),
			from_cash: z
				.boolean()
				.optional()
				.describe(
					"expense only: paid with cash they took out before, a withdrawal already written here: the money left the account once",
				),
			note: z.string().max(300).optional(),
			exceptional: z
				.boolean()
				.optional()
				.describe(
					"expected only: a one-off kept out of the running savings rate; default true",
				),
		},
		annotations: WRITE,
		run: async (args) => {
			const cents = toCents(args.amount);
			const label = clean(args.label, 100);
			try {
				if (
					args.kind === "expected_income" ||
					args.kind === "expected_expense"
				) {
					if (!args.date)
						return fail("An expected item needs its date (YYYY-MM-DD).");
					const e = await svc.addExpected({
						direction: args.kind === "expected_income" ? "in" : "out",
						day: args.date,
						amountCents: cents,
						label,
						exceptional: args.exceptional ?? true,
					});
					// already in the bank: the line it was matched to, said so they can check it is the right one
					const tx = e.matchedTxId
						? (await svc.snapshot()).transactions.find(
								(t) => t.id === e.matchedTxId,
							)
						: undefined;
					return data(
						`Recorded: ${money(cents)} expected ${e.direction === "in" ? "in" : "out"} ${onDay(e.day)} ("${label}")${e.exceptional ? ", kept out of the running savings rate" : ""}.${tx ? ` Already in the bank: matched to the line of ${money(Math.abs(tx.amountCents))} ${onDay(tx.bookingDate)} (see matched_transaction); if it is not that one, they delete the item in the app (Settings › Bank › expected one-offs).` : ""}`,
						{
							expected: {
								id: e.id,
								direction: e.direction,
								date: e.day,
								amount: units(e.amountCents),
								label: e.label,
								exceptional: e.exceptional,
							},
							...(tx
								? {
										note: BANK_TEXT_NOTE,
										matched_transaction: {
											date: tx.bookingDate,
											amount: units(tx.amountCents),
											bank_text: bankText({
												merchant: tx.merchant,
												description: tx.description,
											}),
										},
									}
								: {}),
						},
					);
				}
				const day = args.date ?? today;
				if (day > today)
					return fail(
						"That date is in the future: record_manual records what happened. For something coming, use expected_income or expected_expense.",
					);
				const saved = args.kind === "savings";
				const m = await svc.recordManual({
					kind: args.kind === "savings" ? "expense" : args.kind,
					day,
					amountCents: cents,
					label,
					...(saved && { category: "SAVINGS" as const }),
					...(args.kind === "expense" && args.from_cash && { fromCash: true }),
					envelope: args.kind === "expense" ? (args.envelope ?? null) : null,
					note: args.note?.trim() || null,
				});
				const what: Record<typeof m.kind, string> = {
					debt_repayment: `${money(cents)} repaid on the loan${shown.written ? "" : " outside the bank"}`,
					asset: `${money(cents)} held outside the bank`,
					income: `${money(cents)} received`,
					expense: saved
						? `${money(cents)} moved to savings, not spent`
						: `${money(cents)} spent${m.envelope ? ` in ${envelopeLabel(m.envelope)}` : ""}`,
				};
				let tail = "";
				if (m.kind === "debt_repayment") {
					const d = (await svc.goals()).debt;
					// nobody said what is left of it: only its payment is known
					if (d || shown.loan)
						tail =
							!d || d.leftCents <= 0
								? " The loan is fully repaid."
								: ` ${money(d.leftCents)} left to repay.`;
				}
				if (
					m.kind === "income" &&
					shown.askPayIn?.day === m.day &&
					cents >= shown.askPayIn.from &&
					(await svc.today()).balance?.payInDoubt
				)
					tail =
						" They said what is on the account that same day: ask if this money was in it, then say_balance with pay_in_it. Until then it counts as in it.";
				return data(
					`Recorded: ${what[m.kind]} ${onDay(m.day)} ("${label}").${tail}`,
					{
						entry: {
							id: m.id,
							kind: m.kind,
							date: m.day,
							amount: units(m.amountCents),
							label: m.label,
							envelope: m.envelope,
							note: m.note,
						},
					},
				);
			} catch (err) {
				return failed("record it", err);
			}
		},
	});
};

// ---- set_goal ----

const GOAL_KINDS = [
	"emergency",
	"purchase",
	"provision",
	"project",
	"custom",
] as const satisfies readonly GoalKind[];

export const setGoal = (k: Kit) => {
	const {
		units,
		toCents,
		money,
		dayText,
		AMOUNT,
		PLAIN_AMOUNT,
		svc,
		shown,
		currency,
	} = k;
	return defineTool({
		name: "set_goal",
		title: "Create or change a goal",
		description: `Creates a goal (name and target required: a planned purchase, a provision, a fund) or changes one (id from get_goals; only the fields given change). Amounts in ${currency}. ${shown.loan ? "The loan is not a goal here: it follows the repayments (record_manual, categorize). " : ""}Linking a goal to a bank pocket is done in the app. ${CONFIRM}`,
		inputSchema: {
			id: z.string().max(100).optional().describe("to change an existing goal"),
			name: z.string().trim().min(1).max(80).optional(),
			kind: z.enum(GOAL_KINDS).optional().describe("default purchase"),
			target: AMOUNT.optional(),
			target_date: DAY.nullable()
				.optional()
				.describe("YYYY-MM-DD; null for none"),
			priority: z
				.number()
				.int()
				.min(1)
				.max(50)
				.optional()
				.describe(
					`1 first; the emergency fund${shown.loan ? " and the loan come" : " comes"} first`,
				),
			set_aside: PLAIN_AMOUNT.optional().describe(
				"already set aside for it outside a pocket",
			),
			starts: DAY.nullable()
				.optional()
				.describe("YYYY-MM-DD when saving for it starts (inactive before)"),
			note: z.string().max(300).nullable().optional(),
		},
		annotations: WRITE,
		run: async (args) => {
			const changes: Partial<Goal> = {};
			if (args.name !== undefined) changes.name = args.name;
			if (args.kind !== undefined) changes.kind = args.kind;
			if (args.target !== undefined) changes.targetCents = toCents(args.target);
			if (args.target_date !== undefined) changes.targetDay = args.target_date;
			if (args.priority !== undefined) changes.priority = args.priority;
			if (args.set_aside !== undefined)
				changes.manualCents = toCents(args.set_aside);
			if (args.starts !== undefined) changes.activeFrom = args.starts;
			if (args.note !== undefined) changes.note = args.note?.trim() || null;
			try {
				let input: Partial<Goal> & {
					name: string;
					targetCents: number;
					kind: GoalKind;
				};
				let before: Goal | null = null;
				if (args.id) {
					const found = (await svc.goals()).goals.find(
						(g) => g.goal.id === args.id,
					)?.goal;
					before = found ? { ...found } : null;
					if (!before)
						return fail(
							`No goal with id ${clean(args.id, 60)}: get_goals lists them.`,
						);
					if (before.kind === "debt")
						return fail(
							"The loan follows its repayments: use record_manual (debt_repayment) or categorize (repays_loan).",
						);
					if (!Object.keys(changes).length) return fail("Nothing to change.");
					input = { ...before, ...changes, id: before.id };
				} else {
					if (!args.name || args.target === undefined)
						return fail("A new goal needs a name and a target.");
					input = {
						...changes,
						name: args.name,
						targetCents: toCents(args.target),
						kind: args.kind ?? "purchase",
					};
				}
				const g = await svc.setGoal(input);
				const status = (await svc.goals()).goals.find(
					(s) => s.goal.id === g.id,
				);
				const parts: string[] = [];
				if (before) {
					const diffs: string[] = [];
					if (
						changes.targetCents !== undefined &&
						changes.targetCents !== before.targetCents
					)
						diffs.push(
							`target ${money(before.targetCents)} → ${money(g.targetCents)}`,
						);
					if (
						changes.targetDay !== undefined &&
						changes.targetDay !== before.targetDay
					)
						diffs.push(
							g.targetDay ? `date ${dayText(g.targetDay)}` : "no date",
						);
					// the kind decides what the goal is counted with: never changed without a word
					if (changes.kind !== undefined && changes.kind !== before.kind)
						diffs.push(`kind ${before.kind} → ${g.kind}`);
					if (changes.name !== undefined && changes.name !== before.name)
						diffs.push(`renamed "${clean(g.name, 80)}"`);
					if (
						changes.priority !== undefined &&
						changes.priority !== before.priority
					)
						diffs.push(`priority ${g.priority}`);
					if (changes.manualCents !== undefined)
						diffs.push(`${money(g.manualCents)} set aside`);
					if (changes.activeFrom !== undefined)
						diffs.push(
							g.activeFrom ? `starts ${dayText(g.activeFrom)}` : "active now",
						);
					if (changes.note !== undefined)
						diffs.push(g.note ? "note saved" : "note cleared");
					parts.push(
						`Goal "${clean(g.name, 80)}" updated: ${listText(diffs.length ? diffs : ["saved"])}.`,
					);
				} else
					parts.push(
						`Goal created: "${clean(g.name, 80)}", ${money(g.targetCents)}${g.targetDay ? ` by ${dayText(g.targetDay)}` : ""}, priority ${g.priority}.`,
					);
				if (status?.neededPerMonthCents)
					parts.push(
						`That takes ${status.neededText ?? `${money(status.neededPerMonthCents)} a month`}.`,
					);
				return data(parts.join(" "), {
					goal: {
						id: g.id,
						name: g.name,
						kind: g.kind,
						target: units(g.targetCents),
						target_date: g.targetDay,
						priority: g.priority,
						set_aside: units(g.manualCents),
						starts: g.activeFrom,
						note: g.note,
						needed_per_month: units(status?.neededPerMonthCents),
						projected_date: status?.projectedDay ?? null,
					},
				});
			} catch (err) {
				return failed("save the goal", err);
			}
		},
	});
};
