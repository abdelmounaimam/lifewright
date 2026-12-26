// The end of the Targets card's line: when the current targets apply from. Targets that came with the
// answers to the setup questions hold from the start (FIRST_DAY, a day they never chose): the line says
// where they come from instead of that date. Pure, for the tests.

import { FIRST_DAY, type TargetVersion } from "#/food/contract";
import type { FoodFormat } from "#/food/engine";

/** ", since 21 Nov 2026", ", from your answers", or "" without a target. */
export function targetsSince(
	{ fmtDay }: FoodFormat,
	versions: readonly TargetVersion[],
): string {
	const last = versions.at(-1);
	if (!last) return "";
	if (last.from === FIRST_DAY)
		return Object.values(last.targets).some((v) => v !== null)
			? ", from your answers"
			: "";
	return `, since ${fmtDay(last.from, true)}`;
}
