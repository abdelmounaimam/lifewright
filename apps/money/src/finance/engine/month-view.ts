// The month: flows, savings rate (exceptional kept apart), fixed share, envelopes, top expenses
// and the envelopes and merchants explaining 80 % of the gap to plan.

import type {
	Cents,
	EnvelopeId,
	EnvelopeStatus,
	MonthKey,
	MonthView,
	StatusLevel,
	TxRow,
} from "../contract";
import {
	coverageFor,
	days,
	envelopeStatuses,
	envelopeStatusesFor,
	hasMealVouchers,
	income,
	notWrittenIn,
	spent,
	mealVouchersFor,
} from "./budget";
import type { Ctx } from "./context";
import type { Entry } from "./ledger";
import { leftOut } from "./left-out";
import type { BudgetMonth } from "./months";
import { moveContext } from "./safe-to-spend";
import { ratio } from "./util";
import { sourceOf } from "./written";

/** Uncategorised or unsure, and never confirmed by the person. */
export function needsReview(tx: TxRow): boolean {
	if (tx.userCategorized) return false;
	if (tx.category === "TRANSFER" || tx.category === "SAVINGS") return false;
	return tx.category === "OTHER" || tx.confidence < 0.5;
}

export function savingsTarget(c: Ctx, m: BudgetMonth): number {
	const plan = c.plan(m.key);
	const mealVouchers =
		hasMealVouchers(c, m) || m.key >= c.current.key ? mealVouchersFor(c, m) : 0;
	const r = plan.expectedNetCents + mealVouchers;
	const lines =
		plan.lines.reduce((t, l) => t + l.amountCents, 0) + mealVouchers;
	return ratio(r - lines, r);
}

/**
 * Thresholds: good from the target minus 7 points, or minus a fifth of the target when that is less
 * (a 14 % target is good from 11,2 %, not from 7 %), watch down to half the target, alert below.
 */
export function rateStatus(
	rate: number,
	target: number,
	incomeCents: Cents,
): StatusLevel {
	if (incomeCents <= 0) return "neutral";
	if (rate >= target - Math.min(0.07, target * 0.2)) return "good";
	if (rate < target / 2) return "alert";
	return "watch";
}

export interface MonthNumbers {
	m: BudgetMonth;
	income: Cents;
	incomeProjected: Cents;
	spent: Cents;
	spentProjected: Cents;
	rate: number;
	rateProjected: number;
	target: number;
	status: StatusLevel;
}

export function monthNumbers(c: Ctx, m: BudgetMonth): MonthNumbers {
	return c.cached(`num:${m.key}`, () => {
		const envs = envelopeStatuses(c, m);
		const r = income(c, m, false);
		const rp = income(c, m, true);
		const d = spent(c, m);
		const dp = days(c, m).isCurrent
			? envs.reduce((t, e) => t + e.projectedCents, 0)
			: d;
		const rate = ratio(r - d, r);
		const rateProjected = ratio(rp - dp, rp);
		const target = savingsTarget(c, m);
		const isCurrent = m.key === c.current.key;
		return {
			m,
			income: r,
			incomeProjected: rp,
			spent: d,
			spentProjected: dp,
			rate,
			rateProjected,
			target,
			status: rateStatus(
				isCurrent ? rateProjected : rate,
				target,
				isCurrent ? rp : r,
			),
		};
	});
}

/** Overrun left after what Unexpected covered (closed months), projected in the current month. */
export function netOver(
	c: Ctx,
	m: BudgetMonth,
	e: EnvelopeStatus,
	projected = false,
): Cents {
	const value = projected ? e.projectedCents : e.spentCents;
	const cap = e.kind === "provision" ? e.availableCents : e.planCents;
	const covered = projected
		? 0
		: coverageFor(c, m)
				.filter((x) => x.envelope === e.envelope)
				.reduce((t, x) => t + x.cents, 0);
	return value - cap - covered;
}

export function topMerchant(
	entries: Entry[],
	env: EnvelopeId,
): { name: string; cents: Cents; bank: boolean } | null {
	const by = new Map<string, { cents: Cents; bank: boolean }>();
	for (const e of entries) {
		if (e.envelope !== env || e.spend <= 0) continue;
		const name = e.tx?.merchant ?? e.manual?.label ?? "Other";
		const cur = by.get(name) ?? { cents: 0, bank: false };
		by.set(name, { cents: cur.cents + e.spend, bank: cur.bank || !!e.tx });
	}
	const best = [...by.entries()].sort((a, b) => b[1].cents - a[1].cents)[0];
	return best
		? { name: best[0], cents: best[1].cents, bank: best[1].bank }
		: null;
}

/** Expected net minus lines, savings and debt targets (meal vouchers are on both sides, they cancel). */
export function unallocated(c: Ctx, key: MonthKey): Cents {
	// no pay to share: what they live on comes from what is there
	if (c.irregular) return 0;
	const plan = c.plan(key);
	const lines = plan.lines.reduce((t, l) => t + l.amountCents, 0);
	return (
		plan.expectedNetCents -
		lines -
		plan.savingsTargetCents -
		plan.debtTargetCents
	);
}

export function explain(
	c: Ctx,
	m: BudgetMonth,
): { lines: string[]; untrusted: string[] } {
	const d = days(c, m);
	const entries = c.ledger.month(m).entries;
	const overs = envelopeStatuses(c, m)
		.map((e) => ({
			e,
			value: d.isCurrent ? e.projectedCents : e.spentCents,
			over: netOver(c, m, e, d.isCurrent),
		}))
		.filter((x) => x.over > 0)
		.sort((a, b) => b.over - a.over);
	const total = overs.reduce((t, x) => t + x.over, 0);
	// a month that has not started: nothing to explain yet, never "stayed within plan"
	if (!d.isCurrent && !d.isPast)
		return { lines: ["This month has not started yet."], untrusted: [] };
	if (total <= 0)
		return {
			lines: [
				c.written
					? "Nothing that was written goes over the plan."
					: d.isCurrent
						? "Every envelope is on pace for the plan."
						: "Every envelope stayed within plan.",
			],
			untrusted: [],
		};
	const out: string[] = [];
	const untrusted: string[] = [];
	let acc = 0;
	for (const x of overs) {
		const top = topMerchant(entries, x.e.envelope);
		const verb = d.isCurrent ? "heading for" : "spent";
		// whole units, the overrun first: "Personal & shopping: £128 over (heading for £612 for £484
		// planned), mostly Zara (£98)." The Month screen reads the envelope, the overrun and the merchant
		// back from this shape (movedLine in month-screen.tsx)
		let line = `${x.e.label}: ${c.say.brief(x.over)} over (${verb} ${c.say.brief(x.value)} for ${c.say.brief(x.e.kind === "provision" ? x.e.availableCents : x.e.planCents)} planned)`;
		if (top) {
			line += `, mostly ${top.name} (${c.say.brief(top.cents)})`;
			if (top.bank) untrusted.push(top.name);
		}
		out.push(`${line}.`);
		acc += x.over;
		if (acc >= 0.8 * total) break;
	}
	return { lines: out, untrusted: [...new Set(untrusted)] };
}

export function monthView(c: Ctx, key?: MonthKey): MonthView {
	const m = key ? c.cal.byKey(key) : c.current;
	const d = days(c, m);
	const t = c.ledger.month(m);
	const n = monthNumbers(c, m);
	// the cover advice (coverFrom and its note) follows the move rule with the month's context: while the
	// current month is short no reserved pot is named for another envelope
	const ctx = moveContext(c, m);
	const envs = envelopeStatusesFor(c, m, ctx);
	const why = explain(c, m);
	const unsaid = notWrittenIn(c, m);
	const fixed = envs
		.filter((e) => e.kind === "fixed")
		.reduce((s, e) => s + (d.isCurrent ? e.projectedCents : e.spentCents), 0);
	const top = t.entries
		.filter((e) => e.envelope && e.spend + e.exceptionalOut > 0)
		.sort((a, b) => b.spend + b.exceptionalOut - (a.spend + a.exceptionalOut))
		.slice(0, 5)
		.map((e) => ({
			txId: e.tx?.id ?? e.manual?.id ?? "",
			day: e.day,
			merchant: e.tx?.merchant ?? e.manual?.label ?? "",
			amountCents: e.spend + e.exceptionalOut,
			envelope: e.envelope,
		}));
	return {
		source: sourceOf(c.s),
		month: m.key,
		start: m.start,
		end: m.end,
		isCurrent: d.isCurrent,
		byPay: c.byPay,
		short: ctx.short === true,
		daysElapsed: d.elapsed,
		daysTotal: d.total,
		// the days of this month still to live, today included. With a pay that opens it, the count of Today
		daysLeft: d.isPast ? 0 : d.isCurrent ? d.total - d.elapsed + 1 : d.total,
		flow: {
			inCents: n.income,
			outCents: n.spent,
			setAsideCents: t.saved + t.debtRepaid,
			netCents: n.income - n.spent,
			exceptionalInCents: t.exceptionalIn,
			exceptionalOutCents: t.exceptionalOut,
		},
		savingsRate: {
			actual: n.rate,
			projected: d.isCurrent ? n.rateProjected : n.rate,
			target: n.target,
			status: n.status,
		},
		fixedShare: ratio(fixed, d.isCurrent ? n.incomeProjected : n.income),
		envelopes: envs,
		topExpenses: top,
		explanation: why.lines,
		explanationUntrusted: why.untrusted,
		toReview: t.entries.filter((e) => e.tx && needsReview(e.tx)).length,
		...(unsaid && { notWrittenCents: unsaid }),
		leftOut: leftOut(c.s, m.start, m.end, d.isCurrent),
		plan: c.plan(m.key),
		unallocatedCents: unallocated(c, m.key),
	};
}
