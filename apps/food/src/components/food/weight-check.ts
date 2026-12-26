// A typo guard for a weigh-in: 58.4 typed for 68.4 would save at once and pull the trend and
// "Is my target right?" off for three weeks. A value more than 3 kg from their trend (from 5 weigh-ins),
// or from their last weigh-in before that, asks once inline: "Save anyway?" or Fix. Shared by Progress'
// quick entry and the day menu's weight sheet. Pure, for the tests.

import { weightInRange, weightPointFix } from "#/food/bounds";
import { type FoodFormat, TREND } from "#/food/engine";

/** More than this far from the reference asks before saving. */
export const WEIGHT_JUMP_KG = 3;

export type WeightRef = {
	/** the trend (ProgressView.weight.trendKg), used from 5 weigh-ins */
	trendKg: number | null;
	/** their last weigh-in, the reference under 5 weigh-ins */
	latestKg: number | null;
	weighIns: number;
};

export type WeightJump = {
	/** the kg the value is compared to */
	refKg: number;
	/** what it is: their trend, or their last weigh-in */
	ref: "trend" | "last";
	/** "58.4 kg is 9.7 kg from your trend. Save anyway?" */
	message: string;
};

/** null when the value is plausible (or there is nothing to compare it to), else what to ask. */
export function weightJump(
	{ fmtKg }: FoodFormat,
	kg: number,
	w: WeightRef,
): WeightJump | null {
	const useTrend = w.trendKg !== null && w.weighIns >= TREND.minWeighIns;
	const refKg = useTrend ? w.trendKg : w.latestKg;
	if (refKg === null) return null;
	const gap = Math.abs(kg - refKg);
	// compared at the shown precision: 3.04 is "3.0 kg", never asked about
	if (Math.round(gap * 10) / 10 <= WEIGHT_JUMP_KG) return null;
	const ref = useTrend ? "trend" : "last";
	return {
		refKg,
		ref,
		message: `${fmtKg(kg)} is ${fmtKg(gap)} from your ${ref === "trend" ? "trend" : "last weigh-in"}. Save anyway?`,
	};
}

/**
 * What a weight field says about a value outside WEIGHT_KG (in the unit they type in): nothing while they are typing ("8" on
 * the way to 68.4 is not a mistake, Save just stays off), the reason once they leave the field, and the
 * chip with the missing point ("68.4 kg?" for 684) at once, since that value is already complete.
 */
export function weightHint(
	format: Pick<FoodFormat, "kgFrom">,
	value: number | null,
	/** the field lost focus since the last keystroke */
	left: boolean,
): { message: boolean; fix: number | null } {
	if (value === null || weightInRange(format.kgFrom(value)))
		return { message: false, fix: null };
	return { message: left, fix: weightPointFix(value, format) };
}
