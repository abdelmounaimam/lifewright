// The handlers of the routes every app has. TanStack Start needs a file per route in the app; the file
// names one of these and holds nothing else:
//
//   export const Route = createFileRoute("/api/health")({ server: { handlers: health } });

import {
	crossSiteRefusal,
	GENERIC_ERROR,
	jsonResponse,
	loggable,
	readJsonBody,
} from "@lifewright/platform/http";

import { BUILD } from "../identity";
import { isSubscription, testPayload } from "../notifications";
import { currentServer } from "./current";

type Handler = (ctx: { request: Request }) => Response | Promise<Response>;

const NO_STORE = { headers: { "cache-control": "no-store" } };
const signInAgain = () => jsonResponse(401, { error: "Sign in again." });
const pushOff = () =>
	jsonResponse(503, { error: "Notifications are off on the server." });

const preflight: Handler = () => currentServer().oauth.preflight();

/** /api/health: the build and whether the database answers; 503 while it does not, so a deploy whose
 * migrations fail never takes the traffic. Public: no data. */
export const health = {
	GET: (async () => {
		const db = await currentServer().dbHealth();
		return Response.json(
			{ ok: db === "ok", version: BUILD.id, builtAt: BUILD.builtAt, db },
			{ ...NO_STORE, status: db === "ok" ? 200 : 503 },
		);
	}) satisfies Handler,
};

/** /api/version: the build deployed now, for the update check. Public. */
export const version = {
	GET: (() => Response.json(BUILD, NO_STORE)) satisfies Handler,
};

/** /api/backup: everything the app holds, for the lw command of the person, which has the token. GET
 * gives it, POST puts one back in its place, PUT brings a picture before that. */
export const backup = {
	GET: (({ request }) =>
		currentServer().backup.give(request)) satisfies Handler,
	POST: (({ request }) =>
		currentServer().backup.take(request)) satisfies Handler,
	PUT: (({ request }) =>
		currentServer().backup.takeFile(request)) satisfies Handler,
};

/** /api/computer: the work of the person's own computer, for its lw command, which has the token. GET
 * gives the requests that wait, POST takes what a run found, PATCH says that a request is taken or done. */
export const computer = {
	GET: (({ request }) =>
		currentServer().computer.waiting(request)) satisfies Handler,
	POST: (({ request }) =>
		currentServer().computer.take(request)) satisfies Handler,
	PATCH: (({ request }) =>
		currentServer().computer.change(request)) satisfies Handler,
};

/** /api/knowledge: what was distilled on the person's computer, given by its lw command, which has the
 * token. GET says what is held, PUT gives a subject (?subject=<id>), DELETE takes it back. */
export const knowledge = {
	GET: (({ request }) =>
		currentServer().knowledge.held(request)) satisfies Handler,
	PUT: (({ request }) =>
		currentServer().knowledge.take(request)) satisfies Handler,
	DELETE: (({ request }) =>
		currentServer().knowledge.takeBack(request)) satisfies Handler,
};

/** "Sign out everywhere": every device, Claude, and the notifications of the others. The device that asks is
 * the one in their hand: it stays signed in, with a new cookie. `endpoint` is the address of its own
 * notifications. */
async function signOutEverywhere(request: Request): Promise<Response> {
	const { access: a, sessions } = currentServer();
	const label = a.requestLabel(request);
	if (!label) return signInAgain();
	const { endpoint } = (await readJsonBody(request)) ?? {};
	try {
		await sessions.endAll(
			label,
			typeof endpoint === "string" ? endpoint : undefined,
		);
	} catch (err) {
		console.error("[access] sign out everywhere", loggable(err));
		return jsonResponse(500, { error: GENERIC_ERROR });
	}
	return jsonResponse(
		200,
		{ ok: true },
		{ "set-cookie": a.issueCookie(label) },
	);
}

/** /api/access: who is signed in (GET, with how to write dates and amounts for them), sign in with an
 * access code (POST), sign out (DELETE; DELETE ?everywhere for every device). */
export const access = {
	GET: (async ({ request }) => {
		const { access: a, viewer } = currentServer();
		const res = a.accessGet(request);
		const label = a.requestLabel(request);
		if (!label) return res;
		const answer = (await res.json()) as object;
		return Response.json(
			{ ...answer, viewer: viewer(label) },
			{ headers: res.headers },
		);
	}) satisfies Handler,
	POST: ((ctx) => currentServer().access.handlers.POST(ctx)) satisfies Handler,
	DELETE: ((ctx) => {
		const { request } = ctx;
		if (!new URL(request.url).searchParams.has("everywhere"))
			return currentServer().access.handlers.DELETE(ctx);
		return (
			crossSiteRefusal(request, { json: true }) ?? signOutEverywhere(request)
		);
	}) satisfies Handler,
};

/** /api/auth/google: to Google; 404 when Google sign-in is off. */
export const google = {
	GET: ((ctx) =>
		currentServer().google.startHandlers.GET(ctx)) satisfies Handler,
};

/** /api/auth/google/callback: back from Google, with a session or the reason there is none. */
export const googleCallback = {
	GET: ((ctx) =>
		currentServer().google.callbackHandlers.GET(ctx)) satisfies Handler,
};

/** /api/live: "something of yours changed", as server-sent events. Never the data. */
export const live = {
	GET: (({ request }) => {
		const server = currentServer();
		return server.live.stream(request, server.access.requestLabel(request));
	}) satisfies Handler,
};

const mcpHandler: Handler = ({ request }) => currentServer().handleMcp(request);

/** /api/mcp: the connector for Claude and other assistants, behind OAuth. */
export const mcp = {
	POST: mcpHandler,
	GET: mcpHandler,
	DELETE: mcpHandler,
	OPTIONS: mcpHandler,
};

/** Signed in, or 401. */
const signedIn =
	(answer: (owner: string, request: Request) => Promise<Response>): Handler =>
	({ request }) => {
		const owner = currentServer().access.requestLabel(request);
		return owner ? answer(owner, request) : signInAgain();
	};

/**
 * /api/push. GET: whether the server sends notifications, whether this device (its endpoint) gets them,
 * and the account's choices. PUT: this device gets them. DELETE: it does not any more. PATCH: a kind of
 * notification on or off, for the account.
 */
export const push = {
	GET: signedIn(async (owner, request) => {
		const server = currentServer();
		const keys = server.push.vapid();
		const endpoint = new URL(request.url).searchParams.get("endpoint");
		const sub = endpoint
			? (await server.push.readSubs(owner)).find((s) => s.endpoint === endpoint)
			: undefined;
		return jsonResponse(200, {
			enabled: Boolean(keys),
			publicKey: keys?.publicKey ?? null,
			device: sub ? sub.prefs.on : null,
			kinds: await server.notifications.choices(owner),
		});
	}),
	PUT: signedIn(async (owner, request) => {
		const server = currentServer();
		if (!server.push.vapid()) return pushOff();
		const body = await readJsonBody(request);
		if (!body || !isSubscription(body.subscription))
			return jsonResponse(400, { error: "Invalid subscription" });
		await server.push.saveSub(owner, body.subscription, { on: true });
		return jsonResponse(200, { ok: true });
	}),
	PATCH: signedIn(async (owner, request) => {
		const body = await readJsonBody(request);
		const kinds =
			typeof body?.kind === "string" && typeof body.on === "boolean"
				? await currentServer().notifications.choose(owner, body.kind, body.on)
				: null;
		return kinds
			? jsonResponse(200, { kinds })
			: jsonResponse(400, { error: "No such notification" });
	}),
	DELETE: signedIn(async (owner, request) => {
		const body = await readJsonBody(request);
		if (typeof body?.endpoint !== "string" || body.endpoint.length > 2000)
			return jsonResponse(400, { error: "No endpoint" });
		await currentServer().push.removeSub(owner, body.endpoint);
		return jsonResponse(200, { ok: true });
	}),
};

/** /api/push/send-test: one notification to this device, whatever the account's choices. */
export const pushTest = {
	POST: signedIn(async (owner, request) => {
		const server = currentServer();
		if (!server.push.vapid()) return pushOff();
		const endpoint = (await readJsonBody(request))?.endpoint;
		if (typeof endpoint !== "string")
			return jsonResponse(400, { error: "No endpoint" });
		const sent = await server.push.pushTo(
			owner,
			(s) => s.endpoint === endpoint,
			testPayload(),
			{ TTL: 300, urgency: "high" },
		);
		return sent
			? jsonResponse(200, { ok: true })
			: jsonResponse(404, {
					error:
						"This device isn’t subscribed anymore. Turn notifications off and on again.",
				});
	}),
};

const oneFile = signedIn(async (owner, request) => {
	const id = new URL(request.url).pathname.split("/").at(-1) ?? "";
	return (await currentServer().as(owner)).files.give(request, id);
});

/** /api/files/<id>: a picture of the person signed in, and of nobody else. */
export const file = { GET: oneFile, HEAD: oneFile };

/** /api/files: keeps the picture that is the body of the request, cleaned, and answers { id, type, size }.
 * Then a server function of the app writes the id in a row. An app that does not say how a picture is
 * cleaned takes none. */
export const files = {
	POST: signedIn(async (owner, request) => {
		const server = currentServer();
		const refused = crossSiteRefusal(request, { json: false });
		if (refused) return refused;
		if (!server.takesFiles)
			return jsonResponse(404, { error: "This app takes no picture." });
		const mine = (await server.as(owner)).files;
		try {
			const { id, type, size } = await mine.put(await mine.receive(request));
			return jsonResponse(200, { id, type, size });
		} catch (err) {
			if (!server.errors.isForThePerson(err)) {
				console.error("[files]", loggable(err));
				return jsonResponse(500, { error: GENERIC_ERROR });
			}
			return jsonResponse(422, { error: err.message });
		}
	}),
};

// ---- OAuth, for the connector ----

/** /oauth/register: a client registers itself (RFC 7591). */
export const oauthRegister = {
	POST: (({ request }) =>
		currentServer().oauth.register(request)) satisfies Handler,
	OPTIONS: preflight,
};

/** /oauth/authorize: the page where the person signs in and allows the client. */
export const oauthAuthorize = {
	GET: (({ request }) =>
		currentServer().oauth.authorizeGet(request)) satisfies Handler,
	POST: (({ request }) =>
		currentServer().oauth.authorizePost(request)) satisfies Handler,
};

/** /oauth/token: a code with its PKCE verifier, or a refresh token, for tokens. */
export const oauthToken = {
	POST: (({ request }) =>
		currentServer().oauth.token(request)) satisfies Handler,
	OPTIONS: preflight,
};

/** /.well-known/oauth-authorization-server (RFC 8414), with or without the resource's path, and
 * /.well-known/openid-configuration for the clients that look there first. */
export const authorizationServer = {
	GET: (({ request }) =>
		currentServer().oauth.authorizationServer(request)) satisfies Handler,
	OPTIONS: preflight,
};

/** /.well-known/oauth-protected-resource (RFC 9728), with or without the resource's path. */
export const protectedResource = {
	GET: (({ request }) =>
		currentServer().oauth.protectedResource(request)) satisfies Handler,
	OPTIONS: preflight,
};
