// The plan writes of the FinanceService: a plan change from a month on (updatePlan) and a one-off move
// between two envelopes for one month (moveBudget). Each runs in one transaction behind the owner's
// advisory lock, refuses a past month, and reads what it checks in that same transaction. The caller
// (core.server.ts) drops the cached snapshot after a write.

import { and, asc, eq, sql } from "drizzle-orm";

import { finPlanVersions } from "#/db/schema";
import {
	ENVELOPES,
	type Engine,
	type PlanVersion,
	type Snapshot,
} from "#/finance/contract";
import {
	donorLeft,
	moveRefusal,
	RESERVED_POTS as RESERVED,
} from "#/finance/engine/budget";
import { oneOffMoves } from "#/finance/engine/ledger";
import { shortOf } from "#/finance/engine/safe-to-spend";
import { textsFor } from "#/finance/engine/text";

import { FinanceError } from "./errors";
import { type Db, inTx, type Me, styleOf } from "./me";
import {
	carryForward,
	fullLines,
	monthMovesRefusal,
	movedLines,
	moveMonthRefusal,
	pastMonthRefusal,
	planChange,
	potsOf,
} from "./plans";
import { planAt, toPlan } from "./rows";
import { loadSnapshot } from "./snapshot.server";
import { addMonths, newId } from "./util";
import * as v from "./validate";

/** Who writes and with which engine and clock (the service's own). */
export type PlanWriter = {
	me: Me;
	engine: Engine;
	now: () => Date;
};

/**
 * Serialise an owner's plan writes: a transaction-scoped advisory lock, the first statement of the
 * transaction, so a second move waits and then reads the first one's version before checking its cap.
 * PGlite is one connection (writes already run one at a time) and has the function too.
 */
async function lockOwner({ db, owner }: Me) {
	await db.execute(sql`select pg_advisory_xact_lock(hashtext(${owner}))`);
}

async function plansOf({ db, owner }: Me) {
	return (
		await db
			.select()
			.from(finPlanVersions)
			.where(eq(finPlanVersions.owner, owner))
			.orderBy(
				asc(finPlanVersions.effectiveMonth),
				asc(finPlanVersions.createdAt),
			)
	).map(toPlan);
}

/** Strictly after every existing version, so versions of the same month keep their order. */
function nextCreatedAt(plans: PlanVersion[]) {
	const last = Math.max(0, ...plans.map((p) => Date.parse(p.createdAt)));
	return new Date(Math.max(Date.now(), last + 1));
}

/** The current budget month, read in the transaction; a past month is refused: it keeps its plan. */
async function refusePast(
	w: PlanWriter,
	month: string,
	what: string,
): Promise<{ s: Snapshot; month: string }> {
	const s = await loadSnapshot(w.me, { now: w.now() });
	const current = w.engine.monthOf(s, s.today).month;
	const refusal = pastMonthRefusal(month, current, what);
	if (refusal) throw new FinanceError("invalid", refusal);
	return { s, month: current };
}

/** A plan change from `fromMonth` on: a new version, carried forward over later versions that kept the
 * old values. */
export async function writePlan(
	w: PlanWriter,
	raw: unknown,
): Promise<PlanVersion> {
	const { me, engine } = w;
	const { owner } = me;
	const say = textsFor(styleOf(me));
	const input = v.updatePlanInput.parse(raw);
	const row = await me.db.transaction(async (t) => {
		const my = inTx(me, t);
		const q: Db = my.db;
		await lockOwner(my);
		const current = await refusePast(
			{ ...w, me: my },
			input.fromMonth,
			"Plans change",
		);
		const plans = await plansOf(my);
		const base = planAt(plans, input.fromMonth);
		// never a negative line: a flexible envelope asked below what the month moved out of it is
		// refused, a provision only when lowering it would overdraw its pot (read only after a move out)
		const movedOut = [...oneOffMoves(plans, input.fromMonth).values()].some(
			(x) => x < 0,
		);
		const below = monthMovesRefusal(
			say,
			plans,
			input.fromMonth,
			input.lines,
			movedOut ? potsOf(engine.month(current.s, input.fromMonth)) : {},
		);
		if (below) throw new FinanceError("invalid", below);
		// the amounts asked are as planned: in a month with one-off moves they keep the moves on top
		const [row] = await q
			.insert(finPlanVersions)
			.values({
				owner,
				id: newId("plan"),
				effectiveMonth: input.fromMonth,
				...planChange(plans, base, input),
				reason: input.reason,
				kind: "plan",
				createdAt: nextCreatedAt(plans),
			})
			.returning();
		// A change from month M holds after the next planned version too: every later version that
		// still had the old value of a changed envelope (or target) takes the new one; what it
		// changed on purpose stays.
		for (const later of carryForward(plans, base, input))
			await q
				.update(finPlanVersions)
				.set(later.set)
				.where(
					and(
						eq(finPlanVersions.owner, owner),
						eq(finPlanVersions.id, later.id),
					),
				);
		return row;
	});
	return toPlan(row as typeof finPlanVersions.$inferSelect);
}

/** A one-off move between two envelopes for one month, capped by what the donor has left, and the
 * version that takes the next month back to the plan. */
export async function writeMove(
	w: PlanWriter,
	raw: unknown,
): Promise<PlanVersion> {
	const { me, engine } = w;
	const { owner } = me;
	const say = textsFor(styleOf(me));
	const input = v.moveBudgetInput.parse(raw);
	const label = (id: string) => ENVELOPES.find((e) => e.id === id)?.label ?? id;
	const row = await me.db.transaction(async (t) => {
		const my = inTx(me, t);
		const q: Db = my.db;
		// first: two moves at once wait for each other, so both cannot pass the cap
		await lockOwner(my);
		const current = await refusePast(
			{ ...w, me: my },
			input.month,
			"Moves apply",
		);
		// the current budget month only: a later month has nothing spent to cover yet
		const notNow = moveMonthRefusal(say, input.month, current.month);
		if (notNow) throw new FinanceError("invalid", notNow);
		const plans = await plansOf(my);
		const base = planAt(plans, input.month);
		if (!base) throw new FinanceError("invalid", "There is no plan yet.");
		// the move rule first (one rule with the Cover sheet and the nudges, budget.ts moveRefusal): which
		// envelope may pay for which, and no reserved pot paying for another envelope while short
		// (safe to spend is read only when it can change the answer: a reserved pot giving; through the
		// engine passed in, not moveContextOf, which would bypass it)
		const refusal = moveRefusal(input.from, input.to, {
			short:
				RESERVED.includes(input.from) &&
				shortOf(engine.today(current.s).safeToSpend),
		});
		if (refusal) throw new FinanceError("invalid", refusal);
		const lines = fullLines(base.lines);
		const from = lines.find((l) => l.envelope === input.from);
		// The cap: never more than the donor has left this month (donorLeft: its plan, or a provision's
		// pot with its carry-over, minus what is already spent), the figure the Cover sheet checks too.
		// The advice (get_month.cover_from and its note, the nudges' moves) stays at or under it: it
		// offers only what the donor has free once its other covers are counted (budget.ts coverPlan).
		// A provision's line may so go below its plan, down to minus its carry-over: the pot itself
		// never goes below zero. Read in the same transaction as the write.
		const donor = engine
			.month(current.s, input.month)
			.envelopes.find((e) => e.envelope === input.from);
		const left = Math.max(0, donor ? donorLeft(donor) : 0);
		if (!from || input.amountCents > left)
			throw new FinanceError(
				"invalid",
				left > 0
					? `${label(input.from)} has ${say.money(left)} left this month: move ${say.money(left)} at most.`
					: `${label(input.from)} has nothing left this month to move.`,
			);
		const moved = movedLines(lines, input.from, input.to, input.amountCents);
		const fromLabel = label(input.from);
		const toLabel = label(input.to);
		const createdAt = nextCreatedAt(plans);
		const [row] = await q
			.insert(finPlanVersions)
			.values({
				owner,
				id: newId("plan"),
				effectiveMonth: input.month,
				lines: moved,
				savingsTargetCents: base.savingsTargetCents,
				debtTargetCents: base.debtTargetCents,
				expectedNetCents: base.expectedNetCents,
				reason: `Moved ${say.money(input.amountCents)} from ${fromLabel} to ${toLabel} for ${say.monthName(input.month)}`,
				kind: "move",
				createdAt,
			})
			.returning();
		// a one-off move: the next month goes back to the plan, unless a version starts that month
		const next = addMonths(input.month, 1);
		if (!plans.some((p) => p.effectiveMonth === next))
			await q.insert(finPlanVersions).values({
				owner,
				id: newId("plan"),
				effectiveMonth: next,
				lines,
				savingsTargetCents: base.savingsTargetCents,
				debtTargetCents: base.debtTargetCents,
				expectedNetCents: base.expectedNetCents,
				reason: `Back to the plan after the one-off move of ${say.monthName(input.month)}`,
				kind: "move_revert",
				createdAt: new Date(createdAt.getTime() + 1),
			});
		return row;
	});
	return toPlan(row as typeof finPlanVersions.$inferSelect);
}
