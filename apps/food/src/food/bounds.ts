// The days a write may name: one rule for the data layer, the MCP tools and the screens (the day
// picker's last and first day). Plain module, no server imports, safe in the client bundle.

import { addDays } from "@lifewright/app/dates";

import type { Day } from "./contract";
import type { FoodFormat } from "./engine/format";

/** At most `aheadDays` after today (a late snack logged ahead, a clock just past midnight) and
 * at most `backDays` before it (older is a typo in the year). Reads take any valid date. */
export const LOG_BOUNDS = {
	/** days after today a write may be */
	aheadDays: 1,
	/** days before today a write may be */
	backDays: 365,
} as const;

/** The last day they may log to, given today ("2026-11-21" gives "2026-11-22"). */
export const lastLogDay = (today: Day): Day =>
	addDays(today, LOG_BOUNDS.aheadDays);

/** The first day they may log to, given today ("2026-11-21" gives "2025-11-21"). */
export const firstLogDay = (today: Day): Day =>
	addDays(today, -LOG_BOUNDS.backDays);

/** The weights a weigh-in may be, in kg: one rule for Progress, Today's weight sheet and the data
 * layer (a value outside is a typo, 684 for 68.4). */
export const WEIGHT_KG = { min: 30, max: 300 } as const;

/** The line under a weight field holding a value outside WEIGHT_KG: "Enter your weight in kg, like 68.4." */
export const weightHintText = ({ weightUnit, fmtWeight }: FoodFormat) =>
	`Enter your weight in ${weightUnit}, like ${fmtWeight(68.4)}.`;

/** true when `kg` is a weight they may log. */
export const weightInRange = (kg: number): boolean =>
	Number.isFinite(kg) && kg >= WEIGHT_KG.min && kg <= WEIGHT_KG.max;

/** The weight they most likely meant when the decimal point was lost (684 gives 68.4), in the unit they
 * type in: the value divided by 10 when that lands in range; null when the value is already fine or no
 * fix fits. */
export function weightPointFix(
	typed: number | null,
	{ kgFrom }: Pick<FoodFormat, "kgFrom">,
): number | null {
	if (typed === null || !Number.isInteger(typed)) return null;
	if (weightInRange(kgFrom(typed))) return null;
	const fixed = typed / 10;
	return weightInRange(kgFrom(fixed)) ? fixed : null;
}
