// An amount as people type it: a year's pay, "45,000.50", "45 000" or "45k", in whole units.

import { parseNumber } from "@lifewright/app/numbers";

const MOST = 100_000_000_000;

/** null when nothing is there, NaN when it is no amount. */
export function amountOf(text: string): number | null {
	if (!text.trim()) return null;
	const n = Math.round(parseNumber(text, { decimals: 2 }) ?? Number.NaN);
	return n <= MOST ? n : Number.NaN;
}
