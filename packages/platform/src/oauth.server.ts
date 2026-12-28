// OAuth 2.1 for the MCP server, as the MCP spec asks: any assistant that speaks MCP registers
// itself (dynamic client registration), sends the person here to sign in with their app access code
// (the same code as on the phone), and gets short tokens bound to that code's label. PKCE (S256)
// always, public clients welcome, refresh tokens rotated (a rotated one presented again revokes its
// client), everything stored hashed (sha256) in Postgres: oauth_clients and oauth_tokens (the app's
// first migration), oauth_codes (a later one: ten minutes, single use, so a deploy overlap does not
// break a sign-in; one presented twice revokes its client too). A token says which access code it was
// given under (`mark` of access.server.ts): a new code ends it. With Google sign-in on (google/google.server.ts), the page also offers "Continue
// with Google", which comes back to the same authorize request signed in; the person then allows the
// client as their label, as with any session.
//
// Abuse: registration is rate limited and never evicts a client that still has live tokens; wrong
// access codes share the app's sign-in budget (accessCodeFailures, access.server.ts); bodies are capped at 16 KB;
// redirect URIs must match an allow list (OAUTH_REDIRECT_ALLOW, default: DEFAULT_REDIRECT_ALLOW below).
//
// Each app with an MCP server builds it once, with its name and what its MCP tools may do (the
// consent page says it), and its routes call what this returns:
//
//   export const oauth = createOAuth({ app: "Food", consent: "read and log your food", config, access, getDb,
//     tables: { oauthClients, oauthTokens, oauthCodes } });
//
// An app with an account directory (access.server.ts) has no access code: the page offers Google, and
// the app's own ways in (`signInLinks`), then "Allow, as <name>" for the account signed in, unless the
// app refuses that account (`canAuthorize`: one waiting for approval). Its MCP endpoint may live at
// another path than /api/mcp (`resourcePath`), and its tokens are bound to that address.
// Client ID metadata documents are not supported: clients register themselves (RFC 7591).
//
// Endpoints (routes in the app's src/routes):
//   /.well-known/oauth-protected-resource[/api/mcp]   which authorization server guards /api/mcp
//   /.well-known/oauth-authorization-server           the endpoints below
//   /oauth/register   POST  dynamic client registration (RFC 7591)
//   /oauth/authorize  GET   sign-in page; POST the access code → redirect with a code
//   /oauth/token      POST  code (+ PKCE verifier) or refresh token → tokens

import crypto from "node:crypto";

import {
	and,
	asc,
	count,
	eq,
	gt,
	inArray,
	isNotNull,
	isNull,
	lt,
	notInArray,
} from "drizzle-orm";

import { type PlatformAccess, TOO_MANY } from "./access.server";
import type { PlatformConfig } from "./config.server";
import type { Db, Schema } from "./db/client.server";
import type { OAuthTables } from "./db/schema";
import { googleSignInHref } from "./google/errors";
import { FORM_MAX } from "./http/body-limit";
import { readTextBody } from "./http/json-body";
import { clientNetwork, createLimiter } from "./http/rate-limit";
import { isSameOrigin } from "./http/same-origin";

export const MAX_CLIENTS = 200;

/** Google's mark, inline (the page loads nothing from elsewhere). */
const GOOGLE_LOGO =
	'<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
export const SCOPE = "mcp";
/** Where an app's MCP endpoint lives, unless it says otherwise (`resourcePath`). */
export const DEFAULT_RESOURCE_PATH = "/api/mcp";
/** The protected resource: the app's MCP endpoint. */
export const resourceUrl = (base: string, path = DEFAULT_RESOURCE_PATH) =>
	`${base}${path}`;

/**
 * Where an assistant may send the person back. An app has a few people and a few known assistants, so an
 * allow list. An entry without a path is an origin, `:*` stands for any port; an entry with a path, or with
 * a scheme of its own (cursor://), is that exact address. OAUTH_REDIRECT_ALLOW (comma separated) replaces
 * the default, e.g. "https://claude.ai,https://assistant.example/oauth/callback,http://localhost:*".
 *
 * An assistant that runs on the person's computer (Claude Code, Codex, opencode, Gemini CLI, VS Code)
 * listens there for the answer: localhost, 127.0.0.1 and [::1] are the address of the very device that shows
 * the page, so nobody elsewhere receives anything.
 */
export const DEFAULT_REDIRECT_ALLOW = [
	"https://claude.ai",
	"https://claude.com",
	"https://chatgpt.com",
	"https://chat.openai.com",
	// Cursor names these two and a localhost one when it registers: its app, and its agents online
	"cursor://anysphere.cursor-mcp/oauth/callback",
	"https://www.cursor.com/agents/mcp/oauth/callback",
	"http://localhost:*",
	"http://127.0.0.1:*",
	"http://[::1]:*",
];

const isWeb = (u: URL) => u.protocol === "https:" || u.protocol === "http:";
const isLoopback = (u: URL) =>
	u.protocol === "http:" &&
	["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);

/** What an app with an MCP server gives its OAuth server. */
export type OAuthOptions<S extends Schema> = {
	/** the app's name, as the consent page and the metadata show it ("Food") */
	app: string;
	/** what the connecting client may do, completing "<who> wants to …" on the consent page */
	consent: string;
	config: PlatformConfig;
	/**
	 * who may sign in: the label check, the code check, the session, the shared sign-in budget, whether
	 * Google sign-in is on (the page then offers it next to the access code), whether there are access
	 * codes at all, and the name shown for a label
	 */
	access: Pick<
		PlatformAccess,
		| "accessCodeFailures"
		| "codesEnabled"
		| "displayName"
		| "endedAt"
		| "googleEnabled"
		| "isLabel"
		| "labelForCode"
		| "mark"
		| "readSession"
	>;
	getDb: () => Promise<Db<S>>;
	/** the app's oauth_clients, oauth_tokens and oauth_codes (infraTables of @lifewright/platform/db/schema) */
	tables: OAuthTables;
	/** the path of the app's MCP endpoint, the protected resource (default /api/mcp) */
	resourcePath?: string;
	/**
	 * Whether this signed-in label may allow a client: null to allow, else the sentence the page shows
	 * instead of the Allow button (an account waiting for approval). Asked on the page and on the post.
	 */
	canAuthorize?: (label: string) => Promise<string | null>;
	/** the app's other ways to sign in, offered to someone not signed in, each coming back to `next` */
	signInLinks?: (next: string) => { label: string; href: string }[];
};

export function createOAuth<S extends Schema>(o: OAuthOptions<S>) {
	const { oauthClients, oauthTokens, oauthCodes } = o.tables;
	const {
		accessCodeFailures,
		codesEnabled,
		displayName,
		endedAt,
		googleEnabled,
		isLabel,
		labelForCode,
		mark,
		readSession,
	} = o.access;
	const baseUrl = o.config.baseUrl;
	const resourcePath = o.resourcePath ?? DEFAULT_RESOURCE_PATH;
	/** This app's protected resource on `base`. */
	const resourceOf = (base: string) => resourceUrl(base, resourcePath);

	/** OAuth dynamic client registrations: 10 per address per hour, 50 per hour from everyone. */
	const registrations = createLimiter({
		name: "OAuth client registrations",
		perKey: 10,
		windowMs: 60 * 60 * 1000,
		globalPerHour: 50,
	});

	const ACCESS_TTL = 60 * 60; // seconds
	const REFRESH_TTL = 90 * 24 * 60 * 60;
	const CODE_TTL_MS = 10 * 60 * 1000;
	/** past this many clients, registration evicts stale ones (older than a day, no live token) */
	const STALE_CLIENT_MS = 24 * 60 * 60 * 1000;
	/** a rotated refresh token presented again within this delay is a client's own race, not a theft */
	const REUSE_GRACE_MS = 10_000;

	const same = (a: string, b: string) =>
		a.replace(/\/+$/, "") === b.replace(/\/+$/, "");

	const sha = (s: string) =>
		crypto.createHash("sha256").update(s).digest("hex");
	const random = (bytes = 32) =>
		crypto.randomBytes(bytes).toString("base64url");

	// ---- storage ----

	type Client = {
		client_id: string;
		client_name?: string;
		redirect_uris: string[];
		/** "none": public client (PKCE only); otherwise a secret is checked at the token endpoint */
		auth: "none" | "client_secret_post" | "client_secret_basic";
		/** sha256 hex of the secret */
		secret?: string;
		created: number;
	};

	async function getClient(id: string): Promise<Client | null> {
		if (!id || id.length > 100) return null;
		const db = await o.getDb();
		const [row] = await db
			.select()
			.from(oauthClients)
			.where(eq(oauthClients.clientId, id));
		if (!row) return null;
		return {
			client_id: row.clientId,
			client_name: row.clientName ?? undefined,
			redirect_uris: Array.isArray(row.redirectUris) ? row.redirectUris : [],
			auth: row.auth,
			secret: row.secretHash ?? undefined,
			created: row.createdAt.getTime(),
		};
	}

	async function saveClient(c: Client) {
		const db = await o.getDb();
		await db.insert(oauthClients).values({
			clientId: c.client_id,
			clientName: c.client_name ?? null,
			redirectUris: c.redirect_uris,
			auth: c.auth,
			secretHash: c.secret ?? null,
			createdAt: new Date(c.created),
		});
		await evictStaleClients();
	}

	/**
	 * Past MAX_CLIENTS, the oldest stale clients go: registered more than a day ago and holding no live
	 * token (an unexpired access token, or a refresh token not yet rotated). A connected assistant
	 * is never evicted, however many registrations come after it; the table may then stay above the cap,
	 * and the registration rate limit bounds how far.
	 */
	async function evictStaleClients(now = Date.now()) {
		const db = await o.getDb();
		const [{ n }] = await db.select({ n: count() }).from(oauthClients);
		if (n <= MAX_CLIENTS) return 0;
		const live = db
			.select({ id: oauthTokens.clientId })
			.from(oauthTokens)
			.where(
				and(
					gt(oauthTokens.expiresAt, new Date(now)),
					isNull(oauthTokens.rotatedAt),
				),
			);
		const stale = db
			.select({ id: oauthClients.clientId })
			.from(oauthClients)
			.where(
				and(
					lt(oauthClients.createdAt, new Date(now - STALE_CLIENT_MS)),
					notInArray(oauthClients.clientId, live),
				),
			)
			.orderBy(asc(oauthClients.createdAt))
			.limit(n - MAX_CLIENTS);
		const gone = await db
			.delete(oauthClients)
			.where(inArray(oauthClients.clientId, stale))
			.returning({ id: oauthClients.clientId });
		return gone.length;
	}

	// ---- responses ----

	const CORS = {
		"access-control-allow-origin": "*",
		"access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
		"access-control-allow-headers":
			"authorization, content-type, mcp-protocol-version, mcp-session-id",
		"access-control-expose-headers": "www-authenticate, mcp-session-id",
	};
	const preflight = () => new Response(null, { status: 204, headers: CORS });
	const json = (
		status: number,
		body: unknown,
		extra: Record<string, string> = {},
	) =>
		new Response(JSON.stringify(body), {
			status,
			headers: {
				"content-type": "application/json",
				"cache-control": "no-store",
				...CORS,
				...extra,
			},
		});
	const oauthError = (status: number, error: string, description: string) =>
		json(status, { error, error_description: description });

	// ---- metadata ----

	function protectedResource(request: Request) {
		const base = baseUrl(request);
		return json(200, {
			resource: resourceOf(base),
			authorization_servers: [base],
			scopes_supported: [SCOPE],
			bearer_methods_supported: ["header"],
			resource_name: o.app,
		});
	}

	function authorizationServer(request: Request) {
		const base = baseUrl(request);
		return json(200, {
			issuer: base,
			authorization_endpoint: `${base}/oauth/authorize`,
			token_endpoint: `${base}/oauth/token`,
			registration_endpoint: `${base}/oauth/register`,
			scopes_supported: [SCOPE],
			response_types_supported: ["code"],
			response_modes_supported: ["query"],
			grant_types_supported: ["authorization_code", "refresh_token"],
			code_challenge_methods_supported: ["S256"],
			token_endpoint_auth_methods_supported: [
				"none",
				"client_secret_post",
				"client_secret_basic",
			],
			client_id_metadata_document_supported: false,
		});
	}

	/** The 401 an MCP request without a valid token gets: it tells the client where to sign in. */
	function unauthorized(request: Request, hadToken: boolean) {
		const base = baseUrl(request);
		const meta = `${base}/.well-known/oauth-protected-resource${resourcePath}`;
		return json(
			401,
			{ error: hadToken ? "invalid_token" : "unauthorized" },
			{
				"www-authenticate": `Bearer resource_metadata="${meta}"${hadToken ? ', error="invalid_token"' : ""}, scope="${SCOPE}"`,
			},
		);
	}

	// ---- registration ----

	function redirectAllow() {
		const allow = (o.config.env("OAUTH_REDIRECT_ALLOW") ?? "")
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		return allow.length ? allow : DEFAULT_REDIRECT_ALLOW;
	}

	function allowedBy(u: URL, entry: string) {
		const anyPort = entry.endsWith(":*");
		let e: URL;
		try {
			e = new URL(anyPort ? entry.slice(0, -2) : entry);
		} catch {
			return false;
		}
		if (!isWeb(e) || e.pathname !== "/") return u.href === e.href;
		return (
			u.protocol === e.protocol &&
			u.hostname === e.hostname &&
			(anyPort || u.port === e.port)
		);
	}

	/** A redirect URI this server accepts: on the allow list, no fragment, no credentials. */
	function okRedirect(uri: unknown): uri is string {
		if (typeof uri !== "string" || uri.length > 500) return false;
		try {
			const u = new URL(uri);
			if (u.hash || u.username || u.password) return false;
			return redirectAllow().some((entry) => allowedBy(u, entry));
		} catch {
			return false;
		}
	}

	/**
	 * Whether the client registered this address. On the person's own computer the port may differ: a
	 * program takes the one that is free when it asks (RFC 8252, 7.3; VS Code registers http://127.0.0.1/).
	 */
	function isRegistered(client: Client, uri: string) {
		if (client.redirect_uris.includes(uri)) return true;
		const withoutPort = (address: string) => {
			if (!URL.canParse(address)) return null;
			const u = new URL(address);
			if (!isLoopback(u)) return null;
			u.port = "";
			return u.href;
		};
		const asked = withoutPort(uri);
		return (
			asked !== null &&
			client.redirect_uris.some((known) => withoutPort(known) === asked)
		);
	}

	const tooLarge = () => oauthError(413, "invalid_request", "Too large.");

	async function register(request: Request) {
		const ip = clientNetwork(request);
		if (registrations.blocked(ip))
			return json(
				429,
				{
					error: "temporarily_unavailable",
					error_description: "Too many registrations. Try again later.",
				},
				{ "retry-after": "3600" },
			);
		const text = await readTextBody(request, FORM_MAX);
		if (text === null) return tooLarge();
		registrations.hit(ip);
		let body: Record<string, unknown>;
		try {
			body = JSON.parse(text);
		} catch {
			return oauthError(400, "invalid_client_metadata", "Body must be JSON.");
		}
		// an assistant names every address it may use, one for each place it runs: the ones that are not
		// allowed here are left out, and the answer says which are kept (RFC 7591, 3.2.1)
		const named = body?.redirect_uris;
		const uris =
			Array.isArray(named) && named.length <= 10
				? named.filter((u) => okRedirect(u))
				: [];
		if (!uris.length)
			return oauthError(
				400,
				"invalid_redirect_uri",
				"redirect_uris: 1 to 10 URLs, one at least on this server's allow list (see OAUTH_REDIRECT_ALLOW).",
			);
		// a value that is not one of the two names (absent, or not text) means no secret
		const method = body.token_endpoint_auth_method;
		const auth: Client["auth"] =
			method === "client_secret_post" || method === "client_secret_basic"
				? method
				: "none";
		const client: Client = {
			client_id: random(18),
			client_name:
				typeof body.client_name === "string"
					? body.client_name.slice(0, 100)
					: undefined,
			redirect_uris: uris,
			auth,
			created: Date.now(),
		};
		let secret: string | undefined;
		if (auth !== "none") {
			secret = random(32);
			client.secret = sha(secret);
		}
		await saveClient(client);
		return json(201, {
			client_id: client.client_id,
			client_id_issued_at: Math.floor(client.created / 1000),
			...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
			client_name: client.client_name,
			redirect_uris: client.redirect_uris,
			token_endpoint_auth_method: auth,
			grant_types: ["authorization_code", "refresh_token"],
			response_types: ["code"],
			scope: SCOPE,
		});
	}

	// ---- the sign-in page ----

	type AuthParams = {
		client_id: string;
		redirect_uri: string;
		state: string;
		code_challenge: string;
		code_challenge_method: string;
		scope: string;
		resource: string;
		response_type: string;
	};
	const PARAMS: (keyof AuthParams)[] = [
		"client_id",
		"redirect_uri",
		"state",
		"code_challenge",
		"code_challenge_method",
		"scope",
		"resource",
		"response_type",
	];
	const read = (get: (k: string) => string | null): AuthParams =>
		Object.fromEntries(PARAMS.map((k) => [k, get(k) ?? ""])) as AuthParams;

	const esc = (s: string) =>
		s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

	function page(title: string, body: string, formTo?: string, status = 200) {
		const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>
:root{color-scheme:light dark;--bg:#f7f7f5;--fg:#16171a;--muted:#62646b;--card:#fff;--line:#e3e3df;--accent:#3d3fa8;--accent-fg:#fff;--err:#b42318}
@media (prefers-color-scheme:dark){:root{--bg:#0c0c0e;--fg:#ededef;--muted:#a1a2a9;--card:#151518;--line:#2a2a2f;--accent:#a5a7f0;--accent-fg:#101024;--err:#ff8a80}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,sans-serif;padding:16px}
main{width:100%;max-width:400px;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:28px}
h1{font-size:22px;margin:0 0 8px}p{margin:0 0 16px;color:var(--muted)}b{color:var(--fg)}
label{display:block;font-size:14px;margin:0 0 6px}input[type=password]{width:100%;font:inherit;padding:12px 14px;border-radius:12px;border:1px solid var(--line);background:transparent;color:inherit}
button{width:100%;font:inherit;font-weight:600;padding:12px;border-radius:999px;border:0;background:var(--accent);color:var(--accent-fg);margin-top:16px;cursor:pointer}
button.ghost{background:transparent;color:var(--fg);border:1px solid var(--line)}a.google{display:flex;align-items:center;justify-content:center;gap:10px;font-weight:600;padding:12px;border-radius:999px;border:1px solid var(--line);color:var(--fg);text-decoration:none;margin-top:16px}a.google svg{width:18px;height:18px}.err{color:var(--err)}.small{font-size:13px}.host{font-size:18px;word-break:break-all}hr{border:0;border-top:1px solid var(--line);margin:20px 0}
</style></head><body><main>${body}</main></body></html>`;
		let origin = "";
		if (formTo && URL.canParse(formTo)) {
			const to = new URL(formTo);
			// a policy cannot name the origin of cursor:// nor of [::1]: their scheme stands for them
			origin =
				isWeb(to) && !to.hostname.startsWith("[") ? to.origin : to.protocol;
		}
		return new Response(html, {
			status,
			headers: {
				"content-type": "text/html; charset=utf-8",
				"cache-control": "no-store",
				// the form posts here, then the answer redirects to the client: both must be allowed
				"content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'${origin ? ` ${origin}` : ""}; frame-ancestors 'none'; base-uri 'none'`,
				"referrer-policy": "no-referrer",
			},
		});
	}

	const fail = (message: string) =>
		page(
			"Cannot connect",
			`<h1>Cannot connect</h1><p class="err">${esc(message)}</p>`,
			undefined,
			400,
		);

	/** Checks every parameter: the client when they are all right, else the page or redirect to answer with. */
	async function check(
		p: AuthParams,
		base: string,
	): Promise<{ client: Client } | Response> {
		const client = await getClient(p.client_id);
		if (!client)
			return fail(
				"This assistant is not registered here. Remove the connector and add it again.",
			);
		if (!isRegistered(client, p.redirect_uri))
			return fail(
				"The return address does not match the one this assistant registered.",
			);
		// a client registered under a wider OAUTH_REDIRECT_ALLOW than today's
		if (!okRedirect(p.redirect_uri))
			return fail(
				"The return address of this assistant is not allowed on this server.",
			);
		// from here on, errors go back to the client
		const back = (error: string, description: string) =>
			redirect(p.redirect_uri, {
				error,
				error_description: description,
				state: p.state,
			});
		if (p.response_type !== "code")
			return back("unsupported_response_type", "Only code.");
		if (!p.code_challenge || p.code_challenge_method !== "S256")
			return back("invalid_request", "PKCE with S256 is required.");
		if (p.resource && !same(p.resource, resourceOf(base)))
			return back("invalid_target", "Unknown resource.");
		if (p.scope && !p.scope.split(" ").every((s) => s === SCOPE))
			return back("invalid_scope", `Only “${SCOPE}”.`);
		return { client };
	}

	function redirect(uri: string, params: Record<string, string>) {
		const u = new URL(uri);
		for (const [k, v] of Object.entries(params))
			if (v) u.searchParams.set(k, v);
		return new Response(null, {
			status: 302,
			headers: { location: u.toString(), "cache-control": "no-store" },
		});
	}

	/**
	 * Who asks, first by where the access goes, which was checked against the allow list; the name after it
	 * is whatever the client chose to call itself.
	 */
	function whoAsks(p: AuthParams, client: Client) {
		const to = new URL(p.redirect_uri);
		const [where, from] = isLoopback(to)
			? ["A program on this computer", "on this computer"]
			: isWeb(to)
				? [to.host, `from ${to.host}`]
				: [
						`The ${to.protocol.slice(0, -1)} app on this computer`,
						"on this computer",
					];
		return `<p><b class="host">${esc(where)}</b> wants to ${o.consent}.</p>
<p class="small">It calls itself “${esc(client.client_name || "An assistant")}”. Allow only if you started this ${esc(from)}.</p>`;
	}

	async function signInPage(
		p: AuthParams,
		client: Client,
		request: Request,
		error?: string,
	) {
		const session = await readSession(request.headers.get("cookie"));
		if (!codesEnabled())
			return accountPage(p, client, session?.label ?? null, error);
		const hidden = PARAMS.map(
			(k) => `<input type="hidden" name="${k}" value="${esc(p[k])}">`,
		).join("");
		const body = `<h1>Connect ${o.app}</h1>
${whoAsks(p, client)}
${error ? `<p class="err">${esc(error)}</p>` : ""}
${
	session
		? `<form method="post">${hidden}<input type="hidden" name="use_session" value="1"><button type="submit">Allow, as ${esc(await displayName(session.label))}</button></form><hr><p class="small">Or with another access code:</p>`
		: ""
}
<form method="post">${hidden}<label for="code">Your access code</label><input id="code" name="access_code" type="password" autocomplete="current-password" required autofocus><button type="submit"${session ? ' class="ghost"' : ""}>Allow</button></form>
${!session && googleEnabled() ? googleLink(p) : ""}
<p class="small" style="margin-top:16px">The same code you use to open the app. You can disconnect any time from the assistant you are connecting.</p>`;
		return page(`Connect ${o.app}`, body, p.redirect_uri, error ? 401 : 200);
	}

	/** This same authorize request, as a path of this site: where a sign-in comes back to. */
	const authorizePath = (p: AuthParams) =>
		`/oauth/authorize?${new URLSearchParams(PARAMS.filter((k) => p[k]).map((k) => [k, p[k]]))}`;

	/**
	 * "Continue with Google": the app's Google sign-in, which comes back to this same authorize request
	 * signed in; the person then allows the client as their label, as with a session.
	 */
	function googleLink(p: AuthParams) {
		const href = googleSignInHref(authorizePath(p));
		return `<hr><a class="google" href="${esc(href)}">${GOOGLE_LOGO}<span>Continue with Google</span></a>`;
	}

	/**
	 * The page of an app with an account directory: no access code. Signed in, "Allow, as <name>", or
	 * the app's refusal for that account; signed out, Google and the app's own ways to sign in.
	 */
	async function accountPage(
		p: AuthParams,
		client: Client,
		label: string | null,
		error?: string,
	) {
		const hidden = PARAMS.map(
			(k) => `<input type="hidden" name="${k}" value="${esc(p[k])}">`,
		).join("");
		const refusal = label ? await refusalFor(label) : null;
		let action: string;
		if (label && !refusal)
			action = `<form method="post">${hidden}<input type="hidden" name="use_session" value="1"><button type="submit">Allow, as ${esc(await displayName(label))}</button></form>`;
		else if (label) action = `<p class="err">${esc(refusal ?? "")}</p>`;
		else {
			const links = (o.signInLinks?.(authorizePath(p)) ?? [])
				.map(
					(l) =>
						`<a class="google" href="${esc(l.href)}"><span>${esc(l.label)}</span></a>`,
				)
				.join("");
			action = `<p>Sign in with the account you use in ${esc(o.app)} first.</p>${googleEnabled() ? googleLink(p) : ""}${links}`;
		}
		const body = `<h1>Connect ${o.app}</h1>
${whoAsks(p, client)}
${error ? `<p class="err">${esc(error)}</p>` : ""}
${action}
<p class="small" style="margin-top:16px">You can disconnect any time from the assistant you are connecting.</p>`;
		return page(`Connect ${o.app}`, body, p.redirect_uri, error ? 401 : 200);
	}

	/** The app's refusal of a signed-in label (canAuthorize), or null when it may allow the client. */
	const refusalFor = async (label: string) =>
		o.canAuthorize ? o.canAuthorize(label) : null;

	async function authorizeGet(request: Request) {
		const url = new URL(request.url);
		const p = read((k) => url.searchParams.get(k));
		const ok = await check(p, baseUrl(request));
		if (ok instanceof Response) return ok;
		return signInPage(p, ok.client, request);
	}

	async function authorizePost(request: Request) {
		// this site's own page only. SameSite=Lax keeps the cookie off a POST from elsewhere, but another
		// site could still send wrong codes from the person's browser until they are locked out.
		if (!isSameOrigin(request))
			return page(
				"Cannot connect",
				'<h1>Cannot connect</h1><p class="err">This request came from another site.</p>',
				undefined,
				403,
			);
		// the sign-in form posts application/x-www-form-urlencoded
		const text = await readTextBody(request, FORM_MAX);
		if (text === null)
			return page(
				"Cannot connect",
				'<h1>Cannot connect</h1><p class="err">Request too large.</p>',
				undefined,
				413,
			);
		const form = new URLSearchParams(text);
		const p = read((k) => form.get(k));
		const base = baseUrl(request);
		const ok = await check(p, base);
		if (ok instanceof Response) return ok;

		let label: string | null = null;
		if (form.get("use_session") === "1") {
			label = (await readSession(request.headers.get("cookie")))?.label ?? null;
			const refusal = label ? await refusalFor(label) : null;
			if (refusal)
				return page(
					"Cannot connect",
					`<h1>Cannot connect</h1><p class="err">${esc(refusal)}</p>`,
					undefined,
					403,
				);
		} else {
			// the app's sign-in budget: a refused address is refused before its code is looked at
			const blocked = accessCodeFailures.blockedBy(request);
			if (blocked)
				return signInPage(
					p,
					ok.client,
					request,
					blocked === "global" ? TOO_MANY.app : TOO_MANY.address,
				);
			const code = form.get("access_code") ?? "";
			label = code ? labelForCode(code) : null;
			if (label) accessCodeFailures.clear(request);
			else {
				accessCodeFailures.hit(request);
				return signInPage(
					p,
					ok.client,
					request,
					"That access code is not valid.",
				);
			}
		}
		if (!label)
			return signInPage(
				p,
				ok.client,
				request,
				codesEnabled()
					? "Sign in again with your access code."
					: "Sign in again.",
			);

		const code = random(32);
		const db = await o.getDb();
		// expired codes go as new ones come
		await db.delete(oauthCodes).where(lt(oauthCodes.expiresAt, new Date()));
		await db.insert(oauthCodes).values({
			codeHash: sha(code),
			clientId: p.client_id,
			redirectUri: p.redirect_uri,
			challenge: p.code_challenge,
			label,
			mark: mark(label),
			resource: p.resource || resourceOf(base),
			expiresAt: new Date(Date.now() + CODE_TTL_MS),
		});
		return redirect(p.redirect_uri, { code, state: p.state });
	}

	// ---- tokens ----

	/** What was given under this mark still holds. None: it was given before there were marks, and
	 * sessions.server.ts takes those away when the code changes. */
	const holds = async (label: string, under: string | null) =>
		(await isLabel(label)) && (under === null || under === mark(label));
	const revoked = () =>
		oauthError(400, "invalid_grant", "This access code was revoked.");
	const revokeClient = async (client: string) =>
		(await o.getDb())
			.delete(oauthTokens)
			.where(eq(oauthTokens.clientId, client));

	async function issueTokens(
		label: string,
		client_id: string,
		resource: string,
		/** when the request came: "Sign out everywhere" may be asked while it is answered */
		since: number,
	) {
		const db = await o.getDb();
		const access = random(32);
		const refresh = random(32);
		const now = Date.now();
		const under = mark(label);
		// expired tokens go as new ones come
		await db
			.delete(oauthTokens)
			.where(lt(oauthTokens.expiresAt, new Date(now)));
		await db.insert(oauthTokens).values([
			{
				tokenHash: sha(access),
				kind: "access",
				label,
				mark: under,
				clientId: client_id,
				resource,
				expiresAt: new Date(now + ACCESS_TTL * 1000),
			},
			{
				tokenHash: sha(refresh),
				kind: "refresh",
				label,
				mark: under,
				clientId: client_id,
				resource,
				expiresAt: new Date(now + REFRESH_TTL * 1000),
			},
		]);
		if (endedAt(label) >= since) {
			await revokeClient(client_id);
			return revoked();
		}
		return json(200, {
			access_token: access,
			token_type: "Bearer",
			expires_in: ACCESS_TTL,
			refresh_token: refresh,
			scope: SCOPE,
		});
	}

	async function clientAuth(
		request: Request,
		form: URLSearchParams,
	): Promise<Client | Response> {
		let id = form.get("client_id") ?? "";
		let secret = form.get("client_secret") ?? "";
		const basic = /^Basic\s+(.+)$/i.exec(
			request.headers.get("authorization") ?? "",
		)?.[1];
		if (basic) {
			const [u, pw] = Buffer.from(basic, "base64").toString().split(":");
			try {
				id = decodeURIComponent(u ?? "");
				secret = decodeURIComponent(pw ?? "");
			} catch {
				return oauthError(401, "invalid_client", "Bad client credentials.");
			}
		}
		const client = await getClient(id);
		if (!client) return oauthError(401, "invalid_client", "Unknown client.");
		if (client.auth !== "none") {
			const a = Buffer.from(sha(secret));
			const b = Buffer.from(client.secret ?? "");
			if (!secret || a.length !== b.length || !crypto.timingSafeEqual(a, b))
				return oauthError(401, "invalid_client", "Bad client secret.");
		}
		return client;
	}

	async function token(request: Request) {
		const since = Date.now();
		const text = await readTextBody(request, FORM_MAX);
		if (text === null) return tooLarge();
		let form: URLSearchParams;
		if (
			(request.headers.get("content-type") ?? "").includes("application/json")
		) {
			try {
				form = new URLSearchParams(JSON.parse(text) as Record<string, string>);
			} catch {
				return oauthError(400, "invalid_request", "Bad JSON.");
			}
		} else form = new URLSearchParams(text);
		const client = await clientAuth(request, form);
		if (client instanceof Response) return client;
		const base = baseUrl(request);
		const grant = form.get("grant_type");

		if (grant === "authorization_code") {
			const db = await o.getDb();
			const codeHash = sha(form.get("code") ?? "");
			// single use, even when the rest fails: marked in the statement that finds it
			const [row] = await db
				.update(oauthCodes)
				.set({ usedAt: new Date() })
				.where(
					and(eq(oauthCodes.codeHash, codeHash), isNull(oauthCodes.usedAt)),
				)
				.returning();
			if (!row) await revokeOnSecondUse(codeHash);
			const c = row && {
				client_id: row.clientId,
				redirect_uri: row.redirectUri,
				challenge: row.challenge,
				label: row.label,
				mark: row.mark,
				resource: row.resource,
				exp: row.expiresAt.getTime(),
			};
			if (!c || c.exp < Date.now() || c.client_id !== client.client_id)
				return oauthError(400, "invalid_grant", "Unknown or expired code.");
			if ((form.get("redirect_uri") ?? c.redirect_uri) !== c.redirect_uri)
				return oauthError(400, "invalid_grant", "redirect_uri does not match.");
			const verifier = form.get("code_verifier") ?? "";
			const challenge = crypto
				.createHash("sha256")
				.update(verifier)
				.digest("base64url");
			if (!verifier || challenge !== c.challenge)
				return oauthError(400, "invalid_grant", "PKCE verification failed.");
			const resource = form.get("resource");
			if (resource && !same(resource, c.resource))
				return oauthError(400, "invalid_target", "Unknown resource.");
			if (!(await holds(c.label, c.mark))) return revoked();
			return issueTokens(
				c.label,
				client.client_id,
				c.resource || resourceOf(base),
				since,
			);
		}

		if (grant === "refresh_token") {
			const db = await o.getDb();
			const hash = sha(form.get("refresh_token") ?? "");
			// rotated: marked in the same statement that finds it, so two requests racing with the same
			// refresh token cannot both get new tokens
			const [t] = await db
				.update(oauthTokens)
				.set({ rotatedAt: new Date() })
				.where(
					and(
						eq(oauthTokens.tokenHash, hash),
						eq(oauthTokens.kind, "refresh"),
						eq(oauthTokens.clientId, client.client_id),
						gt(oauthTokens.expiresAt, new Date()),
						isNull(oauthTokens.rotatedAt),
					),
				)
				.returning();
			if (!t) {
				await revokeOnReuse(hash);
				return oauthError(
					400,
					"invalid_grant",
					"Unknown or expired refresh token.",
				);
			}
			if (!(await holds(t.label, t.mark))) return revoked();
			return issueTokens(t.label, client.client_id, t.resource, since);
		}

		return oauthError(
			400,
			"unsupported_grant_type",
			"authorization_code or refresh_token.",
		);
	}

	/**
	 * An authorization code already exchanged, presented again: someone else saw it go by (RFC 9700, 4.5).
	 * Nobody knows which of the two is the person, so what the first one got ends too.
	 */
	async function revokeOnSecondUse(codeHash: string) {
		const [used] = await (
			await o.getDb()
		)
			.select()
			.from(oauthCodes)
			.where(eq(oauthCodes.codeHash, codeHash));
		if (!used) return;
		await revokeClient(used.clientId);
		console.warn(
			`[oauth] an authorization code was used again: every token of client ${used.clientId} revoked`,
		);
	}

	/**
	 * A refresh token already rotated, presented again: someone holds a copy (RFC 9700, 4.14). Every token
	 * of its client goes, so the thief and the client alike must sign in again. Within REUSE_GRACE_MS of
	 * the rotation it is the client racing itself (two refreshes at once): refused, nothing revoked.
	 */
	async function revokeOnReuse(hash: string) {
		const db = await o.getDb();
		const [spent] = await db
			.select()
			.from(oauthTokens)
			.where(
				and(
					eq(oauthTokens.tokenHash, hash),
					eq(oauthTokens.kind, "refresh"),
					isNotNull(oauthTokens.rotatedAt),
				),
			);
		if (!spent?.rotatedAt) return;
		if (Date.now() - spent.rotatedAt.getTime() < REUSE_GRACE_MS) return;
		await revokeClient(spent.clientId);
		console.warn(
			`[oauth] a rotated refresh token was used again: every token of client ${spent.clientId} revoked`,
		);
	}

	/** The access label an MCP request's bearer token stands for, or null. */
	async function labelForToken(
		authorization: string | null,
		request: Request,
	): Promise<string | null> {
		const given = /^Bearer\s+(\S+)$/i.exec(authorization?.trim() ?? "")?.[1];
		if (!given || given.length > 200) return null;
		const db = await o.getDb();
		const [t] = await db
			.select()
			.from(oauthTokens)
			.where(eq(oauthTokens.tokenHash, sha(given)));
		if (!t || t.kind !== "access" || t.expiresAt.getTime() < Date.now())
			return null;
		if (!same(t.resource, resourceOf(baseUrl(request)))) return null;
		// a code changed or removed from ACCESS_CODES (an account gone from the directory) loses access at once
		if (!(await holds(t.label, t.mark))) return null;
		return t.label;
	}

	return {
		baseUrl,
		resourcePath,
		registrations,
		evictStaleClients,
		preflight,
		json,
		protectedResource,
		authorizationServer,
		unauthorized,
		okRedirect,
		register,
		authorizeGet,
		authorizePost,
		token,
		labelForToken,
	};
}

export type PlatformOAuth = ReturnType<typeof createOAuth>;
