// They told their assistant something else than at setup: another pay, a move, a loan that is over. The last
// word wins over what the app had, and only on what they spoke of: a plan they made keeps the rest. A plan
// nobody touched is made again from the new answers, as it was from the first ones.
//
// The months that are over keep the plan they had: the change starts with the current one.

import { isDeepStrictEqual as same } from "node:util";

import { and, eq } from "drizzle-orm";

import { finGoals, finPlanVersions, finSettings } from "#/db/schema";
import type { MonthKey, Settings } from "#/finance/contract";
import {
	livingOf,
	schedule,
	START_GOALS,
	START_PLAN,
	START_PLAN_AFTER_LOAN,
	type StartFacts,
	startingGoals,
	startingPlans,
} from "#/finance/defaults";
import { engine } from "#/finance/engine";
import { lastBalance } from "#/finance/engine/balance";
import { ctxOf } from "#/finance/engine/context";
import { addMonths, ymOf } from "#/finance/engine/dates";
import { isIrregular } from "#/finance/engine/rhythm";

import { sayBalance } from "./balance.server";
import { leaveDemo } from "./demo.server";
import { FinanceError } from "./errors";
import type { Me } from "./me";
import { writePlan } from "./plan-writes.server";
import {
	amountsIn,
	moved,
	restartGoals,
	saveSettings,
	startFactsOf,
} from "./seed.server";
import { loadSettings, loadSnapshot } from "./snapshot.server";
import { reflag } from "./sync.server";

export async function answersChanged(
	me: Me,
	was: Me["answers"],
): Promise<void> {
	const [saved] = await me.db
		.select({ owner: finSettings.owner })
		.from(finSettings)
		.where(eq(finSettings.owner, me.owner));
	// not started yet: the first screen starts from the answers as they are
	if (!saved) return;

	const { today } = me;
	const before = { ...me, answers: { ...me.answers, ...was } };
	// what the demo left goes first, on what was known then: the new pay is not the one it was made from
	await leaveDemo(before, new Date());
	const { payday } = await loadSettings(me);
	const spoke = (...ids: string[]) =>
		ids.some((id) => id in was && (me.answers[id] ?? null) !== null);
	await balanceChanged(me, spoke);
	const said = startFactsOf({
		...me,
		// the last word: a new pay by the month goes over an older one by the pay
		answers:
			spoke("monthlyPay") && !spoke("eachPay")
				? { ...me.answers, eachPay: null }
				: me.answers,
	});
	const from = { ...startFactsOf(before), rhythm: payday.rhythm ?? null };
	const to: StartFacts = {
		...said,
		// "I do not know" takes nothing away. Without a loan, there is none: that is an answer
		// who lives on what comes when it comes has no pay a month, and the other way round
		payCents:
			said.payCents ?? (isIrregular(said.rhythm) ? null : from.payCents),
		// the pay is over and they did not say what they live on: what the plan had them live on
		livingCents:
			said.livingCents ??
			(isIrregular(said.rhythm)
				? (from.livingCents ?? (from.payCents && livingOf(from)))
				: null),
		// what is on the account is not of the plan: said on its own, above
		balanceCents: from.balanceCents,
		payIn: from.payIn,
		housingCents: said.housingCents ?? from.housingCents,
		homeDay: said.homeDay ?? from.homeDay,
		payRule:
			typeof me.answers.payDay === "number" ? said.payRule : from.payRule,
		rhythm:
			spoke("payDay", "payEvery", "eachPay", "lastPay", "secondPayDay") ||
			// a pay of 0 is no pay, and a pay is no longer none
			(spoke("monthlyPay") &&
				isIrregular(said.rhythm) !== isIrregular(from.rhythm))
				? said.rhythm
				: from.rhythm,
	};
	if (same(from, to)) return;

	await changeSettings(me, from, to);
	await changePlan(me, from, to);
	await restartGoals(me, from, to, today);
	if (!same(from.loan, to.loan)) await changeLoanGoal(me, to);
	await reflag(me, today);
}

/** What is on the account, said again: the figures start from it. Only if the pay is in it changed: it is
 * told of the last one. */
async function balanceChanged(me: Me, spoke: (...ids: string[]) => boolean) {
	if (!spoke("balance", "payInIt")) return;
	const s = await loadSnapshot(me);
	if (s.provider !== "none") return;
	const { balanceCents, payIn } = startFactsOf(me);
	const cents = spoke("balance") ? balanceCents : null;
	if (cents === null && !lastBalance(s)) return;
	await sayBalance(
		me,
		{
			...(cents !== null && { cents }),
			...(spoke("payInIt") && payIn !== null && { payIn }),
		},
		new Date(),
	);
}

async function changeSettings(me: Me, from: StartFacts, to: StartFacts) {
	const settings = moved(await loadSettings(me), from, to, me.today);
	if (from.payRule !== to.payRule) settings.payday.rule = to.payRule;
	if (!same(from.rhythm, to.rhythm)) settings.payday.rhythm = to.rhythm;
	// no pay is waited for on a day that was not a pay day until now
	if (from.payRule !== to.payRule || !same(from.rhythm, to.rhythm))
		settings.payday.settledDay = me.today;
	if (from.mealVouchersCents !== to.mealVouchersCents)
		settings.mealVouchersMonthlyCents = to.mealVouchersCents;
	if (from.interestFree !== to.interestFree)
		settings.rules.interestFree = to.interestFree;
	if (from.homeDay !== to.homeDay && to.homeDay)
		settings.home = { ...settings.home, day: to.homeDay };
	if (from.zakat !== to.zakat) settings.rules.zakat = to.zakat;
	if (!same(from.loan, to.loan))
		settings.loan = await changedLoan(me, settings.loan, from, to);
	await saveSettings(me, settings);
}

async function changedLoan(
	me: Me,
	loan: Settings["loan"],
	from: StartFacts,
	to: StartFacts,
): Promise<Settings["loan"]> {
	const { today } = me;
	if (!to.loan)
		return {
			...loan,
			name: "",
			initialCents: 0,
			plan: [],
			matchers: [],
			monthlyCents: undefined,
		};
	const { name, leftCents, monthlyCents } = to.loan;
	const matchers = [
		...(name ? [name] : []),
		...loan.matchers.filter((m) => m !== from.loan?.name && m !== name),
	];
	// what is left is said again: it counts from today, whatever was paid back before
	if (!from.loan || from.loan.leftCents !== leftCents)
		return {
			name,
			matchers,
			initialCents: leftCents,
			startDay: today,
			plan: schedule(to, today),
			...(!leftCents && { monthlyCents }),
		};
	if (from.loan.monthlyCents === monthlyCents)
		return { ...loan, name, matchers };
	// another amount a month: on what is left today, the months behind stay
	const left = ctxOf(await loadSnapshot(me)).balances.debtLeft(today);
	const next = addMonths(ymOf(today), 1);
	return {
		...loan,
		name,
		matchers,
		...(!leftCents && { monthlyCents }),
		plan: [
			...loan.plan.filter((p) => p.month < next),
			...schedule({ loan: { name, leftCents: left, monthlyCents } }, today),
		],
	};
}

async function changePlan(me: Me, from: StartFacts, to: StartFacts) {
	const { db, owner, today } = me;
	const rows = await db
		.select()
		.from(finPlanVersions)
		.where(eq(finPlanVersions.owner, owner));
	const [old, oldAfter] = startingPlans(from, today);
	const [next, nextAfter] = startingPlans(to, today);
	if (!old || !next) return;
	const asMade = (row?: (typeof rows)[number], plan?: typeof old) =>
		Boolean(row && plan && same(amountsIn(row), amountsIn(plan)));
	const afterLoan = rows.find((r) => r.id === START_PLAN_AFTER_LOAN);
	// The plan they live on is the one their answers make: it is nobody's own, whether it was written at the
	// start or by an earlier answer. A one-off move is not a plan.
	const { month } = engine.monthOf(await loadSnapshot(me), today);
	const plans = rows
		.filter((r) => r.kind === "plan" && r !== afterLoan)
		.sort(
			(a, b) =>
				a.effectiveMonth.localeCompare(b.effectiveMonth) ||
				a.createdAt.getTime() - b.createdAt.getTime(),
		);
	const inForce =
		plans.filter((r) => r.effectiveMonth <= month).at(-1) ?? plans[0];
	const untouched = asMade(inForce, old) && inForce === plans.at(-1);

	// the version that follows the loan depends on the whole of it
	if (asMade(afterLoan, oldAfter))
		await db
			.delete(finPlanVersions)
			.where(
				and(
					eq(finPlanVersions.owner, owner),
					eq(finPlanVersions.id, START_PLAN_AFTER_LOAN),
				),
			);

	const { createdAt: _made, ...plan } = next;
	if (
		untouched &&
		from.payCents === null &&
		from.livingCents === null &&
		inForce?.id === START_PLAN
	)
		// there was no plan yet, only its place
		await db
			.update(finPlanVersions)
			.set({
				lines: plan.lines,
				savingsTargetCents: plan.savingsTargetCents,
				debtTargetCents: plan.debtTargetCents,
				expectedNetCents: plan.expectedNetCents,
			})
			.where(
				and(
					eq(finPlanVersions.owner, owner),
					eq(finPlanVersions.id, START_PLAN),
				),
			);
	else {
		const loan = (f: StartFacts) => f.loan?.monthlyCents ?? 0;
		const change = untouched
			? {
					lines: plan.lines,
					savingsTargetCents: plan.savingsTargetCents,
					debtTargetCents: plan.debtTargetCents,
					expectedNetCents: plan.expectedNetCents,
				}
			: {
					...(to.housingCents !== null &&
						from.housingCents !== to.housingCents && {
							lines: [
								{ envelope: "housing" as const, amountCents: to.housingCents },
							],
						}),
					...((to.payCents !== null || isIrregular(to.rhythm)) &&
						from.payCents !== to.payCents && {
							expectedNetCents: to.payCents ?? 0,
						}),
					...(loan(from) !== loan(to) && { debtTargetCents: loan(to) }),
				};
		if (Object.keys(change).length) await fromNow(me, change);
	}

	if (untouched && nextAfter) {
		const { createdAt: _made, ...after } = nextAfter;
		await db
			.insert(finPlanVersions)
			.values({ ...after, owner, createdAt: new Date() })
			.onConflictDoNothing();
	}
}

/** A new version from the current month on, as when they change the plan on the screen. */
async function fromNow(me: Me, change: object) {
	const s = await loadSnapshot(me);
	const write = (fromMonth: MonthKey) =>
		writePlan(
			{ me, engine, now: () => new Date() },
			{ ...change, fromMonth, reason: "What you told your assistant" },
		);
	const { month } = engine.monthOf(s, s.today);
	try {
		await write(month);
	} catch (err) {
		// money was already moved between the envelopes of this month: it keeps its plan
		if (!(err instanceof FinanceError)) throw err;
		await write(addMonths(month, 1));
	}
}

/** The goal of the loan says what they just said, even one they had changed; a loan that is over leaves it. */
async function changeLoanGoal({ db, owner, today }: Me, to: StartFacts) {
	const goal = startingGoals(to, today).find((g) => g.id === START_GOALS.loan);
	await db
		.update(finGoals)
		.set(
			goal
				? {
						name: goal.name,
						targetCents: goal.targetCents,
						targetDay: goal.targetDay,
						archived: false,
					}
				: { archived: true, updatedAt: new Date() },
		)
		.where(and(eq(finGoals.owner, owner), eq(finGoals.id, START_GOALS.loan)));
}
