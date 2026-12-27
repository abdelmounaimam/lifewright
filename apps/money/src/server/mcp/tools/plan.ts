// get_plan_and_rules: the anchor. The plan in force and its history (with the reasons given), the
// settings that change the numbers, their accounts by role, and the rules they live by.

import { isDerivedPocket } from "#/bank/pockets";
import type {
	GoalKind,
	GoalsView,
	PlanVersion,
	Settings,
	Shown,
} from "#/finance/contract";
import { oneOffMoves, plannedLines, mealVouchersOf } from "#/finance/engine";
import { PAY_COMES } from "#/finance/engine/rhythm";
import { unallocatedOf } from "#/server/finance/plans";
import { planAt } from "#/server/finance/rows";

import { data, defineTool, READ } from "../define";
import { clean, envelopeKind, envelopeLabel, type Kit } from "./present";

/** The rules every answer keeps: the same for every month, no amount or date in them (those come from
 * their data). Interest and zakat only for whoever lives by them. */
export const rulesOf = (shown: Shown): string[] => [
	shown.interestFree
		? "No interest received or paid (riba). No savings account that pays interest, no credit, no buy now pay later, no split payment, no paid overdraft. Interest received by mistake is given away in full (purification)."
		: "Never push a loan, a credit nor a named product.",
	shown.loan
		? "The first emergency fund level comes before repaying debts; debts come before the other goals."
		: "The first emergency fund level comes before the other goals.",
	"The real lever is the pay, not small cuts: protect the 'guilt free' eating out and fun envelope.",
	"Never guilt: a fact with a number, one precise move, a deadline.",
	...(shown.zakat
		? ["Zakat: both readings until they decide with their religious reference."]
		: []),
];

const KIND_WORD: Record<GoalKind, string> = {
	emergency: "emergency fund",
	debt: "debt",
	purchase: "planned purchase",
	provision: "provision",
	project: "project",
	custom: "goal",
};

/** Their priorities, from the goals in the order they set, with today's amounts and dates. */
export function prioritiesFrom(
	k: Kit,
	g: GoalsView,
	settings: Settings,
): string[] {
	const { money, monthText, dayText, payoffText } = k;
	const goals = g.goals
		.filter((s) => !s.goal.archived && (s.goal.kind !== "debt" || g.debt))
		.sort((a, b) => a.goal.priority - b.goal.priority);
	return goals.map((s, i) => {
		const goal = s.goal;
		const name = `${clean(goal.name, 60)} (${KIND_WORD[goal.kind] ?? "goal"})`;
		let what: string;
		const d = goal.kind === "debt" ? g.debt : null;
		if (d) {
			const first = [...settings.loan.plan].sort((a, b) =>
				a.month.localeCompare(b.month),
			)[0];
			what =
				d.leftCents <= 0
					? "fully repaid"
					: `${money(d.leftCents)} left of ${money(d.initialCents)}${first ? `, planned from ${monthText(first.month)} at ${money(first.amountCents)} a month` : ""}${payoffText(d)}`;
		} else
			what = `${money(goal.targetCents)}${goal.targetDay ? ` by ${dayText(goal.targetDay)}` : ""}, ${money(s.currentCents)} reached${!s.active && goal.activeFrom ? `, starts ${dayText(goal.activeFrom)}` : ""}`;
		return `${i + 1}. ${name}: ${what}.`;
	});
}

const envelopesTotal = (p: PlanVersion) =>
	p.lines.reduce((a, l) => a + l.amountCents, 0);

export function versionChanges(
	{ units, shown }: Pick<Kit, "units" | "shown">,
	prev: PlanVersion | null,
	next: PlanVersion,
) {
	if (!prev) return [];
	const before = new Map(prev.lines.map((l) => [l.envelope, l.amountCents]));
	const out: { what: string; from: number | null; to: number | null }[] = [];
	for (const l of next.lines) {
		const b = before.get(l.envelope) ?? 0;
		if (b !== l.amountCents)
			out.push({ what: l.envelope, from: units(b), to: units(l.amountCents) });
	}
	for (const [env, b] of before)
		if (!next.lines.some((l) => l.envelope === env))
			out.push({ what: env, from: units(b), to: 0 });
	for (const [k, label] of [
		["savingsTargetCents", "savings_target"],
		["debtTargetCents", "loan_target"],
		["expectedNetCents", "expected_net_pay"],
	] as const)
		if (prev[k] !== next[k] && (k !== "debtTargetCents" || shown.loan))
			out.push({ what: label, from: units(prev[k]), to: units(next[k]) });
	return out;
}

export const getPlanAndRules = (k: Kit) => {
	const { units, unitsIn, currency, money, monthText, svc, shown } = k;
	return defineTool({
		name: "get_plan_and_rules",
		title: "Plan, settings and rules",
		description: `The budget plan in force (amount per envelope, monthly ${shown.loan ? "savings and loan targets" : "savings target"}, expected net pay), planned future versions, every past version with the reason given and what changed; the settings that change the numbers (${["payday", "buffer kept out of safe to spend", shown.mealVouchers && "meal vouchers", "hourly pay for 'hours of work'", shown.loan && "the loan's schedule", shown.zakat && "zakat choices"].filter(Boolean).join(", ")}); their accounts by role with balances; their priorities and rules. Read it before proposing any change to the plan, and whenever you need their rules.`,
		inputSchema: {},
		annotations: READ,
		run: async () => {
			const [plans, settings, accounts, now, goals] = await Promise.all([
				svc.plans(),
				svc.settings(),
				svc.accounts(),
				svc.today(),
				svc.goals(),
			]);
			const priorities = prioritiesFrom(k, goals, settings);
			const sorted = [...plans].sort((a, b) =>
				a.effectiveMonth.localeCompare(b.effectiveMonth),
			);
			// the version in force this month may be a one-off move (or the way back after one): the plan in
			// force is the plan as planned, the month's moves beside it, dated and told by the last plan change
			const inForce = planAt(sorted, now.month);
			const kindOf = (p: PlanVersion) => p.kind ?? "plan";
			const lastChange =
				sorted
					.filter((p) => kindOf(p) === "plan" && p.effectiveMonth <= now.month)
					.at(-1) ?? inForce;
			const current: PlanVersion | null =
				inForce && lastChange
					? {
							...inForce,
							effectiveMonth: lastChange.effectiveMonth,
							reason: lastChange.reason,
							createdAt: lastChange.createdAt,
							kind: "plan",
							lines: plannedLines(sorted, now.month),
						}
					: null;
			const movedNow = oneOffMoves(sorted, now.month);
			const future = sorted.filter((p) => p.effectiveMonth > now.month);
			// the way back after a move is not a plan they set: not counted as a later version planned
			const laterPlans = future.filter((p) => kindOf(p) !== "move_revert");
			// the groceries line is the main account's part: the meal vouchers come on top of it (get_month
			// shows the two together), so update_plan's groceries amount excludes them. The vouchers of the
			// version's month: its own amount for a month (update_plan meal_vouchers) or the monthly default
			const line = (
				p: PlanVersion,
				moved?: Map<string, number>,
				month = p.effectiveMonth,
			) => {
				const vouchers = mealVouchersOf(settings, month);
				return {
					effective_from: p.effectiveMonth,
					kind: kindOf(p),
					...(kindOf(p) === "move_revert" ? { after_move: true as const } : {}),
					envelopes: p.lines.map((l) => ({
						envelope: l.envelope,
						label: envelopeLabel(l.envelope),
						kind: envelopeKind(l.envelope),
						amount: units(l.amountCents),
						...(moved
							? { moved_this_month: units(moved.get(l.envelope) ?? 0) }
							: {}),
						...(l.envelope === "groceries" && vouchers > 0
							? {
									meal_vouchers: units(vouchers),
									with_meal_vouchers: units(l.amountCents + vouchers),
									meal_vouchers_month: month,
									note: "amount is the main account's line; the meal vouchers of that month come on top (get_month's groceries plan includes them)",
								}
							: {}),
					})),
					envelopes_total: units(envelopesTotal(p)),
					savings_target: units(p.savingsTargetCents),
					...(shown.loan ? { loan_target: units(p.debtTargetCents) } : {}),
					...(!shown.noPay && {
						expected_net_pay: units(p.expectedNetCents),
						unallocated: units(unallocatedOf(p)),
					}),
					reason: clean(p.reason, 300),
					created_at: p.createdAt,
				};
			};
			const thisMonthVouchers = mealVouchersOf(settings, now.month);
			const parts: string[] = [];
			if (current)
				parts.push(
					`Plan in force since ${monthText(current.effectiveMonth)}: ${money(envelopesTotal(current))} across ${current.lines.length} envelopes, ${money(current.savingsTargetCents)} to savings${shown.loan ? ` and ${money(current.debtTargetCents)} to the loan (${shown.loan})` : ""} each month, on an expected net pay of ${money(current.expectedNetCents)}.`,
				);
			else parts.push("No plan saved yet.");
			if (movedNow.size)
				parts.push(
					`One-off moves this month only (moved_this_month, already in this month's envelopes): ${[
						...movedNow,
					]
						.map(
							([env, c]) =>
								`${envelopeLabel(env)} ${c > 0 ? "+" : "−"}${money(Math.abs(c))}`,
						)
						.join(", ")}.`,
				);
			if (laterPlans.length)
				parts.push(
					`${laterPlans.length} later version${laterPlans.length === 1 ? "" : "s"} planned, the next from ${monthText(laterPlans[0].effectiveMonth)}.`,
				);
			parts.push(
				`${sorted.length} version${sorted.length === 1 ? "" : "s"} in all. Buffer ${money(settings.bufferCents)}${shown.mealVouchers ? `, meal vouchers ${money(settings.mealVouchersMonthlyCents)} a month${thisMonthVouchers !== settings.mealVouchersMonthlyCents ? ` (${money(thisMonthVouchers)} in ${monthText(now.month)})` : ""}` : ""}.`,
			);
			const open = goals.goals
				.filter((g) => !g.goal.archived)
				.sort((a, b) => a.goal.priority - b.goal.priority);
			const order = open.slice(0, 3).map((g) => clean(g.goal.name, 40));
			if (order.length)
				parts.push(
					`Priorities: ${order.join(", then ")}${open.length > 3 ? ", then the other goals" : ""}.${shown.interestFree ? " No interest, paid nor received." : ""}`,
				);
			if (current && unallocatedOf(current) < 0)
				parts.push(
					`The plan in force promises ${money(-unallocatedOf(current))} more than the expected pay.`,
				);
			const unset = accounts.filter(
				(a) => isDerivedPocket(a) && a.role === "other",
			).length;
			if (unset)
				parts.push(
					`${unset === 1 ? "1 pocket" : `${unset} pockets`} seen in the main account's moves ${unset === 1 ? "has" : "have"} no role yet: they set it in Settings (emergency fund, a goal, or spending), until then ${unset === 1 ? "it counts" : "they count"} as neither savings nor spending.`,
				);
			const { rule, rhythm } = settings.payday;
			const payday = rhythm
				? PAY_COMES[rhythm.every]
				: rule === "last_business_day"
					? "last business day of the month"
					: `day ${rule} of the month`;
			return data(parts.join(" "), {
				current_month: now.month,
				plan_in_force: current ? line(current, movedNow, now.month) : null,
				planned_versions: future.map((p) => line(p)),
				history: sorted.map((p, i) => ({
					effective_from: p.effectiveMonth,
					kind: kindOf(p),
					reason: clean(p.reason, 300),
					created_at: p.createdAt,
					envelopes_total: units(envelopesTotal(p)),
					changes: versionChanges(k, i ? sorted[i - 1] : null, p),
				})),
				settings: {
					payday,
					...(rhythm?.eachCents ? { one_pay: units(rhythm.eachCents) } : {}),
					min_salary_for_payday: units(settings.payday.minSalaryCents),
					buffer_kept_out_of_safe_to_spend: units(settings.bufferCents),
					...(shown.mealVouchers
						? {
								meal_vouchers_per_month: units(
									settings.mealVouchersMonthlyCents,
								),
								meal_vouchers_this_month: units(thisMonthVouchers),
								// a month with its own amount (days off, leftover vouchers), set with update_plan meal_vouchers
								meal_vouchers_by_month: Object.entries(
									settings.mealVouchersByMonth ?? {},
								).map(([month, cents]) => ({ month, amount: units(cents) })),
							}
						: {}),
					hourly_net_pay: units(settings.hourlyRateCents),
					...(shown.loan
						? {
								loan: {
									name: settings.loan.name,
									owed_at_start: units(settings.loan.initialCents),
									since: settings.loan.startDay,
									planned_schedule: settings.loan.plan.map((p) => ({
										month: p.month,
										amount: units(p.amountCents),
									})),
								},
							}
						: {}),
					...(shown.zakat
						? {
								zakat: {
									nisab: settings.zakat.nisab ?? "not decided",
									hawl_continuity: settings.zakat.continuity ?? "not decided",
									deduct_debts: settings.zakat.deductDebts ?? "not decided",
									hawl_start: settings.zakat.hawlStart,
									paid_this_hawl: settings.zakat.paidThisHawl,
								},
							}
						: {}),
				},
				accounts: accounts.map((a) => ({
					name: clean(a.name, 60),
					type: a.type,
					// a pocket found in the main account's moves starts without a role: they set it in Settings
					role: isDerivedPocket(a) && a.role === "other" ? "not set" : a.role,
					balance: unitsIn(a.balanceCents, a.currency),
					...(a.currency !== currency
						? { currency: a.currency, counted: false }
						: {}),
					...(isDerivedPocket(a)
						? {
								balance_from:
									"the moves seen on the main account (the bank does not share its pockets)",
							}
						: {}),
				})),
				priorities,
				rules: rulesOf(shown),
				is_demo: now.isDemo,
			});
		},
	});
};
