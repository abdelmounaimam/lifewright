// What a screen may know about the person looking at it: how to write dates, amounts and measures for
// them. The server takes it from the profile and sends it with the session check; principles and
// answers to the setup questions stay on the server.

import type { Subject } from "@lifewright/core/profile";

export type Viewer = Pick<
	Subject,
	"name" | "locale" | "timeZone" | "currency" | "units" | "weekStartsOn"
> & {
	/** the access label; null when offline, before anyone signed in on this device */
	label: string | null;
};

/** Nobody known: neutral formats, never a guess about where the person lives. */
export const NOBODY: Viewer = {
	label: null,
	name: null,
	locale: "en-GB",
	timeZone: "UTC",
	currency: "GBP",
	units: { weight: "kg", height: "cm", energy: "kcal", distance: "km" },
	weekStartsOn: 1,
};

/** A viewer as the server sent it, or as this device kept it; anything else is not one. */
export function isViewer(x: unknown): x is Viewer {
	if (typeof x !== "object" || x === null) return false;
	const v = x as Partial<Record<keyof Viewer, unknown>>;
	return (
		typeof v.label === "string" &&
		typeof v.locale === "string" &&
		typeof v.timeZone === "string" &&
		typeof v.currency === "string" &&
		typeof v.units === "object"
	);
}
