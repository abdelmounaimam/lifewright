// Plan versions, pure: complete a version's lines, and carry a change from month M into the later
// versions that still held the old value. Used by the service and by the MCP tests' fake service.

import {
	ENVELOPES,
	type EnvelopeId,
	type PlanLine,
	type PlanVersion,
} from "#/finance/contract";
import { oneOffMoves, plannedLines } from "#/finance/engine/ledger";
import type { Texts } from "#/finance/engine/text";

export function fullLines(
	base: PlanLine[],
	patch: PlanLine[] = [],
): PlanLine[] {
	const amount = new Map(base.map((l) => [l.envelope, l.amountCents]));
	for (const l of patch) amount.set(l.envelope, l.amountCents);
	return ENVELOPES.filter((e) => amount.has(e.id)).map((e) => ({
		envelope: e.id,
		amountCents: amount.get(e.id) ?? 0,
	}));
}

/** Why a plan write for `month` is refused when the current budget month is `current`: a past month
 * keeps the plan it had. Null when it may be written. */
export function pastMonthRefusal(
	month: string,
	current: string,
	what: string,
): string | null {
	return month < current
		? `${what} from the current budget month (${current}) on: ${month} is past and keeps the plan it had.`
		: null;
}

/** Why a one-off move for `month` is refused: a move is for the current budget month only (a past month
 * keeps its plan, a later one has nothing spent to cover yet: change its plan instead). */
export function moveMonthRefusal(
	{ monthName }: Pick<Texts, "monthName">,
	month: string,
	current: string,
): string | null {
	if (month === current) return null;
	return month < current
		? pastMonthRefusal(month, current, "Moves apply")
		: `A move applies to the current budget month only (${monthName(current)}): for ${monthName(month)}, change the plan instead.`;
}

/** The lines of a one-off move: `base` completed (fullLines), `amount` taken from `from` and given to
 * `to`, which gets a line when it had none. */
export function movedLines(
	base: PlanLine[],
	from: EnvelopeId,
	to: EnvelopeId,
	amount: number,
): PlanLine[] {
	const lines = fullLines(base);
	const of = (env: EnvelopeId) =>
		lines.find((l) => l.envelope === env)?.amountCents ?? 0;
	return fullLines(lines, [
		{ envelope: from, amountCents: of(from) - amount },
		{ envelope: to, amountCents: of(to) + amount },
	]);
}

type PlanTargets = Pick<
	PlanVersion,
	"savingsTargetCents" | "debtTargetCents" | "expectedNetCents"
>;
const TARGETS = [
	"savingsTargetCents",
	"debtTargetCents",
	"expectedNetCents",
] as const;

/**
 * The lines a plan change from `month` stores for the amounts asked: in a month that already has one-off
 * moves, each envelope asked keeps its moves on top (asked 100 for Personal after moving 40 in:
 * 140 this month, 100 from the next one), so a change never silently cancels a move. Other months:
 * the amounts as asked. Callers refuse first what would go below zero (monthMovesRefusal).
 */
export function withMonthMoves(
	plans: PlanVersion[],
	month: string,
	asked: PlanLine[] = [],
): PlanLine[] {
	const moves = oneOffMoves(plans, month);
	return asked.map((l) => ({
		envelope: l.envelope,
		amountCents: l.amountCents + (moves.get(l.envelope) ?? 0),
	}));
}

/** The fields of the version a plan change from `input.fromMonth` writes: the version in force that
 * month as the base, its lines completed with the amounts asked (the month's one-off moves kept on top,
 * withMonthMoves), each target asked or the base's. */
export function planChange(
	plans: PlanVersion[],
	base: PlanVersion | null | undefined,
	input: { fromMonth: string; lines?: PlanLine[] } & Partial<PlanTargets>,
): { lines: PlanLine[] } & PlanTargets {
	return {
		lines: fullLines(
			base?.lines ?? [],
			withMonthMoves(plans, input.fromMonth, input.lines),
		),
		savingsTargetCents:
			input.savingsTargetCents ?? base?.savingsTargetCents ?? 0,
		debtTargetCents: input.debtTargetCents ?? base?.debtTargetCents ?? 0,
		expectedNetCents: input.expectedNetCents ?? base?.expectedNetCents ?? 0,
	};
}

/** A provision's pot in the month of a plan change: what it carried over and what it spent (the
 * engine's month: carry is `availableCents - planCents`). */
export type PotOfMonth = { carryCents: number; spentCents: number };

/** The pots of `view`'s provisions, for monthMovesRefusal. */
export function potsOf(view: {
	envelopes: {
		envelope: EnvelopeId;
		kind: string;
		planCents: number;
		availableCents: number;
		spentCents: number;
	}[];
}): Partial<Record<EnvelopeId, PotOfMonth>> {
	const out: Partial<Record<EnvelopeId, PotOfMonth>> = {};
	for (const e of view.envelopes)
		if (e.kind === "provision")
			out[e.envelope] = {
				carryCents: e.availableCents - e.planCents,
				spentCents: e.spentCents,
			};
	return out;
}

/**
 * Why a plan change from `month` cannot be stored: a flexible envelope asked below what the month's
 * one-off moves took out of it would keep a negative line that month (asked 0 for Personal after moving
 * 60 out of it). A provision's move may take its line below zero, down to minus its carry-over: raising
 * it is never refused, and lowering it only when its pot would be overdrawn (asked + moves + carry-over
 * below what it spent; `pots` from the engine's month, none means nothing carried nor spent). Refused in
 * words for the person, never stored nor clamped; null when it may be stored.
 */
export function monthMovesRefusal(
	{ money }: Pick<Texts, "money">,
	plans: PlanVersion[],
	month: string,
	asked: PlanLine[] = [],
	pots: Partial<Record<EnvelopeId, PotOfMonth>> = {},
): string | null {
	const moves = oneOffMoves(plans, month);
	const planned = new Map(
		plannedLines(plans, month).map((l) => [l.envelope, l.amountCents]),
	);
	for (const l of asked) {
		const moved = moves.get(l.envelope) ?? 0;
		const out = -moved;
		if (out <= 0) continue;
		const def = ENVELOPES.find((e) => e.id === l.envelope);
		const label = def?.label ?? l.envelope;
		if (def?.kind === "provision") {
			if (l.amountCents >= (planned.get(l.envelope) ?? 0)) continue;
			const pot = pots[l.envelope] ?? { carryCents: 0, spentCents: 0 };
			const least = pot.spentCents - pot.carryCents + out;
			if (l.amountCents < least)
				return `${label} had ${money(out)} moved out this month${pot.spentCents > 0 ? ` and ${money(pot.spentCents)} spent` : ""}: set it to at least ${money(Math.max(0, least))} so its pot is not overdrawn.`;
			continue;
		}
		if (l.amountCents < out)
			return `${label} had ${money(out)} moved out this month: set it to at least ${money(out)}.`;
	}
	return null;
}

/**
 * The later versions an update from `input.fromMonth` reaches: for each envelope (or target) the update
 * changes, every later version that still held the old value gets the new one. A later version that set
 * its own value for it keeps it. `input.lines` are the amounts asked (as planned, without the month's
 * one-off moves), and the old value is the plan's, the one-off moves of that month left out (`base` may
 * carry them, see plannedLines): so the way back after a move (kind "move_revert", which holds the plan as
 * it was before the move) restores the new value, not the old one. Returns what to write per version.
 */
export function carryForward(
	plans: PlanVersion[],
	base: PlanVersion | null | undefined,
	input: { fromMonth: string; lines?: PlanLine[] } & Partial<PlanTargets>,
): {
	id: string;
	set: Partial<PlanTargets> & { lines?: PlanLine[] };
}[] {
	// what the later versions held when they followed the plan: base without the month's one-off moves
	const pure = new Map(
		plannedLines(plans, input.fromMonth).map((l) => [
			l.envelope,
			l.amountCents,
		]),
	);
	const planned = (env: EnvelopeId) => pure.get(env) ?? 0;
	const changed = (input.lines ?? []).filter(
		(l) => planned(l.envelope) !== l.amountCents,
	);
	const out: ReturnType<typeof carryForward> = [];
	for (const p of plans) {
		if (p.effectiveMonth <= input.fromMonth) continue;
		const mine = new Map(p.lines.map((l) => [l.envelope, l.amountCents]));
		const patch = changed.filter(
			(l) => (mine.get(l.envelope) ?? 0) === planned(l.envelope),
		);
		const set: Partial<PlanTargets> & { lines?: PlanLine[] } = {};
		if (patch.length) set.lines = fullLines(p.lines, patch);
		for (const k of TARGETS) {
			const to = input[k];
			if (to === undefined || !base || to === base[k]) continue;
			if (p[k] === base[k]) set[k] = to;
		}
		if (Object.keys(set).length) out.push({ id: p.id, set });
	}
	return out;
}

/** What a version leaves unassigned each month: expected net pay minus the envelopes, the savings
 * and loan targets (the engine's MonthView.unallocatedCents; meal vouchers sit on both sides and cancel).
 * Negative: the plan promises more than the pay. No pay in the plan: nothing to share, nothing too much. */
export const unallocatedOf = (p: PlanVersion) =>
	p.expectedNetCents
		? p.expectedNetCents -
			p.lines.reduce((a, l) => a + l.amountCents, 0) -
			p.savingsTargetCents -
			p.debtTargetCents
		: 0;
