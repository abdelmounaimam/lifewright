// What the browser and the server share about Google sign-in: the address that starts it, and the short
// codes a failed attempt brings back to the sign-in page (?google_error=not_invited) with the sentence
// each one shows. Pure and isomorphic: the sign-in page imports it.

/** The route that starts the flow; its callback is GOOGLE_START_PATH + "/callback". */
export const GOOGLE_START_PATH = "/api/auth/google";
export const GOOGLE_CALLBACK_PATH = `${GOOGLE_START_PATH}/callback`;
/** The query field of the sign-in page that carries a failed attempt's code. */
export const GOOGLE_ERROR_PARAM = "google_error";

export const GOOGLE_ERRORS = {
	cancelled: "Google sign-in was cancelled.",
	expired:
		"That sign-in attempt expired or was started in another browser. Try again.",
	failed: "Google sign-in did not work. Try again.",
	unverified: "This Google account’s email address is not verified.",
	not_invited:
		"This Google account is not on the guest list of this app. Use the account you were invited with, or your access code.",
	too_many: "Too many attempts. Wait a few minutes.",
	unavailable:
		"Google sign-in is unavailable right now. Try again later, or use your access code.",
} as const;

export type GoogleErrorCode = keyof typeof GOOGLE_ERRORS;

const isCode = (v: unknown): v is GoogleErrorCode =>
	typeof v === "string" && Object.hasOwn(GOOGLE_ERRORS, v);

/** The sentence of a code from the address, or null (no code, or one this version does not know). */
export const googleErrorMessage = (code: unknown): string | null =>
	isCode(code) ? GOOGLE_ERRORS[code] : null;

/** Where "Continue with Google" goes: the flow, then back to `next` (a path of this site). */
export const googleSignInHref = (next?: string): string =>
	next && next !== "/"
		? `${GOOGLE_START_PATH}?next=${encodeURIComponent(next)}`
		: GOOGLE_START_PATH;
