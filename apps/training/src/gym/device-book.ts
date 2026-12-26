// The copy of a logbook a device keeps, one per owner (access label). Pure: the store (store.ts) reads and
// writes localStorage around it.

import { emptyLogbook, type Logbook, mergeLogbooks } from "./types";

export type DeviceCopy = { book: Logbook; dirty: boolean };

/** Parse a stored copy; null when absent or unreadable. */
export function parseCopy(raw: string | null): DeviceCopy | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as { book?: Logbook; dirty?: boolean };
		if (!parsed?.book || typeof parsed.book !== "object") return null;
		return {
			book: mergeLogbooks(emptyLogbook(), parsed.book),
			dirty: Boolean(parsed.dirty),
		};
	} catch {
		return null;
	}
}
