// The one question asked signed out: who is there? Not a server function, since every server function
// call without a session is refused before it runs.
// - while the server draws a page: read from the request's cookie, no round trip
// - in the browser: GET /api/access (the service worker never caches /api/); offline, fetch throws

import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";

import { currentServer } from "../server/current";
import { isViewer, type Viewer } from "../viewer";

async function askAccess(): Promise<Record<string, unknown>> {
	const res = await fetch("/api/access", {
		credentials: "same-origin",
		cache: "no-store",
	});
	if (!res.ok) throw new Error(`access ${res.status}`);
	return (await res.json()) as Record<string, unknown>;
}

/** The person signed in, or null. Throws when the browser cannot reach the server. */
export const getViewer = createIsomorphicFn()
	.server(async (): Promise<Viewer | null> => {
		const { access, viewer } = currentServer();
		const session = access.readAccess(getRequestHeader("cookie") ?? null);
		return session ? viewer(session.label) : null;
	})
	.client(async (): Promise<Viewer | null> => {
		const { ok, viewer } = await askAccess();
		return ok === true && isViewer(viewer) ? viewer : null;
	});

export type SignInOptions = {
	google: boolean;
	/** the app runs on the computer it is opened on, not on a server */
	here: boolean;
};

/** What the sign-in page offers besides the access code, and where the app is. Offline, the code only. */
export const getSignInOptions = createIsomorphicFn()
	.server(async (): Promise<SignInOptions> => {
		const { access, config } = currentServer();
		return { google: access.googleEnabled(), here: config.onThisComputer() };
	})
	.client(async (): Promise<SignInOptions> => {
		const answer = await askAccess().catch(() => null);
		return {
			google: answer?.google === true,
			here: /^(?:127\.0\.0\.1|localhost)$/.test(window.location.hostname),
		};
	});
