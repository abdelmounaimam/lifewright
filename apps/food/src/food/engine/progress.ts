// The progress view over a range of days: daily points with their status,
// averages over complete days, protein per kg, data quality signals, the weight trend and the
// "Is my target right?" estimate.

import { addDays, daysBetween } from "@lifewright/app/dates";

import type {
	Day,
	DayPoint,
	Entry,
	ProgressView,
	Settings,
	TargetCheck,
	TargetVersion,
	WeightEntry,
} from "../contract";
import { countsInAverages, dayStatus } from "./day";
import type { FoodFormat } from "./format";
import { dayRange } from "./meal";
import { targetsFor } from "./targets";

/** Averages need this many complete days. An average under this share of the target (or, without a
 * target, under this many kcal) is probably missing entries: said as a question about the log. */
export const AVERAGES = {
	minCompleteDays: 4,
	lowAverageShare: 0.6,
	lowAverageKcal: 1200,
} as const;

/** Protein per kg of trend weight over the last 7 days of the range. */
export const PROTEIN_PER_KG = { days: 7, low: 1.6 } as const;

/** The trend: an exponential moving average (The Hacker's Diet), 10 % per day, for the trend line and the
 * "Trend" figure only. The weekly rate, the change over the range (weight.changeKg) and the slope
 * of the target check come from least squares fits of the raw weigh-ins instead: the EMA lags about 9 days on a
 * slope, so its change over the first weeks covers only ~60 % of the real one. */
export const TREND = {
	alpha: 0.1,
	/** The trend starts at the mean of the first weigh-ins. */
	initWeighIns: 3,
	/** The weekly rate is the least squares slope of the raw weigh-ins over this many days. */
	rateDays: 21,
	/** Fewer weigh-ins than this (up to the end of the range): no trend and no rate. */
	minWeighIns: 5,
	/** The rate needs this many weigh-ins in its window... */
	minRateWeighIns: 3,
	/** ...spread over at least this many days (first to last weigh-in, inclusive). */
	minRateSpanDays: 7,
} as const;

/** The target check: an energy balance estimate. */
export const TARGET_CHECK = {
	windowDays: 21,
	minDays: 14,
	minCompleteShare: 0.7,
	minWeighIns: 8,
	minWeighInsPerWeek: 2,
	kcalPerKg: 7700,
	roundTo: 50,
	/** The smallest ± shown, in kcal; noisier weigh-ins widen it (1.96 standard errors of the slope). */
	uncertaintyKcal: 150,
	/** z for a 95 % band. */
	z95: 1.96,
	/** One target change per this many days: no new proposal while a change is more recent. */
	daysBetweenChanges: 14,
	/** |rate - goal rate| within this (kg/week): on pace. */
	paceToleranceKg: 0.15,
	/** Maintaining: |rate| within this (kg/week) is stable. */
	stableToleranceKg: 0.1,
} as const;

export const MESSAGES = {
	notEnoughDays: "Not enough logged days for a weekly average",
	lowAverage: "Low average, check for missing entries",
	lowProtein: ({ fmtGPerKg }: FoodFormat) =>
		`Protein under ${fmtGPerKg(PROTEIN_PER_KG.low)} this week`,
	fewWeighIns: "Add a few more weigh-ins to see a trend",
	/** Generic not ready (a view made elsewhere); the engine says the first unmet condition instead
	 * (notReadyMessage). */
	targetNotReady: "Need 14 days of logs and 8 weigh-ins for an estimate",
	targetChangedRecently: "Target changed recently. Check again after 14 days.",
	onPace: "On pace for your goal",
	tooEarly: "Too early to tell. Keep weighing in.",
	stable: "Weight stable",
} as const;

// ------------------------------------------------------------------------------------ weight trend

/** One weigh-in per day (the last one given wins), up to `to`, oldest first. */
function weighInsUpTo(
	weights: readonly Pick<WeightEntry, "day" | "kg">[],
	to: Day,
): [Day, number][] {
	const byDay = new Map<Day, number>();
	for (const w of weights) if (w.day <= to) byDay.set(w.day, w.kg);
	return [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

/**
 * The trend on every day from the first weigh-in to `to` (weights after `to` are ignored).
 * It starts at the mean of the first three weigh-ins; each later weigh-in w, Δ days after the one
 * before, moves it by α_eff = 1 − (1 − α)^Δ toward w; between weigh-ins it is carried unchanged.
 */
export function weightTrend(
	weights: readonly Pick<WeightEntry, "day" | "kg">[],
	to: Day,
): Map<Day, number> {
	const list = weighInsUpTo(weights, to);
	const trend = new Map<Day, number>();
	const first = list[0];
	if (first === undefined) return trend;
	const init = list.slice(0, TREND.initWeighIns);
	let t = init.reduce((a, [, kg]) => a + kg, 0) / init.length;
	let prev = first[0];
	const byDay = new Map(list);
	for (const d of dayRange(first[0], to)) {
		const kg = byDay.get(d);
		if (kg !== undefined && d !== first[0]) {
			const alphaEff = 1 - (1 - TREND.alpha) ** daysBetween(prev, d);
			t += alphaEff * (kg - t);
			prev = d;
		}
		trend.set(d, t);
	}
	return trend;
}

/** Least squares slope of y over x (per unit of x), null with fewer than 2 distinct x. */
export function slope(points: readonly [number, number][]): number | null {
	return slopeFit(points)?.slope ?? null;
}

/**
 * Least squares fit of y over x: the slope and its standard error, from the residuals:
 *   se = √( Σ residual² ÷ (n − 2) ÷ Σ (x − mean x)² )
 * se is null with fewer than 3 points (no degree of freedom left). Null with fewer than 2 distinct x.
 */
export function slopeFit(
	points: readonly [number, number][],
): { slope: number; se: number | null } | null {
	const n = points.length;
	if (n < 2) return null;
	let sx = 0;
	let sy = 0;
	for (const [x, y] of points) {
		sx += x;
		sy += y;
	}
	const mx = sx / n;
	const my = sy / n;
	let num = 0;
	let den = 0;
	for (const [x, y] of points) {
		num += (x - mx) * (y - my);
		den += (x - mx) ** 2;
	}
	if (den === 0) return null;
	const b = num / den;
	if (n < 3) return { slope: b, se: null };
	let ss = 0;
	for (const [x, y] of points) ss += (y - my - b * (x - mx)) ** 2;
	return { slope: b, se: Math.sqrt(ss / (n - 2) / den) };
}

/** Least squares slope of raw weigh-ins in kg per day (x = calendar days), null with fewer than 2. */
export function weighInSlope(
	weighIns: readonly (readonly [Day, number])[],
): number | null {
	return weighInFit(weighIns)?.slope ?? null;
}

/** slopeFit of raw weigh-ins, x in calendar days: kg per day and its standard error. */
export function weighInFit(
	weighIns: readonly (readonly [Day, number])[],
): { slope: number; se: number | null } | null {
	const first = weighIns[0];
	if (first === undefined) return null;
	return slopeFit(weighIns.map(([d, kg]) => [daysBetween(first[0], d), kg]));
}

/**
 * The weekly rate: least squares slope of the raw weigh-ins of the last 21 days × 7 (the EMA only
 * draws the trend: its lag would understate the rate for weeks). Needs 5 weigh-ins up to `to`, and 3
 * in the 21 days spread over at least 7 days.
 */
export function weeklyRate(
	weights: readonly Pick<WeightEntry, "day" | "kg">[],
	to: Day,
): number | null {
	const list = weighInsUpTo(weights, to);
	if (list.length < TREND.minWeighIns) return null;
	const windowStart = addDays(to, -(TREND.rateDays - 1));
	const inWindow = list.filter(([d]) => d >= windowStart);
	const first = inWindow[0];
	const last = inWindow[inWindow.length - 1];
	if (first === undefined || last === undefined) return null;
	if (inWindow.length < TREND.minRateWeighIns) return null;
	if (daysBetween(first[0], last[0]) + 1 < TREND.minRateSpanDays) return null;
	const s = weighInSlope(inWindow);
	return s === null ? null : s * 7;
}

/**
 * The weight change over the range: least squares slope of the raw weigh-ins of the range × the
 * days from its first to its last weigh-in (the same kind of fit as the rate, so a 28 day answer
 * does not say "down 0.6 kg" from the EMA next to "0.7 kg a week" from the fit). Needs 3 weigh-ins
 * in the range spread over a week; no extrapolation beyond them.
 */
export function rangeChange(
	inRange: readonly (readonly [Day, number])[],
): number | null {
	const first = inRange[0];
	const last = inRange[inRange.length - 1];
	if (first === undefined || last === undefined) return null;
	if (inRange.length < TREND.minRateWeighIns) return null;
	const span = daysBetween(first[0], last[0]);
	if (span + 1 < TREND.minRateSpanDays) return null;
	const s = weighInSlope(inRange);
	return s === null ? null : s * span;
}

// ------------------------------------------------------------------------------------- the view

export interface ProgressInput {
	from: Day;
	to: Day;
	/** Entries from min(from − 1, to − 20) to `to` (the target check needs 21 days; while today is
	 * unfinished, the averages' window starts the day before `from`); others are ignored. */
	entries: readonly Pick<Entry, "day" | "meal" | "nutrients">[];
	/** Every weigh-in up to `to`: the first ones start the trend; later ones are ignored. */
	weights: readonly Pick<WeightEntry, "day" | "kg">[];
	targetVersions: readonly TargetVersion[];
	/** Days marked complete by hand. */
	marked?: readonly Day[];
	/** The current day where they are. When `to` is today, today counts only once marked complete by
	 * hand: breakfast and lunch alone would look like a whole day by mid afternoon. */
	today?: Day;
	pace: Settings["pace"];
	/** Their first logged day or weigh-in, if the caller knows it: the target check's window never starts before it,
	 * whatever rows this view happened to read. Without it, the earliest row given is used. */
	firstDataDay?: Day;
	/** Settings.trackOnly, passed through to the view. */
	trackOnly?: boolean;
	/** How the sentences are written (formatFor). */
	format: FoodFormat;
}

interface DaySums {
	entries: Pick<Entry, "day" | "meal" | "nutrients">[];
	kcal: number;
	protein: number;
	carbs: number;
	fat: number;
}

export function progressView(input: ProgressInput): ProgressView {
	const { from, to, targetVersions } = input;
	const marked = new Set(input.marked ?? []);
	/** The DayView.countsInAverages rule, for a point. */
	const counts = (p: DayPoint): boolean =>
		countsInAverages({
			day: p.day,
			today: input.today,
			status: p.status,
			markedComplete: marked.has(p.day),
		});
	/** A point as it counts everywhere: complete only when it counts. */
	const counted = (p: DayPoint): DayPoint =>
		p.status === "complete" && !counts(p) ? { ...p, status: "partial" } : p;
	const sums = new Map<Day, DaySums>();
	for (const e of input.entries) {
		if (e.day > to) continue;
		let s = sums.get(e.day);
		if (!s) {
			s = { entries: [], kcal: 0, protein: 0, carbs: 0, fat: 0 };
			sums.set(e.day, s);
		}
		s.entries.push(e);
		s.kcal += e.nutrients.kcal;
		s.protein += e.nutrients.protein;
		s.carbs += e.nutrients.carbs;
		s.fat += e.nutrients.fat;
	}
	const trend = weightTrend(input.weights, to);
	const allWeighIns = weighInsUpTo(input.weights, to);
	const weighInOn = new Map(allWeighIns);
	/** Fewer than 5 weigh-ins never show a trend (points, weight card, summary, MCP). */
	const showTrend = allWeighIns.length >= TREND.minWeighIns;

	const point = (day: Day): DayPoint => {
		const s = sums.get(day);
		const dayTargets = targetsFor(day, targetVersions);
		const targetKcal = dayTargets.kcal;
		return {
			day,
			status: dayStatus({
				entries: s?.entries ?? [],
				targetKcal,
				markedComplete: marked.has(day),
			}),
			targetKcal,
			targetProtein: dayTargets.protein,
			kcal: s?.kcal ?? 0,
			protein: s?.protein ?? 0,
			carbs: s?.carbs ?? 0,
			fat: s?.fat ?? 0,
			weightKg: weighInOn.get(day) ?? null,
			trendKg: showTrend ? (trend.get(day) ?? null) : null,
		};
	};

	const points = dayRange(from, to)
		.map(point)
		.map((p) => ({ ...p, countsInAverages: counts(p) }));
	// An unfinished today never counts, so every window of days eaten then ends
	// yesterday: "6 of 7 days logged" means the last 7 days that can count, never 6 of a week whose
	// last day can only fail (someone who logs every day would read "6 of 7" all day). The points (the
	// charts) still end today.
	const shifted = input.today === to && !counts(point(to));
	const windowEnd = shifted ? addDays(to, -1) : to;
	const averagePoints = dayRange(shifted ? addDays(from, -1) : from, windowEnd)
		.map(point)
		.map(counted);
	const complete = averagePoints.filter((p) => p.status === "complete");
	const enough = complete.length >= AVERAGES.minCompleteDays;
	const avg = (list: DayPoint[], k: "kcal" | "protein" | "carbs" | "fat") =>
		list.reduce((a, p) => a + p[k], 0) / list.length;
	const average = enough
		? {
				kcal: avg(complete, "kcal"),
				protein: avg(complete, "protein"),
				carbs: avg(complete, "carbs"),
				fat: avg(complete, "fat"),
			}
		: { kcal: null, protein: null, carbs: null, fat: null };

	// weight: trendNow feeds the protein figure and the target check even below 5 weigh-ins; trendKg is what the view shows
	const trendNow = trend.get(to) ?? null;
	const trendKg = showTrend ? trendNow : null;
	const inRange = allWeighIns.filter(([d]) => d >= from);
	const changeKg = showTrend ? rangeChange(inRange) : null;
	const ratePerWeek = weeklyRate(input.weights, to);
	const latest = allWeighIns[allWeighIns.length - 1];

	// protein per kg over the last 7 days of the averages' window
	const lastWeek = averagePoints
		.slice(-PROTEIN_PER_KG.days)
		.filter((p) => p.status === "complete");
	const proteinPerKg =
		trendNow !== null &&
		trendNow > 0 &&
		lastWeek.length >= AVERAGES.minCompleteDays
			? avg(lastWeek, "protein") / trendNow
			: null;

	const signals: ProgressView["signals"] = [];
	const targetNow = targetsFor(to, targetVersions);
	const low =
		targetNow.kcal === null
			? AVERAGES.lowAverageKcal
			: AVERAGES.lowAverageShare * targetNow.kcal;
	if (average.kcal !== null && average.kcal < low)
		signals.push({ id: "low_average", message: MESSAGES.lowAverage });
	// someone who set no protein target did not ask to be told about it
	if (
		targetNow.protein !== null &&
		proteinPerKg !== null &&
		proteinPerKg < PROTEIN_PER_KG.low
	)
		signals.push({
			id: "low_protein",
			message: MESSAGES.lowProtein(input.format),
		});

	// The target check: the last 21 days that can count, starting no earlier than their first data. Like the
	// averages, it ends yesterday while today is unfinished (windowEnd): otherwise it would hold a day
	// that can only fail, and "15 of 21" would really mean 15 of 20 (today's morning weigh-in still
	// counts).
	const firstData =
		input.firstDataDay ??
		[
			...[...sums.keys()],
			...(allWeighIns[0] ? [allWeighIns[0][0]] : []),
		].sort()[0];
	const windowFrom = addDays(windowEnd, -(TARGET_CHECK.windowDays - 1));
	const windowStart =
		firstData !== undefined && firstData > windowFrom ? firstData : windowFrom;
	const windowPoints =
		windowStart <= windowEnd
			? dayRange(windowStart, windowEnd).map(point).map(counted)
			: [];
	const targetCheck = targetCheckOf({
		points: windowPoints,
		// the same weigh-ins as the weekly rate (the last 21 days up to `to`, today's morning weigh-in
		// included): one weekly rate on the screen and in the answer, never two. Only the intake
		// days end yesterday while today is unfinished.
		weighIns: allWeighIns.filter(
			([d]) =>
				d >= addDays(to, -(TREND.rateDays - 1)) &&
				(firstData === undefined || d >= firstData) &&
				d <= to,
		),
		trend,
		to,
		pace: input.pace,
		targetVersions,
		historyDays: firstData === undefined ? 0 : windowPoints.length,
		format: input.format,
	});

	const view: ProgressView = {
		range: { from, to, days: points.length },
		points,
		completeDays: complete.length,
		average,
		targets: targetNow,
		trackOnly: input.trackOnly ?? false,
		weight: {
			latestKg: latest?.[1] ?? null,
			trendKg,
			changeKg,
			ratePerWeek,
			weighIns: inRange.length,
		},
		proteinPerKg,
		signals,
		targetCheck,
		summary: "",
	};
	view.summary = progressSummary(input.format, view, allWeighIns.length);
	return view;
}

/**
 * The days the averages are over: the range, ending the day before while today is in it and does
 * not count yet (an unfinished today, not marked complete), as progressView computes them. `shifted`
 * says so ("Last 7 days to Fri 20 Nov").
 */
export function averageWindow(
	view: Pick<ProgressView, "range" | "points">,
	today: Day,
): { from: Day; to: Day; shifted: boolean } {
	const { from, to } = view.range;
	const last = view.points[view.points.length - 1];
	const shifted =
		to === today && last?.day === today && last.countsInAverages !== true;
	return shifted
		? { from: addDays(from, -1), to: addDays(to, -1), shifted }
		: { from, to, shifted };
}

// ---------------------------------------------------------------------------------- target check

const round50 = (n: number) =>
	Math.round(n / TARGET_CHECK.roundTo) * TARGET_CHECK.roundTo;

/**
 * "Is my target right?". Window: the last 21 days (14 at least). Ready with 70 % complete days,
 * 8 weigh-ins and 2 in every full week counted back from `to`.
 *   slope       = least squares slope of the raw weigh-ins in the window, kg per day, and its
 *                 standard error se from the residuals (slopeFit)
 *   maintenance = mean kcal of complete days − 7,700 × slope, rounded to 50
 *   uncertainty = max(150, 1.96 × se × 7,700), rounded to 50 (the ± shown with it)
 *   suggested   = maintenance + 7,700 × goal rate per day, rounded to 50 (a proposal only)
 * The goal rate is ± percentPerWeek of the trend weight (0 to maintain), compared with slope × 7.
 * The raw fit, not the EMA: the EMA lags ~9 days and would understate the loss for weeks.
 * Noise: the 95 % band of the weekly rate is slope × 7 ± 1.96 × se × 7. When it reaches past both
 * edges of the on pace zone (goal rate ± 0.15 kg, or ± 0.1 to maintain), "on pace", "faster" and
 * "slower" are all plausible: "Too early to tell. Keep weighing in.", muted, no suggestion.
 * One change per 14 days: while a target version (other than the first) started less than 14 days
 * before `to`, there is no suggestion.
 */
type TargetCheckArgs = {
	points: readonly DayPoint[];
	/** Weigh-ins in the window, oldest first, one per day. */
	weighIns: readonly (readonly [Day, number])[];
	/** The EMA trend: only its value at `to` is read (the goal rate is a share of it). */
	trend: Map<Day, number>;
	to: Day;
	pace: Settings["pace"];
	targetVersions?: readonly TargetVersion[];
	/** Days of history in the window (from the first data on); 0 without any data. Default: the
	 * window's length. */
	historyDays?: number;
	format: FoodFormat;
};

/** What the check rests on, shown with its verdict (the Progress card, the tools): "Based on 2,120 kcal
 * a day over 17 complete days of the last 21, weight down 0.6 kg a week (goal down 0.3)". */
import type { TargetCheckInputs } from "../contract";

export type { TargetCheckInputs };

/** TargetCheck as the engine makes it: the contract's fields, plus its inputs. */
export type TargetCheckWithInputs = TargetCheck & {
	inputs: TargetCheckInputs;
};

/** The kg a week the goal asks for at this weight: negative when losing, 0 to maintain. */
export function goalRateOf(pace: Settings["pace"], trendKg: number): number {
	const sign = pace.goal === "lose" ? -1 : pace.goal === "gain" ? 1 : 0;
	return (sign * pace.percentPerWeek * trendKg) / 100;
}

function inputsOf(input: TargetCheckArgs): TargetCheckInputs {
	const complete = input.points.filter((p) => p.status === "complete");
	const trendEnd = input.trend.get(input.to);
	const fit = input.weighIns.length >= 2 ? weighInFit(input.weighIns) : null;
	return {
		intakeKcal: complete.length
			? complete.reduce((a, p) => a + p.kcal, 0) / complete.length
			: null,
		completeDays: complete.length,
		windowDays: input.points.length,
		ratePerWeek: fit ? fit.slope * 7 : null,
		goalRatePerWeek:
			trendEnd === undefined ? null : goalRateOf(input.pace, trendEnd),
	};
}

/** The check with what it rests on (inputs): the view's targetCheck. */
export function targetCheckOf(input: TargetCheckArgs): TargetCheckWithInputs {
	return { ...verdictOf(input), inputs: inputsOf(input) };
}

/**
 * The inputs of a view's target check (TargetCheckInputs): the ones the engine attached to its
 * targetCheck, else (a view made elsewhere, a test double) recomputed from its points when they
 * cover the window: the last 21 days, from the first data on, complete days that count; the rate
 * then is the view's weekly rate (the same 21 day fit). null when neither is possible.
 */
export function targetCheckInputs(
	view: Pick<ProgressView, "targetCheck" | "points" | "weight">,
): TargetCheckInputs | null {
	const own = (view.targetCheck as Partial<TargetCheckWithInputs>).inputs;
	if (own) return own;
	if (view.points.length < TARGET_CHECK.windowDays) return null;
	let win = view.points.slice(-TARGET_CHECK.windowDays);
	const first = win.findIndex((p) => p.kcal > 0 || p.weightKg !== null);
	if (first < 0) return null;
	win = win.slice(first);
	const complete = win.filter(
		(p) => p.status === "complete" && p.countsInAverages !== false,
	);
	return {
		intakeKcal: complete.length
			? complete.reduce((a, p) => a + p.kcal, 0) / complete.length
			: null,
		completeDays: complete.length,
		windowDays: win.length,
		ratePerWeek: view.weight.ratePerWeek,
		goalRatePerWeek: null,
	};
}

/**
 * Why the check is not ready, from its inputs: the first unmet condition in a fixed order (history, complete
 * days, weigh-ins, weigh-ins per week), with the numbers they can act on; null when all are met.
 *   "Need 14 days of history (9 so far)."
 *   "14 of 21 days complete, 15 needed. Mark a light day complete or keep logging."
 *   "Need 8 weigh-ins in the last 21 days (5 so far)."
 *   "Need 2 weigh-ins in each week (the week of 9 Nov has 1)."
 */
export function notReadyMessage(input: TargetCheckArgs): string | null {
	const { points, to } = input;
	const { fmtInt, fmtDay } = input.format;
	const days = points.length;
	const history = input.historyDays ?? days;
	const start = points[0]?.day;
	if (start === undefined || history < TARGET_CHECK.minDays)
		return `Need ${fmtInt(TARGET_CHECK.minDays)} days of history (${fmtInt(Math.min(history, days))} so far).`;
	const complete = points.filter((p) => p.status === "complete").length;
	const needed = Math.ceil(TARGET_CHECK.minCompleteShare * days - 1e-9);
	if (complete < needed)
		return `${fmtInt(complete)} of ${fmtInt(days)} days complete, ${fmtInt(needed)} needed. Mark a light day complete or keep logging.`;
	const weighIns = input.weighIns.map(([d]) => d);
	if (weighIns.length < TARGET_CHECK.minWeighIns)
		return `Need ${fmtInt(TARGET_CHECK.minWeighIns)} weigh-ins in the last ${fmtInt(days)} days (${fmtInt(weighIns.length)} so far).`;
	for (let end = to; daysBetween(start, end) >= 6; end = addDays(end, -7)) {
		const weekStart = addDays(end, -6);
		const n = weighIns.filter((d) => d >= weekStart && d <= end).length;
		if (n < TARGET_CHECK.minWeighInsPerWeek)
			return `Need ${fmtInt(TARGET_CHECK.minWeighInsPerWeek)} weigh-ins in each week (the week of ${fmtDay(weekStart)} has ${fmtInt(n)}).`;
	}
	return null;
}

function verdictOf(input: TargetCheckArgs): TargetCheck {
	const { points, trend, to, pace } = input;
	const recentFrom = addDays(to, -(TARGET_CHECK.daysBetweenChanges - 1));
	const changedRecently = (input.targetVersions ?? [])
		.slice(1)
		.some((v) => v.from >= recentFrom && v.from <= to);
	const notReady = (message: string): TargetCheck => ({
		ready: false,
		uncertaintyKcal: TARGET_CHECK.uncertaintyKcal,
		message,
		maintenanceKcal: null,
		suggestedKcal: null,
		tone: "muted",
	});
	const unmet = notReadyMessage(input);
	if (unmet !== null) return notReady(unmet);
	const complete = points.filter((p) => p.status === "complete");
	const trendEnd = trend.get(to);
	const fit = weighInFit(input.weighIns);
	if (trendEnd === undefined || fit === null || complete.length === 0)
		return notReady(MESSAGES.targetNotReady);
	const perDay = fit.slope;
	const se = fit.se ?? 0;

	const intake = complete.reduce((a, p) => a + p.kcal, 0) / complete.length;
	const maintenance = intake - TARGET_CHECK.kcalPerKg * perDay;
	const rate = perDay * 7;
	const sign = pace.goal === "lose" ? -1 : pace.goal === "gain" ? 1 : 0;
	const goalRate = goalRateOf(pace, trendEnd);
	const suggested = round50(
		maintenance + (TARGET_CHECK.kcalPerKg * goalRate) / 7,
	);
	const eat = (verb: string) =>
		`Eating ~${input.format.fmtAbout(suggested)} would ${verb}`;
	const base = {
		ready: true,
		uncertaintyKcal: Math.max(
			TARGET_CHECK.uncertaintyKcal,
			// rounded up: the ± must never understate the 95 % band (221 shows as 250, not 200)
			Math.ceil((TARGET_CHECK.z95 * se * TARGET_CHECK.kcalPerKg) / 50) * 50,
		),
		maintenanceKcal: round50(maintenance),
		suggestedKcal: suggested,
	};
	// the 95 % band of the weekly rate against the on pace zone
	const halfBand = TARGET_CHECK.z95 * se * 7;
	const tolerance =
		pace.goal === "maintain"
			? TARGET_CHECK.stableToleranceKg
			: TARGET_CHECK.paceToleranceKg;
	const tooEarly =
		rate - halfBand < goalRate - tolerance &&
		rate + halfBand > goalRate + tolerance;
	const tooEarlyCheck: TargetCheck = {
		...base,
		suggestedKcal: null,
		message: MESSAGES.tooEarly,
		tone: "muted",
	};

	if (tooEarly) return tooEarlyCheck;
	if (pace.goal === "maintain") {
		if (Math.abs(rate) <= TARGET_CHECK.stableToleranceKg)
			return {
				...base,
				suggestedKcal: null,
				message: MESSAGES.stable,
				tone: "neutral",
			};
		if (changedRecently)
			return {
				...base,
				suggestedKcal: null,
				message: MESSAGES.targetChangedRecently,
				tone: "neutral",
			};
		return {
			...base,
			message: `Weight going ${rate < 0 ? "down" : "up"}. ${eat("keep it stable")}`,
			tone: "neutral",
		};
	}
	const diff = rate - goalRate;
	if (Math.abs(diff) <= TARGET_CHECK.paceToleranceKg)
		return {
			...base,
			suggestedKcal: null,
			message: MESSAGES.onPace,
			tone: "positive",
		};
	if (changedRecently)
		return {
			...base,
			suggestedKcal: null,
			message: MESSAGES.targetChangedRecently,
			tone: "neutral",
		};
	const verb = pace.goal === "lose" ? "Losing" : "Gaining";
	// faster in the goal's direction: further below the goal rate when losing, above when gaining
	const faster = sign * diff > 0;
	const lead =
		pace.goal === "lose" && rate > TARGET_CHECK.stableToleranceKg
			? "Weight going up"
			: pace.goal === "gain" && rate < -TARGET_CHECK.stableToleranceKg
				? "Weight going down"
				: `${verb} ${faster ? "faster" : "slower"} than planned`;
	return {
		...base,
		message: `${lead}. ${eat("match your goal")}`,
		tone: "neutral",
	};
}

// ---------------------------------------------------------------------------------------- summary

function rangeLabel(days: number): string {
	if (days === 7) return "This week";
	if (days % 7 === 0) return `Last ${days / 7} weeks`;
	return `Last ${days} ${days === 1 ? "day" : "days"}`;
}

/**
 * "This week: 2,140 kcal and 96 g protein a day on 5 logged days. Trend 68.4 kg, down 0.3 kg a week."
 * "This week: 2 of 7 days logged. Not enough logged days for a weekly average. No weigh-in yet."
 */
export function progressSummary(
	format: FoodFormat,
	v: ProgressView,
	totalWeighIns: number,
): string {
	const { fmtInt, fmtKcal, fmtGrams, fmtKg } = format;
	const head = rangeLabel(v.range.days);
	const parts: string[] = [];
	if (v.average.kcal === null)
		parts.push(
			`${head}: ${fmtInt(v.completeDays)} of ${fmtInt(v.range.days)} days logged. ${
				v.range.days === 7
					? MESSAGES.notEnoughDays
					: "Not enough logged days for an average"
			}.`,
		);
	else
		parts.push(
			`${head}: ${fmtKcal(v.average.kcal)} and ${fmtGrams(v.average.protein ?? 0, { precise: false })} protein a day on ${fmtInt(v.completeDays)} logged days.`,
		);
	const { trendKg, ratePerWeek } = v.weight;
	if (totalWeighIns === 0) parts.push("No weigh-in yet.");
	else if (totalWeighIns < TREND.minWeighIns || trendKg === null)
		parts.push(`${MESSAGES.fewWeighIns}.`);
	else {
		const rate = rateWords(format, ratePerWeek);
		// a long range: the change over the window first, the recent rate after ("lately")
		const long = weightRangeLine(format, v);
		if (long !== null) parts.push(`Trend ${fmtKg(trendKg)}. ${long}.`);
		else
			parts.push(`Trend ${fmtKg(trendKg)}${rate === null ? "" : `, ${rate}`}.`);
	}
	return parts.join(" ");
}

/** The weekly rate in words: "stable" within the stable tolerance (also the target check's: a fit of noisy weigh-ins
 * cannot tell 0.1 from 0), else "down 0.4 kg a week"; null without a rate. */
export function rateWords(
	{ fmtKg }: FoodFormat,
	ratePerWeek: number | null,
): string | null {
	if (ratePerWeek === null) return null;
	return Math.abs(ratePerWeek) <= TARGET_CHECK.stableToleranceKg
		? "stable"
		: `${ratePerWeek < 0 ? "down" : "up"} ${fmtKg(Math.abs(ratePerWeek))} a week`;
}

/**
 * The weight over a long range, for the Progress weight card and the tools: "Up 3.5 kg over the year,
 * stable lately", "Down 2 kg over 6 weeks, down 0.4 kg a week lately" (the weeks the weigh-ins
 * cover, when less than the range). The change is the fit over the range (weight.changeKg), "lately"
 * the 21 day rate. null for ranges of 28 days or less (the rate alone says it), and without a trend
 * or a change (fewer than 5 weigh-ins, or under 2 weeks of them).
 */
export function weightRangeLine(
	format: FoodFormat,
	v: Pick<ProgressView, "range" | "points" | "weight">,
): string | null {
	if (v.range.days <= SUMMARY_CHANGE_ABOVE_DAYS) return null;
	const { changeKg, trendKg, ratePerWeek } = v.weight;
	if (changeKg === null || trendKg === null) return null;
	const over = overLabel(format, v);
	if (over === null) return null;
	const change =
		Math.abs(changeKg) < TARGET_CHECK.stableToleranceKg
			? `Stable ${over}`
			: `${changeKg < 0 ? "Down" : "Up"} ${format.fmtKg(Math.abs(changeKg))} ${over}`;
	const rate = rateWords(format, ratePerWeek);
	return rate === null ? change : `${change}, ${rate} lately`;
}

/** Ranges longer than this also say the change over the window (the rate covers 21 days only). */
const SUMMARY_CHANGE_ABOVE_DAYS = 28;

/** "over the year", "over 3 months", "over 12 weeks", or the span the weigh-ins really cover when it
 * is less than 80 % of the range ("over 6 weeks"); null under 2 weeks. */
function overLabel(
	format: FoodFormat,
	v: Pick<ProgressView, "range" | "points">,
): string | null {
	const days = v.points.filter((p) => p.weightKg !== null).map((p) => p.day);
	const first = days[0];
	const last = days[days.length - 1];
	if (first === undefined || last === undefined) return null;
	const span = daysBetween(first, last) + 1;
	if (span >= 0.8 * v.range.days) {
		if (v.range.days >= 365) return "over the year";
		return `over ${spanWords(format, v.range.days)}`;
	}
	return span >= 14 ? `over ${spanWords(format, span)}` : null;
}

/** Days in words, the unit the range selector speaks: "12 weeks" from 14 days, "3 months" from 90
 * (a month is 365 ÷ 12 days), "10 days" below 14. */
export function spanWords({ fmtInt }: FoodFormat, days: number): string {
	if (days >= 90) {
		const months = Math.round(days / (365 / 12));
		return `${fmtInt(months)} ${months === 1 ? "month" : "months"}`;
	}
	if (days >= 14) return `${fmtInt(Math.round(days / 7))} weeks`;
	return `${fmtInt(days)} ${days === 1 ? "day" : "days"}`;
}
