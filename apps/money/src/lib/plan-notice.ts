// The toast after a plan change: "Plan saved from November 2026", plus one line when an upcoming
// version already sets a changed amount its own way. A change from month M carries into the later
// versions that still had the old amount (server: carryForward); a later version that changed it on
// purpose keeps its own, so from that month the new amount silently stops. Said here, so it can be
// changed there too. Pure: the versions read before the save and the version the save returned.

import { ENVELOPES, type PlanVersion } from "#/finance/contract";
import { planFor, plannedLines } from "#/finance/engine";

import type { MoneyFormat } from "./money";

const TARGETS = [
	["savingsTargetCents", (a: string) => `savings at ${a}`],
	["debtTargetCents", (a: string, loan: string) => `${loan} at ${a}`],
	["expectedNetCents", (a: string) => `net pay at ${a}`],
] as const;

/** How to write it: the person's formats, and the name of their loan (Shown.loan). */
export type NoticeStyle = { format: MoneyFormat; loan: string | null };

/**
 * The first upcoming month (after `saved.effectiveMonth`) whose plan keeps its own value for something
 * the save changed, as one sentence, or null. `before`: every version as it was before the save.
 * One-off moves are left out: they last one month and replace nothing.
 */
export function upcomingOverride(
	before: PlanVersion[],
	saved: PlanVersion,
	{ format, loan }: NoticeStyle,
): string | null {
	const { formatMonthKey, unit } = format;
	/** no cents when there are none */
	const money = (cents: number) =>
		format.money(cents, { cents: cents % unit !== 0 });
	const from = saved.effectiveMonth;
	const plans = before.filter((p) => p.kind !== "move" && p.id !== saved.id);
	if (!before.length) return null;
	// old and new amounts as planned (the saved lines carry the month's one-off moves on top)
	const inForce = planFor(before, from);
	const oldPlanned = new Map<string, number>(
		plannedLines(before, from).map((l) => [l.envelope, l.amountCents]),
	);
	const moved = (env: string) =>
		(inForce.lines.find((l) => l.envelope === env)?.amountCents ?? 0) -
		(oldPlanned.get(env) ?? 0);
	const changed = saved.lines
		.map((l) => ({
			envelope: l.envelope,
			was: oldPlanned.get(l.envelope) ?? 0,
			now: l.amountCents - moved(l.envelope),
		}))
		.filter((l) => l.was !== l.now);
	const months = [
		...new Set(plans.map((p) => p.effectiveMonth).filter((m) => m > from)),
	].sort();
	for (const m of months) {
		const later = planFor(plans, m);
		const parts: string[] = [];
		for (const c of changed) {
			const own =
				later.lines.find((l) => l.envelope === c.envelope)?.amountCents ?? 0;
			if (own !== c.was && own !== c.now) {
				const label =
					ENVELOPES.find((e) => e.id === c.envelope)?.label ?? c.envelope;
				parts.push(`${label} at ${money(own)}`);
			}
		}
		for (const [k, say] of TARGETS) {
			if (saved[k] === inForce[k]) continue;
			if (later[k] !== inForce[k] && later[k] !== saved[k])
				parts.push(say(money(later[k]), loan ?? "the loan"));
		}
		if (parts.length)
			return `${formatMonthKey(m)} already plans ${list(parts)}: change it there too if needed.`;
	}
	return null;
}

/** The success toast of a plan change: where it starts, and the upcoming override if any. */
export function planSavedText(
	before: PlanVersion[],
	saved: PlanVersion,
	style: NoticeStyle,
) {
	const head = `Plan saved from ${style.format.formatMonthKey(saved.effectiveMonth)}`;
	const note = upcomingOverride(before, saved, style);
	return note ? `${head}. ${note}` : head;
}

const list = (xs: string[]) =>
	xs.length < 2
		? (xs[0] ?? "")
		: `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;
