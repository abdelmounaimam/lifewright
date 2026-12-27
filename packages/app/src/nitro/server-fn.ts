// On every path, before TanStack Start.
//
// First, what was ended is known: a cookie says who, and only the database says that it was signed out
// everywhere since. Read once, at the first request; until it can be, nobody is let in on their word.
//
// Then a server function call without a session, or to a path that names no function, gets a plain answer
// instead of a 500 and a stack in the log.

import { plainResponse } from "@lifewright/platform/http";
import { serverFnMiddleware } from "@lifewright/platform/nitro";

import { currentServer } from "../server/current";

/** A session, a token, or the way to get one. */
const saysWho = (request: Request, label: string | null) =>
	label !== null ||
	request.headers.has("authorization") ||
	new URL(request.url).pathname.startsWith("/oauth/");

export default serverFnMiddleware(async (request) => {
	const { access, gate, sessions } = currentServer();
	if (saysWho(request, access.requestLabel(request)))
		try {
			await sessions.ready();
		} catch {
			return plainResponse(
				503,
				"The app cannot read what it holds. Try again in a minute.",
			);
		}
	return gate.serverFnGuard(request);
});
