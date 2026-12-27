import { storageKey } from "@lifewright/app/screen";

import type { StyleFilter, StylePrefs } from "#/lib/contract";
import { dressingForNow, personKey } from "#/lib/dressing";

/*
 * The fitting room's style chips (All, Casual, Gym). The default comes from the profile's style answer; a chip tapped
 * on this device wins over it until the person answers the style question again.
 */

/** Per person dressed: the chip of someone dressed does not change one's own (lib/dressing). */
const key = () => storageKey(`style${personKey(dressingForNow())}`);

/** The profile's default: one style picked opens on it, both or none on All. */
export const preferredStyle = (
	prefs: StylePrefs | null | undefined,
): StyleFilter => (prefs?.styles.length === 1 ? prefs.styles[0] : "all");

/** The chip tapped last on this device, or null. */
export function readStyleChoice(): StyleFilter | null {
	try {
		const saved = localStorage.getItem(key());
		return saved === "all" || saved === "casual" || saved === "gym"
			? saved
			: null;
	} catch {
		return null;
	}
}

export function saveStyleChoice(style: StyleFilter) {
	try {
		localStorage.setItem(key(), style);
	} catch {
		/* private mode: the choice lasts for this page */
	}
}

export function forgetStyleChoice() {
	try {
		localStorage.removeItem(storageKey("style"));
	} catch {
		/* nothing stored */
	}
}
