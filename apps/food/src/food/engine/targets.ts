// Targets versioned by date: a change applies from its `from` day, past days read against the target
// of their time.

import type { Day, Targets, TargetVersion } from "../contract";

export const NO_TARGETS: Targets = {
	kcal: null,
	protein: null,
	carbs: null,
	fat: null,
};

/** The targets in effect on `day`: the latest version with from <= day. A day before the first
 * version reads against the first one; no version at all means no targets. */
export function targetsFor(
	day: Day,
	versions: readonly TargetVersion[],
): Targets {
	let best: TargetVersion | undefined;
	let first: TargetVersion | undefined;
	for (const v of versions) {
		if (first === undefined || v.from < first.from) first = v;
		if (v.from <= day && (best === undefined || v.from >= best.from)) best = v;
	}
	return (best ?? first)?.targets ?? NO_TARGETS;
}
