// The pure part of Progress' charts: what a day's bar shows (kcal or protein, against which target),
// how it is drawn, when the weight has a trend to show, the date ticks under a chart and the keyboard
// steps through the bars. Kept apart from the SVG for the tests.

import type { Day, DayPoint, ProgressView } from "#/food/contract";
import {
	type FoodFormat,
	rateWords,
	TARGET_CHECK,
	type TargetCheckInputs,
	TREND,
	weighInSlope,
} from "#/food/engine";

export type BarMetric = "kcal" | "protein";

/** The value and the target of a day for the metric shown. */
export function barValue(
	p: DayPoint,
	metric: BarMetric,
): { value: number; target: number | null } {
	if (metric === "kcal") return { value: p.kcal, target: p.targetKcal };
	// the protein target in effect that day
	return { value: p.protein, target: p.targetProtein };
}

/** Whether today counts in averages: the point's own flag (DayView's countsInAverages rule, filled by
 *  progressView: today counts once marked by hand). */
export function todayCounts(p: DayPoint | undefined): boolean {
	return p?.countsInAverages ?? false;
}

/** How a day's bar is drawn: a dot when nothing was logged, today outlined while it does not count
 *  yet (once it counts it is a logged day like the others), else by status. */
export function barKind(
	p: DayPoint,
	today: string,
	todayCounted = false,
): "future" | "missing" | "today" | "complete" | "partial" {
	if (p.day > today) return "future";
	if (p.day === today) return todayCounted ? "complete" : "today";
	if (p.status === "empty") return "missing";
	return p.status === "complete" ? "complete" : "partial";
}

/** The trend to show, or null: never from fewer than 5 weigh-ins in the range (one weigh-in alone is
 *  never a trend). */
export function shownTrend(w: ProgressView["weight"]): number | null {
	return w.trendKg !== null && w.weighIns >= TREND.minWeighIns
		? w.trendKg
		: null;
}

/** The weight ranges: 4 weeks, 12 weeks, 1 year (read from the 365 day view). */
export type WeightRange = "28" | "84" | "365";
export const WEIGHT_RANGES: { value: WeightRange; label: string }[] = [
	{ value: "28", label: "4 weeks" },
	{ value: "84", label: "12 weeks" },
	{ value: "365", label: "1 year" },
];

/** Days of slack at the start of the year view: a first weigh-in later than this means their weigh-ins
 *  are younger than a year, so the long range shows them all and is called "All". */
const ALL_SLACK = 14;

const firstWeighIn = (points: readonly DayPoint[]) =>
	points.findIndex((p) => p.weightKg !== null);

/** The ranges as offered for this 365 day view, never one longer than their weigh-ins ("All"
 *  never shows less than "12 weeks"): weighed for 4 weeks or less, 4 weeks alone; up to 12 weeks,
 *  4 weeks and All (from the first weigh-in); longer, the three, the long one "All" while their first
 *  weigh-in is younger than a year. No weigh-in at all: the three (nothing to measure yet). */
export function weightRanges(
	year: readonly DayPoint[],
): { value: WeightRange; label: string }[] {
	const days = year.slice(-365);
	const first = firstWeighIn(days);
	if (first < 0) return WEIGHT_RANGES;
	const span = days.length - first;
	const [four, twelve, long] = WEIGHT_RANGES;
	if (span <= 28) return [four];
	if (span <= 84) return [four, { ...long, label: "All" }];
	return [four, twelve, first > ALL_SLACK ? { ...long, label: "All" } : long];
}

/** The range actually shown: the one picked, or, once it is no longer offered (their weigh-ins are
 *  shorter), the longest one offered. */
export function shownRange(
	picked: WeightRange,
	offered: readonly { value: WeightRange }[],
): WeightRange {
	if (offered.some((r) => r.value === picked)) return picked;
	return offered.at(-1)?.value ?? "28";
}

/** The last `range` days of a longer view. The long range starts at the first weigh-in in it, so a
 *  few weeks of data never sit as a sliver at the right of an empty year. */
export function weightPoints(points: DayPoint[], range: WeightRange) {
	const last = points.slice(-Number(range));
	if (range !== "365") return last;
	const first = firstWeighIn(last);
	return first > 0 ? last.slice(first) : last;
}

const dayGap = (a: Day, b: Day) =>
	Math.round(
		(Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000,
	);

/**
 * The year view cut to a weight range, as weightRangeLine reads it: the long range is the
 * engine's own 365 day view; 12 weeks is its last 84 days, with the change over them from the same
 * fit the engine uses (rangeChange: the weigh-ins' slope × their span, from 3 weigh-ins over a week,
 * only while a trend shows). 4 weeks: null, the 21 day rate says it.
 */
export function rangeView(
	year: ProgressView,
	range: WeightRange,
): Pick<ProgressView, "range" | "points" | "weight"> | null {
	if (range === "28") return null;
	if (range === "365") return year;
	const points = year.points.slice(-Number(range));
	const inRange = points.flatMap((p) =>
		p.weightKg === null ? [] : [[p.day, p.weightKg] as const],
	);
	const first = inRange[0];
	const last = inRange[inRange.length - 1];
	let changeKg: number | null = null;
	if (
		shownTrend(year.weight) !== null &&
		first &&
		last &&
		inRange.length >= TREND.minRateWeighIns &&
		dayGap(first[0], last[0]) + 1 >= TREND.minRateSpanDays
	) {
		const s = weighInSlope(inRange);
		changeKg = s === null ? null : s * dayGap(first[0], last[0]);
	}
	return {
		range: {
			from: points[0]?.day ?? year.range.from,
			to: year.range.to,
			days: points.length,
		},
		points,
		weight: { ...year.weight, changeKg },
	};
}

/** The target the bars' legend names: the latest one, and the day it started when it changed inside
 *  the window ("Target 1,900 kcal from 21 Nov"). Days with no target are skipped. */
export function legendTarget(
	points: readonly DayPoint[],
	metric: BarMetric,
): { target: number; since: Day | null } | null {
	let i = points.length - 1;
	while (i >= 0 && barValue(points[i], metric).target === null) i--;
	if (i < 0) return null;
	const target = barValue(points[i], metric).target as number;
	// back over the days on this target (days with no target in between belong to it too)
	let start = i;
	while (start > 0) {
		const before = barValue(points[start - 1], metric).target;
		if (before !== null && before !== target) break;
		start--;
	}
	// the same target over the whole window: no date to give
	if (start === 0) return { target, since: null };
	// the first day of the current target that has one
	let since = start;
	while (barValue(points[since], metric).target === null) since++;
	return { target, since: points[since].day };
}

const utc = (day: Day) => new Date(`${day}T12:00:00Z`);
const MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
];

/**
 * A few date ticks under a chart (about four, never crowded at 360 px), counted back from the most
 * recent so the latest is always labelled: every start of a week up to 5 weeks ("17 Nov"), every
 * third one up to 15 weeks, else the first of every third month ("Sep", "Jan 2026" for a January).
 */
export function dateTicks(
	{ fmtDay }: FoodFormat,
	days: Day[],
	/** the day their week starts on: 0 Sunday, 1 Monday */
	startsOn = 1,
): { index: number; label: string }[] {
	const n = days.length;
	const out: { index: number; label: string }[] = [];
	if (n <= 105) {
		const step = n <= 35 ? 1 : 3;
		let k = 0;
		for (let i = n - 1; i >= 0; i--) {
			const d = utc(days[i]);
			if (d.getUTCDay() !== startsOn) continue;
			if (k++ % step === 0)
				out.push({
					index: i,
					label: fmtDay(days[i]),
				});
		}
	} else {
		let k = 0;
		for (let i = n - 1; i >= 0; i--) {
			const d = utc(days[i]);
			if (d.getUTCDate() !== 1) continue;
			if (k++ % 3 === 0) {
				const m = d.getUTCMonth();
				out.push({
					index: i,
					label: m === 0 ? `Jan ${d.getUTCFullYear()}` : MONTHS[m],
				});
			}
		}
	}
	return out.reverse();
}

/** The bar a key moves to, among the days up to today (future days cannot be picked): ←/→ one day,
 *  Home and End the ends. null when the key is not one of those. */
export function stepBar(
	key: string,
	from: number,
	last: number,
): number | null {
	if (last < 0) return null;
	const at = Math.min(Math.max(from, 0), last);
	switch (key) {
		case "ArrowLeft":
			return Math.max(0, at - 1);
		case "ArrowRight":
			return Math.min(last, at + 1);
		case "Home":
			return 0;
		case "End":
			return last;
		default:
			return null;
	}
}

/** The inputs of "Is my target right?" in one line under its verdict: "From 2,140 kcal a day on 18
 *  complete days · weight down 0.3 kg a week, goal down 0.3". The rate in words: "weight stable", never
 *  "0.0 kg/week".
 *  Parts with no value are left out; null when none is left. */
export function targetInputsLine(
	format: FoodFormat,
	i: TargetCheckInputs | null,
): string | null {
	if (!i) return null;
	const parts: string[] = [];
	if (i.intakeKcal !== null)
		parts.push(
			`From ${format.fmtKcal(i.intakeKcal)} a day on ${i.completeDays} complete ${i.completeDays === 1 ? "day" : "days"}`,
		);
	const rate = rateWords(format, i.ratePerWeek);
	if (rate !== null) {
		const g = i.goalRatePerWeek;
		const goal =
			g === null
				? ""
				: Math.abs(g) < 0.05
					? ", goal stable"
					: `, goal ${g < 0 ? "down" : "up"} ${format.fmtWeight(Math.abs(g))}`;
		parts.push(`weight ${rate}${goal}`);
	}
	return parts.length ? parts.join(" · ") : null;
}

/** What "Is my target right?" has so far, under its "not ready" message: "9 of 21 days complete · 3
 *  weigh-ins", over the check's last 21 days, so they see what is missing. null without any data
 *  (no complete day, no weigh-in). */
export function targetGapsLine(
	i: TargetCheckInputs | null,
	points: DayPoint[],
	/** the "not ready" message shown above: a fact it already says is not repeated */
	message = "",
): string | null {
	if (!i) return null;
	const window = points.slice(-TARGET_CHECK.windowDays);
	const weighIns = window.filter((p) => p.weightKg !== null).length;
	// nothing yet: the message's "(0 so far)" says it
	if (i.completeDays === 0 && weighIns === 0) return null;
	const parts = [
		/days complete/.test(message)
			? null
			: `${i.completeDays} of ${TARGET_CHECK.windowDays} days complete`,
		/weigh-in/.test(message)
			? null
			: `${weighIns} ${weighIns === 1 ? "weigh-in" : "weigh-ins"}`,
	].filter((p): p is string => p !== null);
	return parts.length ? parts.join(" · ") : null;
}

/** The verdict as shown: in Track only no number to eat, so "Losing slower than
 *  planned. Eating ~1,750 kcal would match your goal" keeps its first sentence. */
export function verdictText(message: string, trackOnly: boolean): string {
	if (!trackOnly) return message;
	const at = message.search(/(^|\.\s+)Eating\b/);
	if (at < 0) return message;
	return at === 0 ? "" : `${message.slice(0, at)}.`;
}
