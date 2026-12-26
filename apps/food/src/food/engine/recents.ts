// Recents and frequents, from usage events (one per logged entry of a food; quick adds excluded).
// The data layer passes the entries of the last 60 days (enough for both lists).
// Recents: score = sum over uses of exp(−age in days / 14), a use at the
// asked meal counting twice. A line logged as part of a saved meal (batch) counts half and never
// twice, so recents stay filled after weeks of saved meals while foods picked directly lead.
// Frequents: most uses over 60 days. Saved meals rank with the same idea (rankSavedMeals).

import type { Entry, Iso, LastUse, Meal } from "../contract";

/** One logged entry of a food. Entries with foodId null (quick adds) are skipped. */
export type Usage = Pick<
	Entry,
	"foodId" | "meal" | "quantity" | "unit" | "servingId" | "createdAt"
> & {
	/** The line came from logging a saved meal: weight RECENTS.batchWeight, no same meal bonus. */
	batch?: boolean;
};

export interface RankedFood {
	foodId: string;
	/** Last use within the window; count = uses within the window. */
	lastUse: LastUse;
	/** Uses at the asked meal within the window (0 for frequents). */
	mealUses: number;
	/** Recents: the decayed score; frequents: the use count. */
	score: number;
}

const DAY_MS = 86_400_000;
export const RECENTS = {
	windowDays: 60,
	decayDays: 14, // τ in exp(−age / τ)
	sameMealWeight: 2,
	/** A saved meal's line counts this much of a direct pick (and never at the same meal weight). */
	batchWeight: 0.5,
	limit: 10,
} as const;
export const FREQUENTS = { windowDays: 60, limit: 20 } as const;

interface Acc {
	foodId: string;
	last: Usage;
	lastMs: number;
	count: number;
	mealUses: number;
	score: number;
}

function collect(
	usages: readonly Usage[],
	now: number,
	windowDays: number,
	meal: Meal | null,
): Acc[] {
	const since = now - windowDays * DAY_MS;
	const by = new Map<string, Acc>();
	for (const u of usages) {
		if (u.foodId === null) continue;
		const ms = Date.parse(u.createdAt);
		if (!Number.isFinite(ms) || ms < since) continue;
		let a = by.get(u.foodId);
		if (!a) {
			a = {
				foodId: u.foodId,
				last: u,
				lastMs: ms,
				count: 0,
				mealUses: 0,
				score: 0,
			};
			by.set(u.foodId, a);
		}
		a.count++;
		const batch = u.batch === true;
		const atMeal = meal !== null && u.meal === meal && !batch;
		if (atMeal) a.mealUses++;
		const age = Math.max(0, now - ms) / DAY_MS;
		a.score +=
			Math.exp(-age / RECENTS.decayDays) *
			(batch ? RECENTS.batchWeight : atMeal ? RECENTS.sameMealWeight : 1);
		if (ms > a.lastMs) {
			a.last = u;
			a.lastMs = ms;
		}
	}
	return [...by.values()];
}

const toRanked = (a: Acc, score: number): RankedFood => ({
	foodId: a.foodId,
	lastUse: {
		quantity: a.last.quantity,
		unit: a.last.unit,
		servingId: a.last.servingId,
		at: a.last.createdAt,
		count: a.count,
	},
	mealUses: a.mealUses,
	score,
});

const byId = (a: Acc, b: Acc) =>
	a.foodId < b.foodId ? -1 : a.foodId > b.foodId ? 1 : 0;

/** Recents for a meal: decayed score, then most recent use, then id (a stable order). */
export function rankRecents(
	usages: readonly Usage[],
	meal: Meal,
	now: Date,
	limit: number = RECENTS.limit,
): RankedFood[] {
	return collect(usages, now.getTime(), RECENTS.windowDays, meal)
		.sort((a, b) => b.score - a.score || b.lastMs - a.lastMs || byId(a, b))
		.slice(0, limit)
		.map((a) => toRanked(a, a.score));
}

/** What rankSavedMeals reads of a saved meal (SavedMealView has it: uses over the last 30 days). */
export interface SavedMealUse {
	id: string;
	uses: number;
	usesByMeal: Partial<Record<Meal, number>>;
	lastUsedAt: Iso | null;
	defaultMeal?: Meal | null;
}

/**
 * Saved meals for a meal, like recents from aggregated counts. Two tiers: first the meals used at this
 * meal or made for it (defaultMeal), then the others; within a tier
 *   score = (uses at this meal + 0.25 × uses elsewhere) × exp(−days since last use / 14)
 * so a porridge eaten every morning never tops the dinner list. Ties keep the given order.
 */
export function rankSavedMeals<T extends SavedMealUse>(
	meals: readonly T[],
	meal: Meal,
	now: Date,
): T[] {
	const t = now.getTime();
	const score = (m: T): number => {
		const ms = m.lastUsedAt === null ? Number.NaN : Date.parse(m.lastUsedAt);
		if (!Number.isFinite(ms) || m.uses <= 0) return 0;
		const age = Math.max(0, t - ms) / DAY_MS;
		const atMeal = Math.min(m.usesByMeal[meal] ?? 0, m.uses);
		return (
			(atMeal + 0.25 * (m.uses - atMeal)) * Math.exp(-age / RECENTS.decayDays)
		);
	};
	const tier = (m: T) =>
		(m.usesByMeal[meal] ?? 0) > 0 || m.defaultMeal === meal ? 0 : 1;
	return meals
		.map((m, i) => ({ m, i, s: score(m), t: tier(m) }))
		.sort((a, b) => a.t - b.t || b.s - a.s || a.i - b.i)
		.map((x) => x.m);
}

/** Foods used most in the last 60 days, then most recent use, then id. */
export function frequentFoods(
	usages: readonly Usage[],
	now: Date,
	limit: number = FREQUENTS.limit,
): RankedFood[] {
	return collect(usages, now.getTime(), FREQUENTS.windowDays, null)
		.sort((a, b) => b.count - a.count || b.lastMs - a.lastMs || byId(a, b))
		.slice(0, limit)
		.map((a) => toRanked(a, a.count));
}
