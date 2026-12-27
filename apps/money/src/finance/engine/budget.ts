// Envelopes against the plan: pacing, end of month projection, provisions that carry over month to
// month, and overruns "covered by Unexpected" instead of shown as failures. Meal vouchers count in income and in
// groceries (spent evenly over the month: the card is not visible).

import { addDays, daysBetween } from "@lifewright/app/dates";

import {
	type Cents,
	ENVELOPES,
	type EnvelopeId,
	type EnvelopeStatus,
	type MonthKey,
	type Settings,
	type StatusLevel,
} from "../contract";
import { ENVELOPE_BY_ID } from "../envelopes";
import { balancesOf, payDayAt, startedOn } from "./balance";
import type { Ctx } from "./context";
import { oneOffMoves } from "./ledger";
import type { BudgetMonth } from "./months";
import { dueBetween } from "./recurring";
import { listOf, type Texts } from "./text";
import { ratio } from "./util";

export const ESSENTIAL: EnvelopeId[] = [
	"housing",
	"bills",
	"groceries",
	"transport",
	"unexpected",
];
export const FLEXIBLE: EnvelopeId[] = ["groceries", "going_out", "personal"];
export const PROVISIONS: EnvelopeId[] = ["family_travel", "unexpected"];
const COVER_FROM: EnvelopeId = "unexpected";

/** Meal vouchers of budget month `month`: their own amount for that month when one was set (0: none that
 * month), the monthly default otherwise. */
export function mealVouchersOf(settings: Settings, month: MonthKey): Cents {
	return (
		settings.mealVouchersByMonth?.[month] ?? settings.mealVouchersMonthlyCents
	);
}

/** The meal vouchers of month m (mealVouchersOf), whether or not they count yet (hasMealVouchers). */
export function mealVouchersFor(c: Ctx, m: Pick<BudgetMonth, "key">): Cents {
	return mealVouchersOf(c.s.settings, m.key);
}

export function hasMealVouchers(c: Ctx, m: BudgetMonth): boolean {
	if (mealVouchersFor(c, m) <= 0) return false;
	return (
		m.payday !== null || (m.key >= c.current.key && c.cal.paydays.length > 0)
	);
}

export function days(c: Ctx, m: BudgetMonth) {
	const total = daysBetween(m.start, m.end) + 1;
	const today = c.s.today;
	const elapsed =
		today > m.end
			? total
			: today < m.start
				? 0
				: daysBetween(m.start, today) + 1;
	return {
		total,
		elapsed,
		remaining: total - elapsed,
		isCurrent: m.key === c.current.key,
		isPast: m.end < today,
	};
}

export function mealVouchersSpent(c: Ctx, m: BudgetMonth): Cents {
	if (!hasMealVouchers(c, m)) return 0;
	const d = days(c, m);
	return Math.round((mealVouchersFor(c, m) * d.elapsed) / d.total);
}

/** Regular income of the month, meal vouchers included. Projected: the expected salary if it has not landed yet. */
export function income(c: Ctx, m: BudgetMonth, projected = false): Cents {
	const t = c.ledger.month(m);
	let r = t.income + (hasMealVouchers(c, m) ? mealVouchersFor(c, m) : 0);
	if (!projected || m.end < c.s.today) return r;
	const told = c.plan(m.key).expectedNetCents;
	// without a bank the pay can be in the balance they told, and in no line
	if (c.written) return !c.byPay || !m.payday?.cents ? Math.max(r, told) : r;
	if (!m.payday && c.cal.paydays.length) r += told;
	return r;
}

/** Consumption of the month, voucher groceries included (prorated in the current month). */
export function spent(c: Ctx, m: BudgetMonth): Cents {
	return c.ledger.month(m).spend + mealVouchersSpent(c, m);
}

export function planLine(c: Ctx, m: BudgetMonth, env: EnvelopeId): Cents {
	const line =
		c.plan(m.key).lines.find((l) => l.envelope === env)?.amountCents ?? 0;
	return (
		line +
		(env === "groceries" && hasMealVouchers(c, m) ? mealVouchersFor(c, m) : 0)
	);
}

export function envSpent(c: Ctx, m: BudgetMonth, env: EnvelopeId): Cents {
	return (
		(c.ledger.month(m).byEnvelope.get(env) ?? 0) +
		(env === "groceries" ? mealVouchersSpent(c, m) : 0)
	);
}

export interface Coverage {
	envelope: EnvelopeId;
	by: EnvelopeId;
	cents: Cents;
}

/** Without a bank: does the plan ask this month for savings and pots? Not of the month they started in: it was
 * already begun, and nobody knows what of it was left. The plan starts with the next pay. */
export function asksToSetAside(c: Ctx, m: BudgetMonth): boolean {
	if (c.needsBalance) return false;
	const started = startedOn(c.s);
	if (!c.byPay) return m.start > started;
	if (m.payday?.cents) return m.payday.day >= started;
	// they started with the pay just in: the whole month is ahead of them
	const [first] = balancesOf(c.s);
	if (
		first &&
		first.payIn !== false &&
		m.payday?.day === payDayAt(c.s, started)
	)
		return true;
	// a pay day that passed and brought nothing asks for nothing
	const no = c.s.settings.payday.settledDay;
	return (
		m.start > started &&
		!(no && no >= m.start) &&
		(m.payday !== null || m.end >= c.s.today)
	);
}

/** Carry-over into `m` for each provision: what was left of the pot at the end of the month before. */
export function provisionCarry(c: Ctx, m: BudgetMonth): Map<EnvelopeId, Cents> {
	const key = `carry:${m.key}`;
	if (c.memo.has(key)) return c.memo.get(key) as Map<EnvelopeId, Cents>;
	// walk forward from the start of history so every month agrees with the one before
	let carry = new Map<EnvelopeId, Cents>(PROVISIONS.map((e) => [e, 0]));
	const months = c.cal.months.filter((x) => x.key < m.key);
	const firstPlan = c.s.plans.reduce(
		(min, p) => (p.effectiveMonth < min ? p.effectiveMonth : min),
		m.key,
	);
	for (const pm of months) {
		const k = `carry:${pm.key}`;
		if (c.memo.has(k)) {
			carry = c.memo.get(k) as Map<EnvelopeId, Cents>;
		} else c.memo.set(k, carry);
		const cov = coverage(c, pm, carry);
		const next = new Map<EnvelopeId, Cents>();
		for (const e of PROVISIONS) {
			const drawn = cov
				.filter((x) => x.by === e)
				.reduce((t, x) => t + x.cents, 0);
			// no salary, nothing set aside: the pot only pays out. Nor in the months the bank tells of from
			// before the first plan: nobody was keeping anything then
			const paid = c.written ? asksToSetAside(c, pm) : pm.payday !== null;
			const fed = paid && pm.key >= firstPlan ? planLine(c, pm, e) : 0;
			next.set(
				e,
				Math.max(0, (carry.get(e) ?? 0) + fed - envSpent(c, pm, e) - drawn),
			);
		}
		carry = next;
	}
	c.memo.set(key, carry);
	return carry;
}

/** Flexible overruns of month m covered by what is left in Unexpected (partial cover allowed). */
export function coverageFor(c: Ctx, m: BudgetMonth): Coverage[] {
	return c.cached(`cov:${m.key}`, () => coverage(c, m, provisionCarry(c, m)));
}

function coverage(
	c: Ctx,
	m: BudgetMonth,
	carry: Map<EnvelopeId, Cents>,
): Coverage[] {
	let room =
		(carry.get(COVER_FROM) ?? 0) +
		planLine(c, m, COVER_FROM) -
		envSpent(c, m, COVER_FROM);
	const out: Coverage[] = [];
	const over = FLEXIBLE.map((e) => ({
		e,
		over: envSpent(c, m, e) - planLine(c, m, e),
	}))
		.filter((x) => x.over > 0)
		.sort((a, b) => b.over - a.over);
	for (const x of over) {
		if (room <= 0) break;
		const cents = Math.min(room, x.over);
		out.push({ envelope: x.e, by: COVER_FROM, cents });
		room -= cents;
	}
	return out;
}

export const MIN_DAYS_FOR_PROJECTION = 5;

/** Donors to cover an overrun, in order: Unexpected (made for it), flexible leftovers, then provisions.
 * Never Eating out & fun (protected pleasure) and never groceries (food). */
export const COVER_DONORS: EnvelopeId[] = [
	"unexpected",
	"personal",
	"family_travel",
];

/**
 * May `donor` pay for `env`? Never for itself, and the family pot never for an everyday envelope
 * (groceries, eating out, personal): it is kept for family, travel and gifts. One rule for this month's
 * cover (the cover note, its button and C1), "can I afford it" this month and next month's donors of a wait.
 */
export function mayCover(donor: EnvelopeId, env: EnvelopeId): boolean {
	return (
		donor !== env && !(donor === "family_travel" && FLEXIBLE.includes(env))
	);
}

/** `order` without the donors that may not pay for `env` (see mayCover). */
export function donorsFor(
	env: EnvelopeId,
	order: readonly EnvelopeId[] = COVER_DONORS,
): EnvelopeId[] {
	return order.filter((id) => mayCover(id, env));
}

/** The pots safe to spend keeps whole (safe-to-spend.ts RESERVED): while the month is short their money
 * goes to closing the gap (R3), never to another envelope. */
export const RESERVED_POTS: readonly EnvelopeId[] = [
	"family_travel",
	"unexpected",
	"giving",
];

/** What a move needs to know about the month it applies to. */
export interface MoveContext {
	/** safe to spend is below zero (the current month only): a reserved pot then pays for nothing else */
	short?: boolean;
	/** false when Today does not show the shortfall card (R3 dismissed): the texts then do not point
	 * to it. Absent: it is shown. */
	card?: boolean;
	/** what ends the month (Ctx.turn), "payday" when it is not said */
	turn?: string;
}

/** Envelopes a move never takes from: Eating out & fun (protected pleasure) and groceries (food). */
export const NEVER_GIVES: readonly EnvelopeId[] = ["going_out", "groceries"];

/**
 * Why a one-off move from `from` to `to` is refused, in words for a person; null when it may happen. One rule
 * for the server's moveBudget, the Cover sheet and the nudges' move buttons: fixed charges and the watch
 * envelopes (cash, uncategorised) neither give nor take, Eating out and groceries never give, the family
 * pot never pays for an everyday envelope (mayCover), and while the month is short a reserved pot
 * (Unexpected, the family pot, Giving) never pays for another envelope: its money goes to closing the gap.
 */
export function moveRefusal(
	from: EnvelopeId,
	to: EnvelopeId,
	ctx: MoveContext = {},
): string | null {
	const f = ENVELOPE_BY_ID[from];
	const t = ENVELOPE_BY_ID[to];
	if (from === to) return "A move needs two different envelopes.";
	for (const e of [f, t])
		if (e.kind === "fixed")
			return `${e.label} is a fixed charge: its plan follows the bills, it neither gives nor takes a move.`;
		else if (e.kind === "watch")
			return `${e.label} has no budget of its own: recategorise its transactions instead of moving money to or from it.`;
	if (NEVER_GIVES.includes(from))
		return `${f.label} never pays for another envelope${from === "groceries" ? ": food is not cut to cover something else" : ": it is the protected pleasure"}.`;
	if (!mayCover(from, to))
		return `The ${f.label} pot never pays for ${t.label}: it is kept for family, travel and gifts, not everyday spending.`;
	if (ctx.short && RESERVED_POTS.includes(from))
		return `The month is short: until ${ctx.turn ?? "payday"}, ${f.label}'s money goes to closing the gap, not to ${t.label}.`;
	return null;
}

/** May `from` give `to` a one-off move (see moveRefusal)? */
export function mayMove(
	from: EnvelopeId,
	to: EnvelopeId,
	ctx: MoveContext = {},
): boolean {
	return moveRefusal(from, to, ctx) === null;
}

/** What an envelope can give today: provisions their pot, the others their plan, minus spent. */
export function spare(e: EnvelopeStatus): Cents {
	return Math.max(
		0,
		(e.kind === "provision" ? e.availableCents : e.planCents) - e.spentCents,
	);
}

/**
 * What a donor has left this month, the one figure the shortfall plan, the cover sheet and the server's
 * move cap share: `leftCents` (provisions: their pot with the carry-over), else available minus spent.
 * Negative once overspent; callers clamp at zero where a move or a take needs it.
 */
export function donorLeft(
	e: Pick<EnvelopeStatus, "leftCents" | "availableCents" | "spentCents">,
): Cents {
	return e.leftCents ?? e.availableCents - e.spentCents;
}

/** How the month's overruns are covered: the donor of each flexible overrun and what each envelope has
 * free once those covers are counted. */
export interface CoverPlan {
	/** per flexible envelope over its plan: the donor (null when none may give or none has money free),
	 * how much it covers (0 without a donor) and the overrun */
	rows: Map<EnvelopeId, { by: EnvelopeId | null; cents: Cents; over: Cents }>;
	/** per envelope: what is left (donorLeft, never below zero) minus the cover it gives above. The one
	 * figure the cover notes, C1's moves and "can I afford it"'s donors share, so one donor is never
	 * promised more than it holds. */
	free: Map<EnvelopeId, Cents>;
	/** per envelope: what is left before any cover (donorLeft, never below zero), so a donor whose money
	 * went to another overrun is told apart from one that had nothing */
	left: Map<EnvelopeId, Cents>;
}

/**
 * The donor for `env`: the first in donorsFor(env) the move rule allows (mayMove, with the month's move
 * context) that has money free, else null. `free` is what each envelope has free (default: donorLeft).
 * One helper for the Month view's cover advice (coverFrom, its note, get_month.cover_from), C1 and the
 * Cover sheet's preselection.
 */
export function moveDonor(
	rows: Pick<
		EnvelopeStatus,
		"envelope" | "leftCents" | "availableCents" | "spentCents"
	>[],
	env: EnvelopeId,
	ctx: MoveContext = {},
	free?: Map<EnvelopeId, Cents>,
): EnvelopeId | null {
	for (const id of donorsFor(env)) {
		const row = rows.find((r) => r.envelope === id);
		if (!row || !mayMove(id, env, ctx)) continue;
		if ((free ? (free.get(id) ?? 0) : Math.max(0, donorLeft(row))) > 0)
			return id;
	}
	return null;
}

/**
 * Who covers each flexible overrun of the month, the largest first (the order Unexpected's cover follows,
 * see coverage), each from moveDonor and up to what that donor still has free; partial cover allowed.
 * Without a move context this gives Unexpected exactly the cover coverageFor counts.
 */
export function coverPlan(
	rows: EnvelopeStatus[],
	ctx: MoveContext = {},
): CoverPlan {
	const left = new Map<EnvelopeId, Cents>(
		rows.map((r) => [r.envelope, Math.max(0, donorLeft(r))]),
	);
	const free = new Map(left);
	const out: CoverPlan["rows"] = new Map();
	const overs = rows
		.filter((r) => FLEXIBLE.includes(r.envelope))
		.map((r) => ({ env: r.envelope, over: r.spentCents - r.planCents }))
		.filter((x) => x.over > 0)
		.sort((a, b) => b.over - a.over);
	for (const x of overs) {
		const by = moveDonor(rows, x.env, ctx, free);
		const cents = by ? Math.min(x.over, free.get(by) ?? 0) : 0;
		if (by) free.set(by, (free.get(by) ?? 0) - cents);
		out.set(x.env, { by, cents, over: x.over });
	}
	return { rows: out, free, left };
}

/**
 * Why nothing gives to `env` in a cover plan made under `ctx`, in words (the overrun waits for payday).
 * While the month is short and a pot that may otherwise cover it still has money free: the short month's
 * rule (money left in other envelopes goes to the shortfall), never said when the month is not short. Otherwise, per envelope
 * that may give: the ones that had nothing ("has nothing free this month"), and the ones whose money the
 * plan already gives to another overrun, the bigger one (coverPlan covers the largest first), so two
 * nudges never say a donor is empty and then move money from it. One sentence for the Month view's note
 * and C1. `plan` is the cover plan made under `ctx` (a bare `free` map counts as nothing given away).
 */
export function noDonorReason(
	say: Texts,
	env: EnvelopeId,
	ctx: MoveContext,
	plan: Pick<CoverPlan, "free"> & Partial<Pick<CoverPlan, "rows" | "left">>,
): string {
	const free = plan.free;
	const givers = donorsFor(env).filter((id) => mayMove(id, env));
	const held =
		ctx.short === true &&
		givers.some((id) => !mayMove(id, env, ctx) && (free.get(id) ?? 0) > 0);
	if (held)
		return `while the month is short, money left in other envelopes goes to the shortfall`;
	if (givers.length === 0)
		return `no envelope may give to ${ENVELOPE_BY_ID[env].label}`;
	const empty: string[] = [];
	const taken: string[] = [];
	for (const id of givers) {
		const to = [...(plan.rows ?? [])].filter(
			([other, x]) => other !== env && x.by === id && x.cents > 0,
		);
		const given = to.reduce((t, [, x]) => t + x.cents, 0);
		const label = ENVELOPE_BY_ID[id].label;
		if (given > 0 && (plan.left?.get(id) ?? 0) > 0)
			taken.push(
				`${label}'s ${say.exactMoney(given)} goes to ${listOf(to.map(([other]) => ENVELOPE_BY_ID[other].label))} first, the bigger overrun${to.length > 1 ? "s" : ""}`,
			);
		else empty.push(label);
	}
	const nothing = empty.length
		? `${listOf(empty)} ${empty.length > 1 ? "have" : "has"} nothing free this month`
		: "";
	return [nothing, ...taken].filter(Boolean).join(", and ");
}

/** noDonorReason's short month sentence (the envelope note then says it whole, with payday). */
const SHORT_REASON = /^while the month is short/;

/** Stable cache key part for a move context. */
function ctxKey(ctx: MoveContext): string {
	return ctx.short ? (ctx.card === false ? "short-nocard" : "short") : "open";
}

/** The one-off moves of a month per envelope (oneOffMoves), once per snapshot. */
function movedOf(c: Ctx, m: BudgetMonth): Map<EnvelopeId, Cents> {
	return c.cached(`moved:${m.key}`, () => oneOffMoves(c.s.plans, m.key));
}

/** The month's envelopes against the plan, before any cover note. */
function plainStatuses(c: Ctx, m: BudgetMonth): EnvelopeStatus[] {
	return c.cached(`envplain:${m.key}`, () => {
		const d = days(c, m);
		const carry = provisionCarry(c, m);
		const consumption = spent(c, m);
		const moves = movedOf(c, m);
		const due = d.isCurrent
			? dueBetween(c.recurring, m.start, addDays(c.s.today, 1), m.end)
			: [];
		const rows = ENVELOPES.map((def): EnvelopeStatus => {
			const env = def.id;
			const plan = planLine(c, m, env);
			const sp = envSpent(c, m, env);
			let available = plan;
			let projected = sp;
			let pace = 0;
			let status: StatusLevel = "good";
			let note: string | null = null;
			const progress = ratio(sp, plan);
			const projectable = d.isCurrent && d.elapsed >= MIN_DAYS_FOR_PROJECTION;
			if (def.kind === "fixed") {
				if (d.isCurrent)
					projected =
						sp +
						due
							.filter((x) => x.item.envelope === env)
							.reduce((t, x) => t + x.cents, 0);
				pace = ratio(projected, plan);
				if (plan === 0) status = projected > 0 ? "watch" : "good";
				else if (projected > plan * 1.3) status = "alert";
				else if (projected > plan * 1.05) status = "watch";
			} else if (def.kind === "flexible" || def.kind === "giving") {
				const expectedByNow = d.total ? (plan * d.elapsed) / d.total : 0;
				pace = ratio(sp, expectedByNow);
				// before day 5 one purchase swings a linear projection: assume the plan is spent, at least
				if (d.isCurrent && d.elapsed > 0)
					projected = projectable
						? Math.round(sp + (sp / d.elapsed) * d.remaining)
						: Math.max(plan, sp);
				if (plan === 0) status = sp > 0 ? "watch" : "good";
				else if (d.isCurrent) {
					if (
						(progress > 1 && d.remaining >= 3) ||
						(projectable && projected > plan * 1.3)
					)
						status = "alert";
					else if (
						(projectable && pace > 1) ||
						(progress >= 0.85 && d.remaining > 7)
					)
						status = "watch";
				} else if (!d.isPast) status = "neutral";
				else if (sp > plan * 1.3) status = "alert";
				else if (sp > plan) status = "watch";
				if (def.kind === "giving" && status === "alert") status = "watch";
				if (def.kind === "giving" && sp <= plan) status = "good";
			} else if (def.kind === "provision") {
				available = (carry.get(env) ?? 0) + plan;
				pace = ratio(sp, available);
				if (sp > available) {
					status = d.isPast ? "watch" : "alert";
					note = `Over by ${c.say.brief(sp - available)}`;
				} else if (sp > 0.85 * available && available > 0) status = "watch";
				// moved out beyond this month's plan, down into the carry-over: say it, not a negative plan
				if (sp > plan && sp <= available)
					note =
						plan < 0
							? `Moved out ${c.say.brief(-(moves.get(env) ?? plan))} this month: ${c.say.brief(available - sp)} left in the pot`
							: `Paid from the pot: ${c.say.brief(available - sp)} left with the carry-over`;
			} else {
				// watch envelopes: cash and uncategorised, budget 0
				pace = ratio(sp, plan);
				if (env === "other") {
					const share = ratio(sp, consumption);
					status = share > 0.1 ? "alert" : share > 0.03 ? "watch" : "good";
				} else status = sp > plan ? "watch" : "good";
			}
			// without a bank the month is only partly written: it heads for its plan, at the least
			if (c.written && d.isCurrent && def.kind !== "provision")
				projected = Math.max(projected, plan);
			return {
				envelope: env,
				label: def.label,
				kind: def.kind,
				planCents: plan,
				spentCents: sp,
				availableCents: available,
				leftCents: available - sp,
				movedCents: moves.get(env) ?? 0,
				progress,
				pace,
				projectedCents: projected,
				status,
				note,
				coverFrom: null,
				...(env === "groceries" && hasMealVouchers(c, m)
					? {
							mealVouchers: {
								planCents: mealVouchersFor(c, m),
								spentCents: mealVouchersSpent(c, m),
							},
						}
					: {}),
			};
		});
		return rows;
	});
}

/** The cover plan of month `m` under a move context (see coverPlan), once per snapshot. */
export function coverOf(
	c: Ctx,
	m: BudgetMonth,
	ctx: MoveContext = {},
): CoverPlan {
	return c.cached(`coverplan:${m.key}:${ctxKey(ctx)}`, () =>
		coverPlan(plainStatuses(c, m), ctx),
	);
}

/** What the balances they told show and no line says: money out, or in when it is below zero. */
export const notWrittenIn = (c: Ctx, m: BudgetMonth): Cents =>
	c.ledger
		.month(m)
		.entries.reduce((t, e) => t + (e.notWritten ? e.spend - e.income : 0), 0);

/** What the month spent against its plan, all envelopes together: the total Month shows. */
export function monthTotal(c: Ctx, m: BudgetMonth) {
	const envs = envelopeStatuses(c, m);
	const planned = envs.reduce((t, e) => t + e.planCents, 0);
	const spent =
		envs.reduce((t, e) => t + e.spentCents, 0) +
		Math.max(0, notWrittenIn(c, m));
	return { planned, spent, over: Math.max(0, spent - planned) };
}

/** The month's envelopes with their cover notes, the move rule read without a move context (a month that
 * is not short). The Month view reads envelopeStatusesFor with the month's context. */
export function envelopeStatuses(c: Ctx, m: BudgetMonth): EnvelopeStatus[] {
	return envelopeStatusesFor(c, m, {});
}

/**
 * The month's envelopes with their cover notes under the move context `ctx`. A past month says what
 * Unexpected covered (coverageFor). This month and later: each flexible overrun names the donor coverPlan
 * gives it (coverFrom) and how much of it that donor can cover, the donor lists what it covers, and no
 * donor is promised more than it has free. While the month is short and no donor may give, the overrun
 * waits for payday (coverFrom null).
 */
export function envelopeStatusesFor(
	c: Ctx,
	m: BudgetMonth,
	ctx: MoveContext,
): EnvelopeStatus[] {
	return c.cached(`env:${m.key}:${ctxKey(ctx)}`, () => {
		const d = days(c, m);
		const rows = plainStatuses(c, m).map((r) => ({ ...r }));
		const covers = new Map<EnvelopeId, string[]>();
		const coverNote = (by: EnvelopeId, text: string) =>
			covers.set(by, [...(covers.get(by) ?? []), text]);
		if (d.isPast)
			for (const x of coverageFor(c, m)) {
				const row = rows.find((r) => r.envelope === x.envelope);
				if (!row) continue;
				const label = ENVELOPE_BY_ID[x.by].label;
				const over =
					row.spentCents -
					(row.kind === "provision" ? row.availableCents : row.planCents);
				const fully = x.cents >= over;
				if (fully) row.status = "info";
				row.note = fully
					? `Covered by ${label} (${c.say.brief(x.cents)})`
					: `${c.say.brief(x.cents)} of the ${c.say.brief(over)} over covered by ${label}`;
				row.coverFrom = x.by;
				coverNote(
					x.by,
					`${c.say.brief(x.cents)} of ${ENVELOPE_BY_ID[x.envelope].label}`,
				);
			}
		else
			for (const [env, x] of coverOf(c, m, ctx).rows) {
				const row = rows.find((r) => r.envelope === env);
				if (!row) continue;
				if (!x.by) {
					// nothing may give while the month is short: said with its real reason, never a donor the
					// move rule refuses
					if (ctx.short) {
						// the figure beside it says how much is over: the note says why it waits
						const reason = noDonorReason(c.say, env, ctx, coverOf(c, m, ctx));
						row.note = SHORT_REASON.test(reason)
							? `While the month is short, money left in other envelopes goes to the shortfall. Moves come back after ${c.turn}.`
							: `Waits for ${c.turn}: ${reason}.`;
					}
					continue;
				}
				// with its cents: a promise never rounds above what the donor has free
				const label = ENVELOPE_BY_ID[x.by].label;
				row.note =
					x.cents >= x.over
						? `${label} can cover the ${c.say.exactMoney(x.over)} over`
						: `${label} can cover ${c.say.exactMoney(x.cents)} of the ${c.say.money(x.over)} over`;
				row.coverFrom = x.by;
				coverNote(x.by, `${c.say.exactMoney(x.cents)} of ${row.label}`);
			}
		for (const [id, parts] of covers) {
			const by = rows.find((r) => r.envelope === id);
			if (by)
				by.note = `${d.isPast ? "Covered" : "Can cover"} ${parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`}`;
		}
		return rows;
	});
}

/** Essential spending per month: plan, then the real average of the last 3 months with a salary. */
export function essentialMonthly(c: Ctx): Cents {
	return c.cached("essential", () => {
		const done = c.cal
			.before(c.current.key, 6)
			.filter((m) => m.payday && m.end < c.s.today)
			.slice(0, 3);
		if (done.length === 3) {
			const avg =
				done.reduce(
					(t, m) => t + ESSENTIAL.reduce((u, e) => u + envSpent(c, m, e), 0),
					0,
				) / 3;
			if (avg > 0) return Math.round(avg);
		}
		return ESSENTIAL.reduce((t, e) => t + planLine(c, c.current, e), 0);
	});
}

export function emergencyMonths(c: Ctx, day = c.s.today): number {
	return ratio(c.balances.emergency(day), essentialMonthly(c));
}
