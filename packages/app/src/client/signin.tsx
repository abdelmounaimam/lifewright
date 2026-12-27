// The door, outside the shell so no screen loads before the session exists. src/routes/signin.tsx:
//
//   export const Route = createFileRoute("/signin")({
//     validateSearch: signInSearch, loader: signInLoader, head: pageHead("Sign in"), component: SignIn,
//   });

import {
	googleErrorMessage,
	googleSignInHref,
} from "@lifewright/platform/google/errors";
import { sameSitePath } from "@lifewright/platform/same-site-path";
import { useLoaderData, useRouter, useSearch } from "@tanstack/react-router";
import { useEffect } from "react";

import { AccessGate } from "./access-gate";
import { forgetViewer } from "./device";
import { clearPageCaches } from "./reads";
import { getSignInOptions, type SignInOptions } from "./session";

export { pageHead } from "./root";

/** invite stays as the router parsed it ("?invite=123" is a number): the access gate reads it from the
 * URL itself, and a number turned into text would be written back as "%22123%22". */
export type SignInSearch = {
	redirect?: string;
	invite?: string | number;
	/** the code of a failed Google sign-in (@lifewright/platform/google/errors) */
	google_error?: string;
};

/** The three search fields, anything else dropped. A plain function, not a schema: a schema library
 * would ship in the main bundle for three fields. */
export function signInSearch(search: Record<string, unknown>): SignInSearch {
	const out: SignInSearch = {};
	if (typeof search.redirect === "string") out.redirect = search.redirect;
	if (typeof search.google_error === "string")
		out.google_error = search.google_error;
	const invite = search.invite;
	if (
		typeof invite === "string" ||
		(typeof invite === "number" && Number.isFinite(invite))
	)
		out.invite = invite;
	return out;
}

export const signInLoader = () => getSignInOptions();

export function SignIn() {
	const { redirect, google_error }: SignInSearch = useSearch({ strict: false });
	const options = useLoaderData({ strict: false }) as
		| Partial<SignInOptions>
		| undefined;
	const router = useRouter();
	// at the door, nobody is signed in on this device: the pages kept for offline go, whether the person
	// signed out or the session ended. The router's own copies of the screens' data go too: whoever
	// signs in next (maybe someone else, with no reload in between) never sees the previous person's
	// screens while theirs load
	useEffect(() => {
		forgetViewer();
		router.clearCache();
		void clearPageCaches();
	}, [router]);
	return (
		<AccessGate
			google={options?.google ? { href: googleSignInHref(redirect) } : null}
			googleError={googleErrorMessage(google_error)}
			here={options?.here}
			onGranted={() =>
				router.history.push(
					sameSitePath(redirect, window.location.origin, window.location.hash),
				)
			}
		/>
	);
}
