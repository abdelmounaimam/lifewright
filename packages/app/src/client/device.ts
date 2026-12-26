// One browser, several people: what this device keeps belongs to the person signed in, never to the
// next one. Each time the app learns who is signed in, it claims the device for that label:
// - same label as the device's mark: nothing to do;
// - another label (someone else signs in, with or without the previous person signing out): the pages
//   and reads kept for offline go, and this browser's push subscription is dropped (the previous
//   person's reminders must not land here). The new person turns notifications on again if they want.
// - no mark yet: whatever is cached goes once, since nothing says whose it is.
// Nothing is kept on the device that is not also on the server, so a wipe loses no one's data.
//
// The answer to "who is signed in" is remembered here for the visit, in the browser only. It is kept
// out of the route files on purpose: the router splits a route into several bundles, and a variable of
// a route file would get one copy in each.

import { storageKey } from "../identity";
import { isViewer, NOBODY, type Viewer } from "../viewer";
import { forgetDevicePush } from "./push";
import {
	clearPageCaches,
	readOwnerMark,
	setReadsOwner,
	writeOwnerMark,
} from "./reads";

export type Claim = "same" | "first" | "switched";

export type ClaimDeps = {
	clearPages: () => Promise<void>;
	dropPush: () => Promise<void>;
};

/**
 * Makes `label` the owner of what this device keeps (see above). Idempotent. The mark is written before
 * the first await, so two calls at once wipe once.
 */
export async function claimDevice(
	label: string,
	deps: ClaimDeps = { clearPages: clearPageCaches, dropPush: forgetDevicePush },
): Promise<Claim> {
	const prev = readOwnerMark();
	if (prev === label) {
		setReadsOwner(label);
		return "same";
	}
	writeOwnerMark(label);
	// nothing is kept for, nor answered to, anyone while the wipe runs
	setReadsOwner(null);
	try {
		await deps.clearPages();
		if (prev !== null) await deps.dropPush().catch(() => {});
	} finally {
		// the wipe ends the reads started before it: the ones from now on keep this owner's copies
		setReadsOwner(label);
	}
	return prev === null ? "first" : "switched";
}

// ---- who is signed in, for this visit ----

/** localStorage: how to write dates and amounts for the device's owner, for a start without a signal. */
const VIEWER_KEY = storageKey("viewer:v1");

let known: Viewer | null = null;

/** The person the session check already answered for, or null when it must be asked. */
export const knownViewer = () => known;

/** Never call it on the server, where a module is shared by every request. */
export function rememberViewer(viewer: Viewer) {
	known = viewer;
	try {
		localStorage.setItem(VIEWER_KEY, JSON.stringify(viewer));
	} catch {}
}

/** The device's owner as last seen, without a label: enough to draw the shell while offline. */
export function lastViewer(): Viewer {
	try {
		const kept: unknown = JSON.parse(
			localStorage.getItem(VIEWER_KEY) ?? "null",
		);
		if (isViewer(kept) && kept.label === readOwnerMark())
			return { ...kept, label: null };
	} catch {}
	return NOBODY;
}

/** After signing out: the next page checks the session again, and nothing more is kept for offline
 * until someone is signed in. */
export function forgetViewer() {
	known = null;
	setReadsOwner(null);
}
