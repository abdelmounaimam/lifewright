// Whose copy an answer or a request carries (x-book-owner): the phone keeps one logbook per person, and
// a copy written for one person is never accepted for another who signed in on the same browser since.

import { OWNER_HEADER } from "#/lib/device-owner";

export { OWNER_HEADER };

/** Null when the request says nothing, else whether the copy it carries is this person's. */
export function claimedOwnerMatches(
	request: Request,
	label: string,
): boolean | null {
	const raw = request.headers.get(OWNER_HEADER);
	if (raw == null) return null;
	try {
		return decodeURIComponent(raw) === label;
	} catch {
		return false;
	}
}

/** The owner header value for an answer (labels may be non ASCII). */
export const ownerHeaderValue = (label: string) => encodeURIComponent(label);

/** A JSON answer no cache keeps, naming its owner when it holds their data. */
export const answer = (
	status: number,
	body: unknown,
	owner?: string,
	headers: Record<string, string> = {},
) =>
	new Response(JSON.stringify(body), {
		status,
		headers: {
			"content-type": "application/json",
			"cache-control": "no-store",
			...(owner ? { [OWNER_HEADER]: ownerHeaderValue(owner) } : {}),
			...headers,
		},
	});
