// A first idea of a target for someone who has not logged anything yet, from what they said of
// themselves. Always an estimate, offered and never applied: once there are two weeks of logs and
// weigh-ins, "Is my target right?" (progress.ts) answers from their own figures instead.
//
//   at rest     = 10 × kg + 6.25 × cm − 5 × age − 78   (Mifflin-St Jeor, 1990; its two constants, +5 for
//                 men and −161 for women, are averaged: the app does not ask)
//   maintenance = at rest × 1.5                        (sitting work and some walking or sport)
//   suggested   = maintenance + 7,700 × goal rate per day, rounded to 50

import { FIRST_DAY, type Settings } from "../contract";
import { goalRateOf, TARGET_CHECK } from "./progress";

export const START = {
	activity: 1.5,
	adultFrom: 18,
	/** no idea is given under this: too low to propose to someone the app knows so little of */
	minKcal: 1500,
	/** under this body mass index, losing weight is never proposed */
	leanBmi: 20,
} as const;

/** What the estimates of the app are not made for, said beside each of them (WHY.md). */
export const NOT_COVERED =
	"Not made for illness, pregnancy or an eating disorder: see a doctor or a dietitian.";

export interface Body {
	kg: number;
	cm: number;
	birthYear: number;
}

/** The kcal a day to start from, or null when the app should not say one. */
export function startingKcal(
	body: Partial<Body>,
	pace: Settings["pace"],
	year: number,
): number | null {
	const { kg, cm, birthYear } = body;
	if (!kg || !cm || !birthYear) return null;
	// the birthday may still be to come this year
	const age = year - birthYear - 0.5;
	if (age < START.adultFrom || age > 100) return null;
	if (pace.goal === "lose" && kg / (cm / 100) ** 2 < START.leanBmi) return null;
	const rest = 10 * kg + 6.25 * cm - 5 * age - 78;
	const kcal =
		rest * START.activity + (TARGET_CHECK.kcalPerKg * goalRateOf(pace, kg)) / 7;
	const { roundTo } = TARGET_CHECK;
	const rounded = Math.round(kcal / roundTo) * roundTo;
	return rounded >= START.minKcal ? rounded : null;
}

/**
 * The estimate Today offers, or null. Only to someone who never decided: once they took it, left it or saved
 * targets of their own, their settings have a version from that day, and Today stays quiet.
 */
export const offeredKcal = (
	settings: Pick<Settings, "trackOnly" | "targets" | "targetVersions">,
	starting: number | null,
): number | null =>
	settings.trackOnly ||
	settings.targets.kcal !== null ||
	settings.targetVersions.some((v) => v.from !== FIRST_DAY)
		? null
		: starting;
