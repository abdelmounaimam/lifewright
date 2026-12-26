// The day view: the four meals, totals, what is left against the targets, the day's status
// and one neutral sentence.

import { addDays } from "@lifewright/app/dates";

import {
	type Day,
	type DayStatus,
	type DayView,
	type Entry,
	MEALS,
	type Meal,
	type MealBlock,
	type Nutrients,
	type Targets,
	type WeightEntry,
} from "../contract";
import type { FoodFormat } from "./format";
import { sumNutrients } from "./nutrients";

/** A day is complete when marked by hand, or with at least MIN_MEALS meals holding a line and
 * at least TARGET_SHARE of the kcal target (MIN_KCAL without a kcal target). */
export const COMPLETE_DAY = {
	minMeals: 2,
	targetShare: 0.5,
	minKcal: 1000,
} as const;

export function dayStatus(input: {
	entries: readonly Pick<Entry, "meal" | "nutrients">[];
	targetKcal: number | null;
	markedComplete?: boolean;
}): DayStatus {
	const { entries, targetKcal } = input;
	if (input.markedComplete) return "complete";
	if (entries.length === 0) return "empty";
	const meals = new Set(entries.map((e) => e.meal)).size;
	const kcal = entries.reduce((a, e) => a + e.nutrients.kcal, 0);
	const floor =
		targetKcal !== null && targetKcal > 0
			? COMPLETE_DAY.targetShare * targetKcal
			: COMPLETE_DAY.minKcal;
	return meals >= COMPLETE_DAY.minMeals && kcal >= floor
		? "complete"
		: "partial";
}

/**
 * Whether a day counts in the averages and the target check: a past day when complete, today only once marked
 * complete by hand (breakfast and lunch alone would look like a whole day by mid afternoon), a future day never.
 * Without `today`, every complete day counts. One rule for dayView, progressView and the tools.
 */
export function countsInAverages(input: {
	day: Day;
	today?: Day;
	status: DayStatus;
	markedComplete: boolean;
}): boolean {
	const { day, today, status } = input;
	if (today === undefined || day < today) return status === "complete";
	if (day === today) return input.markedComplete;
	return false;
}

export interface DayInput {
	day: Day;
	today: Day;
	/** The day's entries; entries of other days are ignored. */
	entries: readonly Entry[];
	/** The day before's entries, for copyableFromYesterday (omit to offer nothing). */
	yesterday?: readonly Pick<Entry, "day" | "meal">[];
	/** Targets in effect that day (targetsFor). */
	targets: Targets;
	trackOnly?: boolean;
	markedComplete?: boolean;
	weight?: WeightEntry | null;
	/** How the sentence of the day is written (formatFor). */
	format: FoodFormat;
}

const byCreated = (a: Entry, b: Entry) =>
	a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;

const share = (value: number, target: number | null) =>
	target !== null && target > 0 ? value / target : null;

export function dayView(input: DayInput): DayView {
	const { day, today, targets } = input;
	const trackOnly = input.trackOnly === true;
	const markedComplete = input.markedComplete === true;
	const entries = input.entries.filter((e) => e.day === day);
	const meals: MealBlock[] = MEALS.map(({ id, label }) => {
		const list = entries.filter((e) => e.meal === id).sort(byCreated);
		return {
			meal: id,
			label,
			entries: list,
			totals: sumNutrients(list.map((e) => e.nutrients)),
		};
	});
	const totals = sumNutrients(entries.map((e) => e.nutrients));
	const proteinUnknownCount = entries.filter(
		(e) => e.proteinUnknown === true,
	).length;
	const t: Targets = trackOnly
		? { kcal: null, protein: null, carbs: null, fat: null }
		: targets;

	const before = addDays(day, -1);
	const yesterdayMeals = new Set(
		(input.yesterday ?? []).filter((e) => e.day === before).map((e) => e.meal),
	);
	const copyableFromYesterday: Meal[] = meals
		.filter((m) => m.entries.length === 0 && yesterdayMeals.has(m.meal))
		.map((m) => m.meal);

	const status = dayStatus({
		entries,
		targetKcal: targets.kcal,
		markedComplete,
	});
	return {
		day,
		isToday: day === today,
		totals,
		targets,
		left: {
			kcal: t.kcal === null ? null : t.kcal - totals.kcal,
			protein: t.protein === null ? null : t.protein - totals.protein,
		},
		progress: {
			kcal: share(totals.kcal, t.kcal),
			protein: share(totals.protein, t.protein),
			carbs: share(totals.carbs, t.carbs),
			fat: share(totals.fat, t.fat),
		},
		meals,
		entryCount: entries.length,
		status,
		markedComplete,
		proteinUnknownCount,
		countsInAverages: countsInAverages({ day, today, status, markedComplete }),
		trackOnly,
		copyableFromYesterday,
		weight: input.weight?.day === day ? input.weight : null,
		summary: daySummary(
			input.format,
			totals,
			t,
			entries.length,
			day < today,
			proteinUnknownCount,
		),
	};
}

/**
 * "1,430 kcal eaten, 570 left. Protein 71 g of 95."
 * "2,110 kcal eaten, 110 over target. Protein 97 g of 95."
 * "1,430 kcal eaten. Protein 71 g." (no targets, or track only: pass null targets)
 * "Nothing logged yet." (today) / "Nothing logged." (a past day)
 * With quick adds typed without protein: "... Protein 71 g of 95. 1 item without protein."
 * Left and over are computed from the rounded figures, so the sentence always adds up.
 */
export function daySummary(
	{ fmtKcal, energyOf, fmtInt, fmtGrams }: FoodFormat,
	totals: Nutrients,
	targets: Targets,
	entryCount: number,
	past = false,
	proteinUnknownCount = 0,
): string {
	if (entryCount === 0) return past ? "Nothing logged." : "Nothing logged yet.";
	const eaten = Math.round(energyOf(totals.kcal));
	let kcal = `${fmtKcal(totals.kcal)} eaten`;
	if (targets.kcal !== null) {
		const left = Math.round(energyOf(targets.kcal)) - eaten;
		kcal +=
			left >= 0 ? `, ${fmtInt(left)} left` : `, ${fmtInt(-left)} over target`;
	}
	let protein = `Protein ${fmtGrams(totals.protein, { precise: false })}`;
	if (targets.protein !== null) protein += ` of ${fmtInt(targets.protein)}`;
	const unknown =
		proteinUnknownCount > 0
			? ` ${fmtInt(proteinUnknownCount)} ${proteinUnknownCount === 1 ? "item" : "items"} without protein.`
			: "";
	return `${kcal}. ${protein}.${unknown}`;
}
