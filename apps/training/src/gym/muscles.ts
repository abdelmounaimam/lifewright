// Strength by muscle (the body map of the Lifts tab): how each muscle's lifts moved over the last 4
// weeks, scored against the person's own past, not against strength standards. Pure: everything comes
// from the arguments (the lift summaries and today as YYYY-MM-DD), so it runs under `node --test`.
//
// The rule:
// - A lift's value on a date d: the best estimated 1-rep max (seconds for a hold) of its latest
//   session that has one, is not a deload, and falls in the 4 weeks up to d (date <= d and
//   date > d - 28 days). None: the lift was not trained lately, it has no value.
// - A lift's 4-week change: its value today against its value 4 weeks ago. A lift newer than that
//   is compared to its first session instead, when that is another session than today's value. No
//   value today, or nothing to compare to: no change.
// - A lift counts for every muscle the plan tags it with, weighted by its planned hard sets.
// - A muscle's change: the weighted geometric mean of (1 + change) over its lifts that have one,
//   minus 1. The tone follows the change rounded to a whole percent (above 0 up, below 0 down, 0
//   flat; no change at all: none), so the number shown and its colour never disagree.
// - A muscle's weekly index (the card's chart): one point a week over the last 8 weeks. From one
//   week to the next, the lifts with a value on both dates give the step (their weighted geometric
//   mean ratio; none: the index holds). It starts at 1 on the first week any of its lifts has a value.

import { addDays, type ExerciseSummary, type Session } from "./logic";
import { type Muscle, MUSCLE_LABEL } from "./program";

/** The window of a change and of a lift's "trained lately", in days. */
export const WINDOW_DAYS = 28;
/** How many weeks back the weekly index starts. */
export const INDEX_WEEKS = 8;

export type Tone = "up" | "flat" | "down" | "none";

export type MuscleLift = {
	summary: ExerciseSummary;
	/** the lift's own 4-week change (0.06 is +6%), null when it has none */
	change: number | null;
	/** its weight in the muscle's mean: the planned hard sets */
	weight: number;
};

export type MuscleTrend = {
	muscle: Muscle;
	/** the 4-week change of the muscle (0.06 is +6%), null when none of its lifts has one */
	change: number | null;
	/** the change rounded to a whole percent: the number shown */
	percent: number | null;
	tone: Tone;
	/** the weekly index, oldest first, starting at 1 */
	weeks: { date: string; index: number }[];
	/** the plan in use has a lift for it, trained already or not */
	planned: boolean;
	/** the muscle's lifts that have at least one session */
	lifts: MuscleLift[];
};

const counts = (s: Session) => s.best != null && !s.deload;

/** The session that gives a lift its value on `d`: the latest counted one in the 4 weeks up to `d`. */
function sessionOn(sessions: Session[], d: string): Session | null {
	const from = addDays(d, -WINDOW_DAYS);
	for (let i = sessions.length - 1; i >= 0; i--) {
		const s = sessions[i];
		if (s.date > d || !counts(s)) continue;
		return s.date > from ? s : null;
	}
	return null;
}

/** A lift's value on `d` (its best estimated 1-rep max then), null when not trained lately. */
export function valueOn(sessions: Session[], d: string): number | null {
	return sessionOn(sessions, d)?.best ?? null;
}

/** A lift's change over the 4 weeks up to `today`, null when there is nothing to compare. */
export function liftChange(sessions: Session[], today: string): number | null {
	const now = sessionOn(sessions, today);
	if (now?.best == null) return null;
	let base = valueOn(sessions, addDays(today, -WINDOW_DAYS));
	if (base == null) {
		// newer than 4 weeks: its first session is the base, if it is not today's value itself
		const first = sessions.find((s) => counts(s) && s.date <= today);
		if (!first || first === now) return null;
		base = first.best;
	}
	if (base == null || base <= 0) return null;
	return now.best / base - 1;
}

/** Weighted geometric mean of ratios, null when there is no weight. */
function geoMean(items: { ratio: number; weight: number }[]): number | null {
	let sum = 0;
	let total = 0;
	for (const { ratio, weight } of items) {
		if (weight <= 0 || ratio <= 0) continue;
		sum += weight * Math.log(ratio);
		total += weight;
	}
	return total > 0 ? Math.exp(sum / total) : null;
}

export function toneOf(percent: number | null): Tone {
	if (percent == null) return "none";
	return percent > 0 ? "up" : percent < 0 ? "down" : "flat";
}

function weeklyIndex(lifts: MuscleLift[], today: string) {
	const dates = Array.from({ length: INDEX_WEEKS + 1 }, (_, i) =>
		addDays(today, -7 * (INDEX_WEEKS - i)),
	);
	const values = lifts.map((l) =>
		dates.map((d) => valueOn(l.summary.sessions, d)),
	);
	const out: { date: string; index: number }[] = [];
	let index = 1;
	dates.forEach((date, k) => {
		if (!out.length) {
			if (values.some((v) => v[k] != null)) out.push({ date, index });
			return;
		}
		const step = geoMean(
			lifts.flatMap((l, i) => {
				const before = values[i][k - 1];
				const now = values[i][k];
				return before != null && now != null
					? [{ ratio: now / before, weight: l.weight }]
					: [];
			}),
		);
		index *= step ?? 1;
		out.push({ date, index });
	});
	return out;
}

/** One trend per muscle, in the order of MUSCLE_LABEL. */
export function muscleTrends(
	list: ExerciseSummary[],
	today: string,
): MuscleTrend[] {
	const withChange = list.map((summary) => ({
		summary,
		change: liftChange(summary.sessions, today),
		weight: summary.ex.sets,
	}));
	return (Object.keys(MUSCLE_LABEL) as Muscle[]).map((muscle) => {
		const lifts = withChange
			.filter(
				(l) =>
					l.summary.ex.muscles.includes(muscle) && l.summary.sessions.length,
			)
			.sort(
				(a, b) =>
					Number(b.summary.inPlan) - Number(a.summary.inPlan) ||
					b.weight - a.weight ||
					a.summary.name.localeCompare(b.summary.name),
			);
		const mean = geoMean(
			lifts.flatMap((l) =>
				l.change == null ? [] : [{ ratio: 1 + l.change, weight: l.weight }],
			),
		);
		const change = mean == null ? null : mean - 1;
		const percent = change == null ? null : Math.round(change * 100) || 0;
		return {
			muscle,
			change,
			percent,
			tone: toneOf(percent),
			weeks: weeklyIndex(lifts, today),
			planned: list.some((x) => x.inPlan && x.ex.muscles.includes(muscle)),
			lifts,
		};
	});
}
