// The cross site check of the routes that change the session (POST and DELETE /api/access): a form or a
// fetch from another site must never sign this browser in (with the attacker's code) or out. Same rule
// as Start's CSRF check on server functions: the fetch metadata when the browser sends it, else the
// Origin. A request with neither does not come from a browser page, so it is no cross site request.
// Pure, for the tests. Also the OAuth sign-in page's check on "Allow, as <label>".

import { plainResponse as refuse } from "./json-body";

/** Whether the request comes from a page of this site (or from no page at all). */
export function isSameOrigin(request: Request): boolean {
	const site = request.headers.get("sec-fetch-site");
	if (site !== null) return site === "same-origin";
	const origin = request.headers.get("origin");
	// The host only, not the scheme: behind a hosting proxy the request reaches Node as http:// while the
	// page is https://, so a full origin compare would refuse every page of this site. The host is what
	// the browser and the proxy agree on. "null" (a sandboxed page, a file) is no URL: refused.
	if (origin !== null) {
		try {
			return new URL(origin).host === new URL(request.url).host;
		} catch {
			return false;
		}
	}
	return true;
}

/**
 * A plain 403 for a request from another site, a 415 for a body that is not JSON when `json` is asked
 * (a cross site form can send text/plain without a preflight, never application/json), or null to let
 * it through.
 */
export function crossSiteRefusal(
	request: Request,
	opts: { json: boolean },
): Response | null {
	if (!isSameOrigin(request)) return refuse(403, "Forbidden.");
	if (
		opts.json &&
		!/^application\/json\s*(;|$)/i.test(
			request.headers.get("content-type")?.trim() ?? "",
		)
	)
		return refuse(415, "Send JSON.");
	return null;
}
