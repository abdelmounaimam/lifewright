// Run: pnpm test. An app with its own accounts (an account directory, access.server.ts): labels checked
// by the directory (asynchronously), no access code, Google sign-in without a guest list handing the
// whole identity to the directory, the connector's OAuth on another resource path with a consent the
// app may refuse; and the two transport options such an app needs (a body cap of its own, an MCP server
// it builds itself). An app without a directory is covered by access.test.ts and oauth.test.ts.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, afterEach, before, beforeEach, test } from "node:test";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { count, eq } from "drizzle-orm";

import {
	type AccountDecision,
	type AccountDirectory,
	createAccess,
	type GoogleIdentity,
} from "./access.server";
import { defineEnv } from "./env.server";
import { type FakeProvider, startFakeProvider } from "./google/fake-provider";
import { createGoogleSignIn, PROFILE_SCOPE } from "./google/google.server";
import { createBodyLimits, DEFAULT_MAX, FORM_MAX } from "./http/body-limit";
import { createMcpServer } from "./mcp/server.server";
import { createOAuth } from "./oauth.server";
import {
	closeDb,
	config,
	getDb,
	oauthClients,
	oauthCodes,
	oauthTokens,
	withEnv,
} from "./test-kit";

const BASE = "http://localhost:3127";
const REDIRECT = "http://localhost:8976/callback";
const CLIENT = { clientId: "test-client.example", clientSecret: "test-secret" };

// ---- an app's accounts, in memory ----

type Account = { name: string; status: "approved" | "pending" };
const accounts = new Map<string, Account>();
/** what the directory was handed by the sign-in flow */
const seen: GoogleIdentity[] = [];
/** what the directory answers next (default: the account of that email, or a new pending one) */
let answer: ((identity: GoogleIdentity) => AccountDecision) | null = null;

const directory: AccountDirectory = {
	isLabel: async (label) => accounts.has(label),
	async fromGoogle(identity) {
		seen.push(identity);
		if (answer) return answer(identity);
		if (!identity.emailVerified)
			return { refused: "unverified", reason: `${identity.email} unverified` };
		const id = `acct-${identity.email}`;
		if (!accounts.has(id))
			accounts.set(id, { name: identity.name ?? "?", status: "pending" });
		return { label: id };
	},
	displayName: async (label) => accounts.get(label)?.name ?? null,
};

const access = createAccess({
	app: "dir",
	config,
	directory,
	maxAgeSeconds: 180 * 24 * 3600,
});
const google = createGoogleSignIn({ config, access, signInPath: "/" });
const oauth = createOAuth({
	app: "Dir",
	consent: "use your things in Dir",
	config,
	access,
	getDb,
	tables: { oauthClients, oauthTokens, oauthCodes },
	resourcePath: "/mcp",
	canAuthorize: async (label) =>
		accounts.get(label)?.status === "approved"
			? null
			: "Your account is waiting for approval.",
	signInLinks: (next) => [
		{ label: "Dev sign-in", href: `/dev?next=${encodeURIComponent(next)}` },
	],
});

let fake: FakeProvider;
const googleOn = {
	GOOGLE_CLIENT_ID: CLIENT.clientId,
	GOOGLE_CLIENT_SECRET: CLIENT.clientSecret,
};

before(async () => {
	fake = await startFakeProvider(CLIENT);
	delete process.env.PUBLIC_URL;
	delete process.env.RAILWAY_PUBLIC_DOMAIN;
	delete process.env.GOOGLE_ACCOUNTS;
});
beforeEach(() => {
	accounts.clear();
	accounts.set("acct-1", { name: "Sam Tester", status: "approved" });
	accounts.set("acct-2", { name: "Pending Tester", status: "pending" });
	seen.length = 0;
	answer = null;
	Object.assign(process.env, googleOn, { GOOGLE_ISSUER: fake.issuer });
	process.env.ACCESS_CODES = "me:secret-code";
});
afterEach(() => {
	google.attempts.clear();
	oauth.registrations.clear();
	access.accessCodeFailures.clear();
	for (const k of [...Object.keys(googleOn), "GOOGLE_ISSUER", "ACCESS_CODES"])
		delete process.env[k];
});
after(async () => {
	await fake.close();
	await closeDb();
});

const pair = (setCookie: string) => setCookie.split(";")[0] ?? "";
const sessionCookie = (label: string) => pair(access.issueCookie(label));

// ---- the access module ----

test("a label is an account of the directory, checked asynchronously; access codes do not exist", async () => {
	assert.equal(await access.isLabel("acct-1"), true);
	assert.equal(await access.isLabel("me"), false);
	assert.equal(access.labelForCode("secret-code"), null);
	assert.equal(access.codesEnabled(), false);
	assert.equal(access.accountDirectory, directory);
	const session = await access.readSession(sessionCookie("acct-1"));
	assert.equal(session?.label, "acct-1");
	assert.ok(
		session &&
			Math.abs(session.expiresAt - (Date.now() + 180 * 24 * 3600 * 1000)) <
				5000,
	);
	assert.match(access.issueCookie("acct-1"), /^dir_access=.*Max-Age=15552000/);
	// an account removed from the directory loses its cookie at once
	accounts.delete("acct-1");
	assert.equal(await access.readSession(sessionCookie("acct-1")), null);
	// a forged or foreign cookie is nobody
	assert.equal(await access.readSession("dir_access=abc.def"), null);
	assert.equal(await access.readSession("other=1"), null);
	assert.equal(await access.displayName("acct-2"), "Pending Tester");
	assert.equal(await access.displayName("nobody"), "nobody");
});

test("the synchronous checks of the static lists refuse to answer for a directory", () => {
	for (const call of [
		() => access.isAccessLabel("acct-1"),
		() => access.readAccess(sessionCookie("acct-1")),
		() => access.labelList(),
		() => access.accessLabels(),
		() => access.requestLabel(new Request(BASE)),
	])
		assert.throws(call, /account directory/);
});

test("static lists: readSession and isLabel answer as readAccess and isAccessLabel", async () => {
	const lists = createAccess({ app: "lists", config });
	const cookie = pair(lists.issueCookie("me"));
	assert.deepEqual(lists.readAccess(cookie), { label: "me" });
	assert.equal((await lists.readSession(cookie))?.label, "me");
	assert.equal(await lists.isLabel("me"), true);
	assert.equal(await lists.isLabel("acct-1"), false);
	assert.equal(lists.codesEnabled(), true);
	assert.equal(lists.accountDirectory, null);
	process.env.ACCESS_CODES = "other:other-code";
	assert.equal(await lists.readSession(cookie), null);
	assert.match(lists.issueCookie("me"), /Max-Age=5184000/);
});

test("Google is on with the client id and secret alone; the environment check knows the mode", () => {
	assert.equal(access.googleEnabled(), true);
	assert.deepEqual(access.google()?.guests.labels, []);
	const lists = createAccess({ app: "lists", config });
	assert.equal(lists.googleEnabled(), false);

	const env = (vars: Record<string, string | undefined>, directory: boolean) =>
		defineEnv(
			{},
			{
				source: () => ({ NODE_ENV: "development", ...vars }),
				accountDirectory: directory,
			},
		).problems();
	assert.deepEqual(env(googleOn, true), []);
	assert.deepEqual(env({}, true), []);
	assert.match(
		env({ GOOGLE_CLIENT_ID: "x" }, true).join(),
		/GOOGLE_CLIENT_SECRET: required/,
	);
	assert.match(
		env({ ...googleOn, GOOGLE_ACCOUNTS: "me:me@example.com" }, true).join(),
		/GOOGLE_ACCOUNTS: not used by this app/,
	);
	// a guest-list app still needs the three
	assert.match(env(googleOn, false).join(), /GOOGLE_ACCOUNTS: required/);
});

// ---- Google sign-in with a directory ----

async function googleSignIn() {
	const start = await google.start(
		new Request(`${BASE}/api/auth/google?next=/notes`),
	);
	assert.equal(start.status, 302);
	const to = new URL(start.headers.get("location") ?? "");
	const flow = start.headers
		.getSetCookie()
		.find((c) => c.startsWith(`${google.COOKIE}=`));
	const atProvider = await fetch(to, { redirect: "manual" });
	const back = atProvider.headers.get("location") ?? "";
	const res = await google.callback(
		new Request(back, { headers: { cookie: pair(flow ?? "") } }),
	);
	const cookie = res.headers
		.getSetCookie()
		.find((c) => c.startsWith(`${access.COOKIE}=`));
	return {
		to,
		res,
		label: cookie
			? ((await access.readSession(pair(cookie)))?.label ?? null)
			: null,
	};
}

test("the whole identity goes to the directory, whose label gets the session", async () => {
	fake.signInAs({
		email: "New.Person@Example.com",
		sub: "google-sub-42",
		name: "New Person",
		picture: "https://pictures.example.com/p.jpg",
	});
	const { to, res, label } = await googleSignIn();
	assert.equal(to.searchParams.get("scope"), PROFILE_SCOPE);
	assert.equal(res.status, 302);
	assert.equal(res.headers.get("location"), "/notes");
	assert.equal(label, "acct-new.person@example.com");
	assert.deepEqual(seen, [
		{
			subject: "google-sub-42",
			email: "new.person@example.com",
			emailVerified: true,
			name: "New Person",
			picture: "https://pictures.example.com/p.jpg",
		},
	]);
	assert.equal(accounts.get("acct-new.person@example.com")?.status, "pending");
});

test("an unverified email is handed over as such, and the directory's refusal is the page's", async () => {
	fake.signInAs({ email: "someone@example.com", email_verified: false });
	const warn = console.warn;
	const logged: string[] = [];
	console.warn = (m: string) => logged.push(m);
	try {
		const { res, label } = await googleSignIn();
		assert.equal(label, null);
		const to = new URL(res.headers.get("location") ?? "", BASE);
		assert.equal(to.pathname, "/");
		assert.equal(to.searchParams.get("google_error"), "unverified");
		assert.equal(to.searchParams.get("redirect"), "/notes");
		assert.equal(seen[0]?.emailVerified, false);
		assert.match(logged.join(), /refused \(unverified\): someone@example.com/);
	} finally {
		console.warn = warn;
	}
});

test("a picture that is not https is dropped; a failing directory is a failed sign-in", async () => {
	fake.signInAs({ email: "a@example.com", picture: "http://x.example/p.jpg" });
	await googleSignIn();
	assert.equal(seen[0]?.picture, null);
	assert.equal(seen[0]?.name, null);

	answer = () => {
		throw new Error("database down");
	};
	const warn = console.warn;
	console.warn = () => {};
	try {
		const { res, label } = await googleSignIn();
		assert.equal(label, null);
		assert.equal(
			new URL(res.headers.get("location") ?? "", BASE).searchParams.get(
				"google_error",
			),
			"failed",
		);
	} finally {
		console.warn = warn;
	}
});

// ---- the connector's OAuth ----

async function registerClient() {
	const reg = await oauth.register(
		new Request(`${BASE}/oauth/register`, {
			method: "POST",
			body: JSON.stringify({
				client_name: "Assistant",
				redirect_uris: [REDIRECT],
			}),
		}),
	);
	return ((await reg.json()) as { client_id: string }).client_id;
}

function pkce() {
	const verifier = crypto.randomBytes(32).toString("base64url");
	const challenge = crypto
		.createHash("sha256")
		.update(verifier)
		.digest("base64url");
	return { verifier, challenge };
}

const params = (
	clientId: string,
	challenge: string,
	resource = `${BASE}/mcp`,
) => ({
	response_type: "code",
	client_id: clientId,
	redirect_uri: REDIRECT,
	state: "s1",
	code_challenge: challenge,
	code_challenge_method: "S256",
	scope: "mcp",
	resource,
});

const authorizeGet = (p: Record<string, string>, cookie?: string) =>
	oauth.authorizeGet(
		new Request(`${BASE}/oauth/authorize?${new URLSearchParams(p)}`, {
			headers: cookie ? { cookie } : {},
		}),
	);
const allow = (p: Record<string, string>, cookie: string) =>
	oauth.authorizePost(
		new Request(`${BASE}/oauth/authorize`, {
			method: "POST",
			headers: {
				"content-type": "application/x-www-form-urlencoded",
				origin: BASE,
				cookie,
			},
			body: new URLSearchParams({ ...p, use_session: "1" }),
		}),
	);

test("the resource lives at /mcp: metadata, the 401 header and the resource check say so", async () => {
	const meta = (await oauth.protectedResource(new Request(BASE)).json()) as {
		resource: string;
	};
	assert.equal(meta.resource, `${BASE}/mcp`);
	const server = (await oauth
		.authorizationServer(new Request(BASE))
		.json()) as Record<string, unknown>;
	assert.equal(server.client_id_metadata_document_supported, false);
	const denied = oauth.unauthorized(new Request(`${BASE}/mcp`), true);
	assert.equal(denied.status, 401);
	assert.match(
		denied.headers.get("www-authenticate") ?? "",
		new RegExp(
			`resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp", error="invalid_token"`,
		),
	);
	const clientId = await registerClient();
	const wrong = await authorizeGet(
		params(clientId, pkce().challenge, `${BASE}/api/mcp`),
		sessionCookie("acct-1"),
	);
	assert.equal(wrong.status, 302);
	assert.equal(
		new URL(wrong.headers.get("location") ?? "").searchParams.get("error"),
		"invalid_target",
	);
});

test("signed out: no access code, but Google and the app's own ways in, coming back here", async () => {
	const clientId = await registerClient();
	const res = await authorizeGet(params(clientId, pkce().challenge));
	assert.equal(res.status, 200);
	const html = await res.text();
	assert.doesNotMatch(html, /access_code|access code/);
	assert.match(html, /Continue with Google/);
	assert.match(html, /\/api\/auth\/google\?next=%2Foauth%2Fauthorize%3F/);
	assert.match(html, /Dev sign-in/);
	assert.match(html, /\/dev\?next=%2Foauth%2Fauthorize%3F/);
	assert.doesNotMatch(html, /Allow, as/);
});

test("an approved account allows the client as itself; the token acts as that account until it is gone", async () => {
	const clientId = await registerClient();
	const { verifier, challenge } = pkce();
	const p = params(clientId, challenge);
	const page = await authorizeGet(p, sessionCookie("acct-1"));
	assert.match(await page.text(), /Allow, as Sam Tester/);
	const ok = await allow(p, sessionCookie("acct-1"));
	assert.equal(ok.status, 302);
	const code =
		new URL(ok.headers.get("location") ?? "").searchParams.get("code") ?? "";
	const tok = await oauth.token(
		new Request(`${BASE}/oauth/token`, {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "authorization_code",
				code,
				client_id: clientId,
				redirect_uri: REDIRECT,
				code_verifier: verifier,
			}),
		}),
	);
	assert.equal(tok.status, 200);
	const t = (await tok.json()) as {
		access_token: string;
		refresh_token: string;
	};
	const at = (path: string) => new Request(`${BASE}${path}`);
	assert.equal(
		await oauth.labelForToken(`Bearer ${t.access_token}`, at("/mcp")),
		"acct-1",
	);
	const db = await getDb();
	const [row] = await db
		.select()
		.from(oauthTokens)
		.where(eq(oauthTokens.label, "acct-1"));
	assert.equal(row?.resource, `${BASE}/mcp`);
	// the account deleted: its token and its refresh token stop at once
	accounts.delete("acct-1");
	assert.equal(
		await oauth.labelForToken(`Bearer ${t.access_token}`, at("/mcp")),
		null,
	);
	const refresh = await oauth.token(
		new Request(`${BASE}/oauth/token`, {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "refresh_token",
				refresh_token: t.refresh_token,
				client_id: clientId,
			}),
		}),
	);
	assert.equal(refresh.status, 400);
});

test("an account the app refuses sees why, and its post gets no code", async () => {
	const clientId = await registerClient();
	const p = params(clientId, pkce().challenge);
	const page = await authorizeGet(p, sessionCookie("acct-2"));
	assert.equal(page.status, 200);
	const html = await page.text();
	assert.match(html, /Your account is waiting for approval\./);
	assert.doesNotMatch(html, /Allow, as|use_session/);
	const db = await getDb();
	const [{ n: before }] = await db.select({ n: count() }).from(oauthCodes);
	const refused = await allow(p, sessionCookie("acct-2"));
	assert.equal(refused.status, 403);
	assert.match(await refused.text(), /waiting for approval/);
	const [{ n: afterwards }] = await db.select({ n: count() }).from(oauthCodes);
	assert.equal(afterwards, before);
	// an access code posted here opens nothing
	const code = await oauth.authorizePost(
		new Request(`${BASE}/oauth/authorize`, {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({ ...p, access_code: "secret-code" }),
		}),
	);
	assert.equal(code.status, 401);
});

// ---- transport options ----

test("an app may raise the cap of every other route; forms and exact paths keep theirs", () => {
	const limits = createBodyLimits({
		formPaths: ["/oauth/"],
		exact: { "/mcp": 2 * 1024 * 1024 },
		defaultMax: 32 * 1024 * 1024,
	});
	assert.equal(
		limits.bodyCap("/api/profile/references/1", "router"),
		32 * 1024 * 1024,
	);
	assert.equal(limits.bodyCap("/oauth/token", "router"), FORM_MAX);
	assert.equal(limits.bodyCap("/mcp", "router"), 2 * 1024 * 1024);
	assert.equal(
		createBodyLimits({ formPaths: [] }).bodyCap("/x", "router"),
		DEFAULT_MAX,
	);
});

test("an MCP server the app builds itself: its tools, or its own refusal, behind the same token check", async () => {
	const handler = createMcpServer<{ name: string }>({
		name: "built",
		version: "1",
		instructions: "Built by the app.",
		getDb: async () => ({ name: "main" }),
		oauth: {
			json: (status, body, headers) => Response.json(body, { status, headers }),
			preflight: () => new Response(null, { status: 204 }),
			labelForToken: async (auth) =>
				auth === "Bearer good"
					? "acct-1"
					: auth === "Bearer wait"
						? "acct-2"
						: null,
			unauthorized: () =>
				Response.json({ error: "invalid_token" }, { status: 401 }),
		},
		build: async (ctx) => {
			if (ctx.label === "acct-2")
				return Response.json({ error: "waiting" }, { status: 403 });
			const server = new McpServer({ name: "built", version: "1" });
			server.registerTool("whoami", { description: "Who asks." }, () => ({
				content: [{ type: "text", text: ctx.label }],
			}));
			return server;
		},
	});
	const call = (auth?: string) =>
		handler.handleMcp(
			new Request(`${BASE}/mcp`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					accept: "application/json, text/event-stream",
					...(auth ? { authorization: auth } : {}),
				},
				body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
			}),
		);
	assert.equal((await call()).status, 401);
	const waiting = await call("Bearer wait");
	assert.equal(waiting.status, 403);
	assert.deepEqual(await waiting.json(), { error: "waiting" });
	const ok = await call("Bearer good");
	assert.equal(ok.status, 200);
	const listed = (await ok.json()) as { result: { tools: { name: string }[] } };
	assert.deepEqual(
		listed.result.tools.map((t) => t.name),
		["whoami"],
	);
});

test("withEnv still restores what a test set (sanity of the shared kit)", async () => {
	await withEnv({ GOOGLE_CLIENT_ID: undefined }, () => {
		assert.equal(access.googleEnabled(), false);
	});
	assert.equal(access.googleEnabled(), true);
});
