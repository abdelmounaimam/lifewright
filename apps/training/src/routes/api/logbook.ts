import {
	crossSiteRefusal,
	loggable,
	readTextBody,
} from "@lifewright/platform/http";
import { createFileRoute } from "@tanstack/react-router";

import { type Logbook, logbookTag } from "#/gym/types";
import { server } from "#/server/app.server";
import { isLogbook, readLogbook, writeLogbook } from "#/server/logbook.server";
import {
	answer,
	claimedOwnerMatches,
	OWNER_HEADER,
	ownerHeaderValue,
} from "#/server/owner-header.server";

// The signed in person's logbook. Every answer names its owner (x-book-owner): the app keeps one copy
// per owner and never merges one into another. A PUT must say whose copy it carries: a copy written
// for another label (someone else signed in on the same browser since) is refused, never merged.
/** Years of training stay far below this. */
const MAX_BODY = 8_000_000;

// A read says what the phone already holds (If-None-Match, the tag of its own copy): the same on the
// server answers 304 with no body. The phone asks every few seconds while a workout is open, to show
// what the assistant writes through the MCP server.
const tagOf = (book: Logbook) => `"${logbookTag(book)}"`;
const unchanged = (owner: string, tag: string) =>
	new Response(null, {
		status: 304,
		headers: {
			"cache-control": "no-store",
			[OWNER_HEADER]: ownerHeaderValue(owner),
			etag: tag,
		},
	});

// the database is down: the device keeps its copy and tries again later, nothing is merged into an
// empty logbook
function unavailable(err: unknown) {
	console.error("[logbook] not available", loggable(err));
	return answer(503, { error: "Your logbook is unavailable for now." });
}

export const Route = createFileRoute("/api/logbook")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const access = server.access.readAccess(request.headers.get("cookie"));
				if (!access) return answer(401, { error: "Sign in again." });
				try {
					const book = await readLogbook(await server.getDb(), access.label);
					const tag = tagOf(book);
					// a proxy may have made the tag weak (W/"…") on the way out
					const held = request.headers.get("if-none-match");
					if (held?.replace(/^W\//, "") === tag)
						return unchanged(access.label, tag);
					return answer(200, book, access.label, { etag: tag });
				} catch (err) {
					return unavailable(err);
				}
			},
			PUT: async ({ request }) => {
				const refused = crossSiteRefusal(request, { json: true });
				if (refused) return refused;
				const access = server.access.readAccess(request.headers.get("cookie"));
				if (!access) return answer(401, { error: "Sign in again." });
				const claim = claimedOwnerMatches(request, access.label);
				// a copy that does not say whose it is may be another person's: it is never merged
				if (claim === null)
					return answer(
						428,
						{ error: "Update the app to sync." },
						access.label,
					);
				if (!claim)
					return answer(
						409,
						{ error: "This copy belongs to another account." },
						access.label,
					);
				const text = await readTextBody(request, MAX_BODY);
				if (text == null) return answer(413, { error: "Logbook too large" });
				let body: unknown;
				try {
					body = JSON.parse(text);
				} catch {
					return answer(400, { error: "Invalid JSON" });
				}
				if (!isLogbook(body)) return answer(400, { error: "Not a logbook" });
				try {
					return answer(
						200,
						await writeLogbook(await server.getDb(), access.label, body),
						access.label,
					);
				} catch (err) {
					return unavailable(err);
				}
			},
		},
	},
});
