// What runs around every request TanStack Start handles: pages, server routes, server functions. An
// app's src/start.ts is one line: export { startInstance } from "@lifewright/app/start".
// Static files never come here: src/nitro gives them their headers.

import {
	compressResponse,
	newNonce,
	serverFnPayloadRefusal,
} from "@lifewright/platform/http";
import {
	createCsrfMiddleware,
	createMiddleware,
	createStart,
} from "@tanstack/react-start";

import { currentServer } from "./server/current";

// First, before anything reads the body: a body over its cap is refused from its declared length, and
// a server function call without a session is refused before its arguments are parsed. Start parses
// the function id before this middleware runs (an empty one throws there), so the session and the
// id's shape are first checked by a Nitro middleware (src/nitro/server-fn.ts); the check here stays as
// a second line. Then the payload: Start parses it before any function middleware, so a call it cannot
// read is answered here with a plain 400 instead of a 500, the parser's message and a stack in the log.
const refuse = createMiddleware().server(
	async ({ request, pathname, handlerType, next }) => {
		const { bodyLimits, gate } = currentServer();
		const refused =
			bodyLimits.refuseBody(request, pathname, handlerType) ??
			gate.serverFnRefusal(request, handlerType);
		if (refused) return refused;
		if (handlerType === "serverFn") {
			const malformed = await serverFnPayloadRefusal(request);
			if (malformed) return malformed;
		}
		return next();
	},
);

// Security headers, with a fresh nonce per request for the page's inline scripts. The nonce goes into
// the request context, where the router reads it (src/client/router.ts).
const security = createMiddleware().server(async ({ next }) => {
	const nonce = newNonce();
	const result = await next({ context: { nonce } });
	// a response that brings its own policy keeps it (the OAuth sign-in page allows its form to
	// redirect to the connecting app)
	for (const [name, value] of Object.entries(
		currentServer().securityHeaders(nonce),
	))
		if (!result.response.headers.has(name))
			result.response.headers.set(name, value);
	return result;
});

// Outermost: the final response compressed when the client takes it, pages and server function answers
// alike; event streams and small bodies never.
const compress = createMiddleware().server(async ({ request, next }) => {
	const result = await next();
	const response = await compressResponse(request, result.response);
	return response === result.response ? result : { ...result, response };
});

// Defining a start instance replaces Start's defaults, so the CSRF check on server functions is named
// here: same-origin calls only.
const csrf = createCsrfMiddleware({
	filter: (ctx) => ctx.handlerType === "serverFn",
});

// Around every server function: an error not written for the person reaches the screen as one generic
// sentence, and the server log keeps the real one.
const hideServerErrors = createMiddleware({ type: "function" }).server(
	async ({ next }) => {
		try {
			return await next();
		} catch (err) {
			throw currentServer().errors.publicError(err);
		}
	},
);

export const startInstance = createStart(() => ({
	requestMiddleware: [compress, refuse, security, csrf],
	functionMiddleware: [hideServerErrors],
}));
