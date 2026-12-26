// Shared by the engine tests. Not imported by the app. The person of the tests is Robin, invented like
// their figures: 2,100 kcal and 120 g of protein a day, 64 kg, losing a little.

import type { Targets, TargetVersion } from "../contract";
import { formatFor, NBSP, NEUTRAL_STYLE, NNBSP } from "./format";

/** Text with its no-break spaces (U+00A0, U+202F) as plain spaces, and U+2212 as "-". */
export const plain = (s: string) =>
	s
		.replaceAll(NBSP, " ")
		.replaceAll(NNBSP, " ")
		.replaceAll(String.fromCharCode(0x2212), "-");

/** British English, kcal and kg. */
export const FORMAT = formatFor(NEUTRAL_STYLE);

export const TARGETS: Targets = {
	kcal: 2100,
	protein: 120,
	carbs: null,
	fat: null,
};
export const VERSIONS: TargetVersion[] = [
	{ from: "2026-01-01", targets: TARGETS },
];
/** No target at all. */
export const JOURNAL: Targets = {
	kcal: null,
	protein: null,
	carbs: null,
	fat: null,
};

/** True when two numbers agree to 1e-9. */
export const close = (a: number | null, b: number, eps = 1e-9) =>
	a !== null && Math.abs(a - b) < eps;
