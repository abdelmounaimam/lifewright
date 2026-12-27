// What a person starts with: a plan, settings and goals from their answers (src/finance/defaults.ts), once.
// The fin_settings row is the "seeded" mark: written last, in the same transaction.
//
// Nobody said what they earn? The demo runs on an ordinary pay and its plan is made from it. On the real
// bank that plan goes back to zero (forgetDemoPay), and the first sync that shows a regular pay fills it
// (adoptPay). Only what is still as it was made changes: an amount the person set stays theirs.

import { isDeepStrictEqual } from "node:util";

import { addDays } from "@lifewright/app/dates";
import { and, eq, inArray, isNull } from "drizzle-orm";

import {
	finGoals,
	finPlanVersions,
	finSettings,
	finTrajectory,
	finTransactions,
} from "#/db/schema";
import type {
	AccountRole,
	Goal,
	PlanLine,
	Settings,
	TxRow,
} from "#/finance/contract";
import {
	demoPay,
	factsOf,
	type StartFacts,
	startingGoals,
	startingPlans,
	startingSettings,
} from "#/finance/defaults";
import { ctxOf } from "#/finance/engine/context";
import { addMonths } from "#/finance/engine/dates";
import { isIrregular } from "#/finance/engine/rhythm";
import { findPay } from "#/finance/find-pay";

import { providerKind } from "./bank.server";
import type { Me } from "./me";
import { loadSettings, loadSnapshot } from "./snapshot.server";

/** The database gives the keys of an object back in its own order: a comparison of texts would not do. */
const same = isDeepStrictEqual;

const goalRow = (owner: string, g: Goal) => ({
	owner,
	id: g.id,
	kind: g.kind,
	name: g.name,
	targetCents: g.targetCents,
	targetDay: g.targetDay,
	accountId: g.accountId,
	manualCents: g.manualCents,
	activeFrom: g.activeFrom,
	priority: g.priority,
	note: g.note,
	archived: g.archived,
});

/** The facts a person starts from: the demo gives a pay to who did not say theirs. */
export function startFactsOf(
	me: Pick<Me, "answers" | "subject">,
	kind = providerKind(),
): StartFacts {
	const { currency } = me.subject;
	const f = factsOf(me.answers, currency);
	// the pay of the demo lands once a month, on the day they said or the last working one
	return kind === "mock"
		? { ...f, payCents: f.payCents ?? demoPay(currency), rhythm: null }
		: f;
}

/** Seeds the person once; true when it seeded now. */
export async function ensureSeeded(
	me: Pick<Me, "db" | "owner" | "answers" | "subject">,
	today: string,
): Promise<boolean> {
	const { db, owner } = me;
	const [has] = await db
		.select({ owner: finSettings.owner })
		.from(finSettings)
		.where(eq(finSettings.owner, owner));
	if (has) return false;
	const facts = startFactsOf(me);
	const now = Date.now();
	await db
		.insert(finPlanVersions)
		.values(
			startingPlans(facts, today).map(({ createdAt: _made, ...p }, i) => ({
				...p,
				owner,
				createdAt: new Date(now + i),
			})),
		)
		.onConflictDoNothing();
	const goals = startingGoals(facts, today);
	if (goals.length)
		await db
			.insert(finGoals)
			.values(goals.map((g) => goalRow(owner, g)))
			.onConflictDoNothing();
	const inserted = await db
		.insert(finSettings)
		.values({
			owner,
			value: startingSettings(facts, today, new Date().toISOString()),
			updatedAt: new Date(),
		})
		.onConflictDoNothing()
		.returning({ owner: finSettings.owner });
	return inserted.length > 0;
}

/** Puts the starting rows made from `from` on `to`, where they are still as they were made. */
async function restart(
	me: Me,
	from: StartFacts,
	to: StartFacts,
	today: string,
) {
	await saveSettings(me, moved(await loadSettings(me), from, to, today));
	await restartPlans(me, from, to, today);
	await restartGoals(me, from, to, today);
}

export const saveSettings = ({ db, owner }: Me, value: Settings) =>
	db
		.update(finSettings)
		.set({ value, updatedAt: new Date() })
		.where(eq(finSettings.owner, owner));

/** They said what their home costs: the plan's amount is no guess any more. */
export async function toldHome(me: Me, lines: readonly PlanLine[] = []) {
	if (!lines.some((l) => l.envelope === "housing")) return;
	const settings = await loadSettings(me);
	if (settings.home?.guessed)
		await saveSettings(me, {
			...settings,
			home: { ...settings.home, guessed: false },
		});
}

/** The settings that come from the pay, on another one: what was set by hand stays. */
export function moved(
	settings: Settings,
	from: StartFacts,
	to: StartFacts,
	today: string,
): Settings {
	const was = startingSettings(from, today);
	const is = startingSettings(to, today);
	const keep = <T>(value: T, old: T, next: T) =>
		same(value, old) ? next : value;
	const { payday, home } = settings;
	const guessed = keep(
		home?.guessed ?? false,
		was.home?.guessed ?? false,
		is.home?.guessed ?? false,
	);
	return {
		...settings,
		...((home || guessed) && { home: { ...home, guessed } }),
		payday: {
			...payday,
			rule: keep(payday.rule, was.payday.rule, is.payday.rule),
			rhythm: keep(
				payday.rhythm ?? null,
				was.payday.rhythm ?? null,
				is.payday.rhythm ?? null,
			),
			minSalaryCents: keep(
				payday.minSalaryCents,
				was.payday.minSalaryCents,
				is.payday.minSalaryCents,
			),
		},
		bufferCents: keep(settings.bufferCents, was.bufferCents, is.bufferCents),
		hourlyRateCents: keep(
			settings.hourlyRateCents,
			was.hourlyRateCents,
			is.hourlyRateCents,
		),
		emergencyLevels: keep(
			settings.emergencyLevels,
			was.emergencyLevels,
			is.emergencyLevels,
		),
	};
}

/** What two versions of a plan are compared on. */
export const amountsIn = (p: {
	lines: unknown;
	savingsTargetCents: number;
	debtTargetCents: number;
	expectedNetCents: number;
}) => [
	(p.lines as PlanLine[]).map((l) => [l.envelope, l.amountCents]),
	p.savingsTargetCents,
	p.debtTargetCents,
	p.expectedNetCents,
];

async function restartPlans(
	{ db, owner }: Me,
	from: StartFacts,
	to: StartFacts,
	today: string,
) {
	const rows = await db
		.select()
		.from(finPlanVersions)
		.where(eq(finPlanVersions.owner, owner));
	const next = startingPlans(to, today);
	for (const old of startingPlans(from, today)) {
		const row = rows.find((r) => r.id === old.id);
		const plan = next.find((p) => p.id === old.id);
		if (!row || !plan || !same(amountsIn(row), amountsIn(old))) continue;
		await db
			.update(finPlanVersions)
			.set({
				lines: plan.lines,
				savingsTargetCents: plan.savingsTargetCents,
				debtTargetCents: plan.debtTargetCents,
				expectedNetCents: plan.expectedNetCents,
			})
			.where(
				and(eq(finPlanVersions.owner, owner), eq(finPlanVersions.id, row.id)),
			);
	}
}

/** The goals of the start on `to`, those nobody touched. */
export async function restartGoals(
	{ db, owner }: Me,
	from: StartFacts,
	to: StartFacts,
	today: string,
) {
	const goals = await db
		.select()
		.from(finGoals)
		.where(eq(finGoals.owner, owner));
	// nobody touched it: every edit sets updatedAt. Comparing the fields would not do, a date of the start
	// depends on the day it was made
	const untouched = (g: (typeof goals)[number]) =>
		g.updatedAt.getTime() === g.createdAt.getTime();
	const oldGoals = startingGoals(from, today);
	const newGoals = startingGoals(to, today);
	for (const g of newGoals) {
		const old = oldGoals.find((x) => x.id === g.id);
		const row = goals.find((x) => x.id === g.id);
		if (!row && !old)
			await db.insert(finGoals).values(goalRow(owner, g)).onConflictDoNothing();
		else if (row && old && untouched(row))
			await db
				.update(finGoals)
				.set({
					name: g.name,
					targetCents: g.targetCents,
					targetDay: g.targetDay,
					priority: g.priority,
				})
				.where(and(eq(finGoals.owner, owner), eq(finGoals.id, g.id)));
	}
	for (const old of oldGoals) {
		const row = goals.find((x) => x.id === old.id);
		if (newGoals.some((g) => g.id === old.id)) continue;
		if (row && untouched(row))
			await db
				.delete(finGoals)
				.where(and(eq(finGoals.owner, owner), eq(finGoals.id, old.id)));
	}
}

/** The demo ends: what was made from its pay goes back to "not known". */
export async function forgetDemoPay(me: Me, today: string) {
	const { currency } = me.subject;
	const known = factsOf(me.answers, currency);
	const [has] = await me.db
		.select({ owner: finSettings.owner })
		.from(finSettings)
		.where(eq(finSettings.owner, me.owner));
	if (!has) return;
	const demo = startFactsOf(me, "mock");
	// a pay they said since does not hide that the rows were made from the demo's
	if (known.payCents !== null)
		await restart(me, { ...demo, payCents: demoPay(currency) }, known, today);
	await restart(me, demo, known, today);
}

/** After a real sync or an import, for who did not say what they earn, or on which day: the plan starts from
 * the regular pay the lines show, and its days are read from them. Who lives on what comes when it comes
 * waits for no pay. True when something was found and used. */
export async function adoptPay(me: Me, today: string): Promise<boolean> {
	if (providerKind() === "mock") return false;
	const { db, owner } = me;
	const saved = await loadSettings(me);
	const rhythm = saved.payday.rhythm ?? null;
	if (isIrregular(rhythm)) return false;
	const known = {
		...factsOf(me.answers, me.subject.currency),
		payRule: saved.payday.rule,
		rhythm,
	};
	const dayKnown = rhythm?.every !== "month";
	const plans = await db
		.select({ net: finPlanVersions.expectedNetCents })
		.from(finPlanVersions)
		.where(eq(finPlanVersions.owner, owner));
	const planned = known.payCents !== null || plans.some((p) => p.net > 0);
	if (planned && dayKnown) return false;
	const lines = await db
		.select()
		.from(finTransactions)
		.where(
			and(
				eq(finTransactions.owner, owner),
				eq(finTransactions.category, "INCOME"),
				eq(finTransactions.currency, me.subject.currency),
			),
		);
	const pay = findPay(
		lines as unknown as Pick<
			TxRow,
			| "amountCents"
			| "bookingDate"
			| "category"
			| "counterparty"
			| "internalTransfer"
			| "merchant"
			| "status"
		>[],
		today,
		me.subject.country,
	);
	if (!pay) return false;
	const found = pay.rhythm
		? { payRule: known.payRule, rhythm: pay.rhythm }
		: { payRule: pay.day ?? ("last_business_day" as const), rhythm: null };
	if (planned) {
		// what they said they earn stays: only the days of the pay were missing
		const { payRule: rule, rhythm: r } = found;
		await saveSettings(me, {
			...saved,
			payday: {
				...saved.payday,
				rule,
				rhythm: r && { ...r, eachCents: null },
			},
		});
		return true;
	}
	await restart(
		me,
		known,
		{
			...known,
			payCents: pay.cents,
			// module.json says "the last working day" when nobody answered: the lines know better
			...((!dayKnown || known.payRule === "last_business_day") && {
				payRule: found.payRule,
				rhythm: dayKnown && rhythm ? rhythm : found.rhythm,
			}),
		},
		today,
	);
	return true;
}

/** The first pay somebody says in an app that knew none, or what they live on without one: the whole plan is
 * made from it, as at setup. False when there is a plan already, or when they give one. */
export async function startFromPay(
	me: Me,
	said: { payCents?: number; livingCents?: number; lines?: PlanLine[] },
	today: string,
): Promise<boolean> {
	const home = said.lines?.find((l) => l.envelope === "housing");
	if (
		!(said.payCents || said.livingCents) ||
		(said.lines?.length ?? 0) > (home ? 1 : 0)
	)
		return false;
	const plans = await me.db
		.select({
			net: finPlanVersions.expectedNetCents,
			lines: finPlanVersions.lines,
		})
		.from(finPlanVersions)
		.where(eq(finPlanVersions.owner, me.owner));
	const made = (lines: PlanLine[]) =>
		lines.some((l) => l.envelope !== "housing" && l.amountCents > 0);
	if (plans.some((p) => p.net > 0 || made(p.lines as PlanLine[]))) return false;
	const { payday } = await loadSettings(me);
	// the pay day they may have set since
	const known = {
		...startFactsOf(me),
		payRule: payday.rule,
		rhythm: payday.rhythm ?? null,
	};
	await restart(
		me,
		known,
		{
			...known,
			payCents: said.livingCents ? null : (said.payCents ?? null),
			livingCents: said.livingCents ?? null,
			housingCents: home?.amountCents ?? known.housingCents,
		},
		today,
	);
	return true;
}

/** The plan of somebody who has one already, shared out again from what they say they live on. */
export async function planOfLiving(
	me: Me,
	livingCents: number,
	today: string,
	lines: PlanLine[] = [],
) {
	const home = lines.find((l) => l.envelope === "housing")?.amountCents;
	const facts = startFactsOf(me);
	const [plan] = startingPlans(
		{
			...facts,
			payCents: null,
			livingCents,
			housingCents: home ?? facts.housingCents,
		},
		today,
	);
	return {
		lines: plan?.lines,
		expectedNetCents: 0,
		savingsTargetCents: 0,
	};
}

/** Where the planned net worth starts: what the person had the day before their current budget month, the
 * first time their lines are here. The engine derives every later month from the plan (plannedNetWorth). */
export async function startTrajectory(me: Me, now: Date) {
	const { db, owner } = me;
	const [has] = await db
		.select({ month: finTrajectory.month })
		.from(finTrajectory)
		.where(eq(finTrajectory.owner, owner))
		.limit(1);
	if (has) return;
	const s = await loadSnapshot(me, { now });
	if (!s.transactions.length) return;
	const c = ctxOf(s);
	await db
		.insert(finTrajectory)
		.values({
			owner,
			month: addMonths(c.current.key, -1),
			netWorthCents: c.balances.netWorth(addDays(c.current.start, -1)),
		})
		.onConflictDoNothing();
}

/** Goal kinds a pocket role funds. */
const GOAL_KIND_OF_ROLE: Partial<Record<AccountRole, Goal["kind"]>> = {
	emergency: "emergency",
	project: "project",
};

/**
 * Links the goals of a kind to the pocket that funds them (the savings -> the emergency goals, the project
 * pocket -> the project goal), when they have no pocket yet or point at an account the person does not
 * have.
 */
export async function linkGoalsToPockets(
	{ db, owner }: Pick<Me, "db" | "owner">,
	accounts: { id: string; role: string }[],
) {
	const ids = accounts.map((a) => a.id);
	for (const a of accounts) {
		const kind = GOAL_KIND_OF_ROLE[a.role as AccountRole];
		if (!kind) continue;
		await db
			.update(finGoals)
			.set({ accountId: a.id })
			.where(
				and(
					eq(finGoals.owner, owner),
					eq(finGoals.kind, kind),
					eq(finGoals.archived, false),
					isNull(finGoals.accountId),
				),
			);
		// accounts the owner does not have (a goal linked in the demo, then the real bank)
		const rows = await db
			.select({ id: finGoals.id, accountId: finGoals.accountId })
			.from(finGoals)
			.where(and(eq(finGoals.owner, owner), eq(finGoals.kind, kind)));
		const stray = rows.filter((r) => r.accountId && !ids.includes(r.accountId));
		if (stray.length)
			await db
				.update(finGoals)
				.set({ accountId: a.id })
				.where(
					and(
						eq(finGoals.owner, owner),
						inArray(
							finGoals.id,
							stray.map((s) => s.id),
						),
					),
				);
	}
}
