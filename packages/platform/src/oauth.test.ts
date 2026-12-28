// Run: pnpm test. The OAuth flow of an app's MCP server, end to end on PGlite in memory: registration,
// sign-in with an access code, PKCE, tokens stored hashed, refresh rotation, revocation.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, afterEach, before, test } from "node:test";

import { count, eq } from "drizzle-orm";

import { MAX_CLIENTS } from "./oauth.server";
import {
	access,
	closeDb,
	getDb,
	oauth,
	oauthClients,
	oauthCodes,
	oauthTokens,
} from "./test-kit";

const {
	authorizeGet,
	authorizePost,
	evictStaleClients,
	labelForToken,
	okRedirect,
	register,
	registrations,
	token,
} = oauth;

const BASE = "http://localhost:3127";
const REDIRECT = "http://localhost:8976/callback";

before(() => {
	process.env.ACCESS_CODES = "me:secret-code,other:other-code";
	delete process.env.PUBLIC_URL;
	delete process.env.RAILWAY_PUBLIC_DOMAIN;
});
afterEach(() => {
	registrations.clear();
	access.accessCodeFailures.clear();
});
after(closeDb);

const form = (body: Record<string, string>) =>
	new Request(`${BASE}/oauth/token`, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams(body),
	});

async function signIn(
	clientId: string,
	challenge: string,
	code = "secret-code",
) {
	const res = await authorizePost(
		new Request(`${BASE}/oauth/authorize`, {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				response_type: "code",
				client_id: clientId,
				redirect_uri: REDIRECT,
				state: "s1",
				code_challenge: challenge,
				code_challenge_method: "S256",
				scope: "mcp",
				resource: `${BASE}/api/mcp`,
				access_code: code,
			}),
		}),
	);
	return res;
}

test("register, sign in, exchange with PKCE, refresh, revoke", async () => {
	const reg = await register(
		new Request(`${BASE}/oauth/register`, {
			method: "POST",
			body: JSON.stringify({ client_name: "test", redirect_uris: [REDIRECT] }),
		}),
	);
	assert.equal(reg.status, 201);
	const { client_id } = (await reg.json()) as { client_id: string };

	const verifier = crypto.randomBytes(32).toString("base64url");
	const challenge = crypto
		.createHash("sha256")
		.update(verifier)
		.digest("base64url");

	assert.equal((await signIn(client_id, challenge, "wrong")).status, 401);
	const ok = await signIn(client_id, challenge);
	assert.equal(ok.status, 302);
	const loc = new URL(ok.headers.get("location") ?? "");
	assert.equal(loc.searchParams.get("state"), "s1");
	const code = loc.searchParams.get("code") ?? "";

	const tok = await token(
		form({
			grant_type: "authorization_code",
			code,
			client_id,
			redirect_uri: REDIRECT,
			code_verifier: verifier,
		}),
	);
	assert.equal(tok.status, 200);
	const t = (await tok.json()) as {
		access_token: string;
		refresh_token: string;
	};
	// stored hashed: the raw token is nowhere in the table
	const rows = await (await getDb()).select().from(oauthTokens);
	assert.equal(rows.length, 2);
	assert.ok(
		rows.every(
			(r) => r.tokenHash !== t.access_token && r.tokenHash.length === 64,
		),
	);

	const mcpReq = new Request(`${BASE}/api/mcp`, { method: "POST" });
	assert.equal(await labelForToken(`Bearer ${t.access_token}`, mcpReq), "me");
	assert.equal(await labelForToken("Bearer nope", mcpReq), null);
	// a token for this server only
	assert.equal(
		await labelForToken(
			`Bearer ${t.access_token}`,
			new Request("https://elsewhere.example/api/mcp"),
		),
		null,
	);

	// refresh rotates: the old refresh token stops working
	const r1 = await token(
		form({
			grant_type: "refresh_token",
			refresh_token: t.refresh_token,
			client_id,
		}),
	);
	assert.equal(r1.status, 200);
	const t2 = (await r1.json()) as {
		access_token: string;
		refresh_token: string;
	};
	assert.notEqual(t2.refresh_token, t.refresh_token);
	const r2 = await token(
		form({
			grant_type: "refresh_token",
			refresh_token: t.refresh_token,
			client_id,
		}),
	);
	assert.equal(r2.status, 400);

	// a code removed from ACCESS_CODES: its tokens stop working at once
	process.env.ACCESS_CODES = "other:other-code";
	assert.equal(await labelForToken(`Bearer ${t2.access_token}`, mcpReq), null);
	const r3 = await token(
		form({
			grant_type: "refresh_token",
			refresh_token: t2.refresh_token,
			client_id,
		}),
	);
	assert.equal(r3.status, 400);
	process.env.ACCESS_CODES = "me:secret-code,other:other-code";
});

test("a wrong PKCE verifier is refused and burns the code", async () => {
	const reg = await register(
		new Request(`${BASE}/oauth/register`, {
			method: "POST",
			body: JSON.stringify({ redirect_uris: [REDIRECT] }),
		}),
	);
	const { client_id } = (await reg.json()) as { client_id: string };
	const verifier = crypto.randomBytes(32).toString("base64url");
	const challenge = crypto
		.createHash("sha256")
		.update(verifier)
		.digest("base64url");
	const code =
		new URL(
			(await signIn(client_id, challenge)).headers.get("location") ?? "",
		).searchParams.get("code") ?? "";
	const bad = await token(
		form({
			grant_type: "authorization_code",
			code,
			client_id,
			code_verifier: "wrong",
		}),
	);
	assert.equal(bad.status, 400);
	const good = await token(
		form({
			grant_type: "authorization_code",
			code,
			client_id,
			code_verifier: verifier,
		}),
	);
	assert.equal(good.status, 400);
});

test("registration refuses plain-http redirects outside localhost", async () => {
	const res = await register(
		new Request(`${BASE}/oauth/register`, {
			method: "POST",
			body: JSON.stringify({ redirect_uris: ["http://evil.example/cb"] }),
		}),
	);
	assert.equal(res.status, 400);
});

// ---- hardening ----

const registerReq = (body: unknown, headers: Record<string, string> = {}) =>
	register(
		new Request(`${BASE}/oauth/register`, {
			method: "POST",
			headers,
			body: JSON.stringify(body),
		}),
	);

const pkce = () => {
	const verifier = crypto.randomBytes(32).toString("base64url");
	const challenge = crypto
		.createHash("sha256")
		.update(verifier)
		.digest("base64url");
	return { verifier, challenge };
};

/** A registered client signed in: its id and its first tokens. */
async function connected() {
	const reg = await registerReq({
		client_name: "Assistant",
		redirect_uris: [REDIRECT],
	});
	const { client_id } = (await reg.json()) as { client_id: string };
	const { verifier, challenge } = pkce();
	const code =
		new URL(
			(await signIn(client_id, challenge)).headers.get("location") ?? "",
		).searchParams.get("code") ?? "";
	const tok = await token(
		form({
			grant_type: "authorization_code",
			code,
			client_id,
			code_verifier: verifier,
		}),
	);
	assert.equal(tok.status, 200);
	const t = (await tok.json()) as {
		access_token: string;
		refresh_token: string;
	};
	return { client_id, ...t };
}

const mcpReq = () => new Request(`${BASE}/api/mcp`, { method: "POST" });

test("redirect URIs: the allow list, overridable by OAUTH_REDIRECT_ALLOW", () => {
	assert.ok(okRedirect("https://claude.ai/api/mcp/auth_callback"));
	assert.ok(okRedirect("https://claude.com/api/mcp/auth_callback"));
	assert.ok(
		okRedirect("https://chatgpt.com/connector_platform_oauth_redirect"),
	);
	assert.ok(okRedirect("https://chat.openai.com/aip/x/oauth/callback"));
	assert.ok(okRedirect("http://localhost:33418/callback"));
	assert.ok(okRedirect("http://127.0.0.1:5173/cb"));
	assert.ok(okRedirect("http://[::1]:5173/cb"));
	assert.ok(okRedirect("cursor://anysphere.cursor-mcp/oauth/callback"));
	assert.ok(okRedirect("https://www.cursor.com/agents/mcp/oauth/callback"));
	for (const bad of [
		"https://evil.example/cb",
		"https://claude.ai.evil.example/cb",
		"https://claude.ai:8443/cb",
		"http://claude.ai/cb",
		"https://claude.ai/cb#frag",
		"https://user:pw@claude.ai/cb",
		"http://localhost.evil.example:8787/callback",
		// a scheme of an app and an address with a path are taken whole or not at all
		"cursor://anysphere.cursor-mcp/oauth/callback2",
		"cursor://anysphere.cursor-mcp/oauth/callback?to=evil",
		"cursor://other.extension/oauth/callback",
		"https://www.cursor.com/elsewhere",
		"vscode://any.extension/callback",
		"https://vscode.dev/redirect",
		"javascript:alert(1)",
	])
		assert.equal(okRedirect(bad), false, bad);
	process.env.OAUTH_REDIRECT_ALLOW = "https://cursor.example, http://[::1]:*";
	try {
		assert.ok(okRedirect("https://cursor.example/cb"));
		assert.ok(okRedirect("http://[::1]:9000/cb"));
		assert.equal(okRedirect("https://claude.ai/cb"), false);
	} finally {
		delete process.env.OAUTH_REDIRECT_ALLOW;
	}
});

/** The consent page of a client, as it asks for one of its addresses. */
const consentPage = (client_id: string, redirect_uri: string) =>
	authorizeGet(
		new Request(
			`${BASE}/oauth/authorize?${new URLSearchParams({
				response_type: "code",
				client_id,
				redirect_uri,
				state: "s1",
				code_challenge: "x".repeat(43),
				code_challenge_method: "S256",
			})}`,
		),
	);

test("the assistants that name several addresses, or take a free port, can sign in", async () => {
	const cases = [
		{
			// what Cursor sends, whole
			client_name: "Cursor",
			redirect_uris: [
				"cursor://anysphere.cursor-mcp/oauth/callback",
				"https://www.cursor.com/agents/mcp/oauth/callback",
				"http://localhost:8787/callback",
			],
			kept: 3,
			opens: [
				[
					"cursor://anysphere.cursor-mcp/oauth/callback",
					"The cursor app on this computer",
					"cursor:",
				],
				[
					"http://localhost:8787/callback",
					"A program on this computer",
					"http://localhost:8787",
				],
				[
					"https://www.cursor.com/agents/mcp/oauth/callback",
					"www.cursor.com",
					"https://www.cursor.com",
				],
			],
			refused: ["http://localhost:8787/elsewhere"],
		},
		{
			// what VS Code sends: the two pages that pass the answer on are left out, and its own port is
			// free to change
			client_name: "Visual Studio Code",
			redirect_uris: [
				"https://insiders.vscode.dev/redirect",
				"https://vscode.dev/redirect",
				"http://127.0.0.1/",
				"http://127.0.0.1:33418/",
			],
			kept: 2,
			opens: [
				[
					"http://127.0.0.1:33418/",
					"A program on this computer",
					"http://127.0.0.1:33418",
				],
				[
					"http://127.0.0.1:50123/",
					"A program on this computer",
					"http://127.0.0.1:50123",
				],
			],
			refused: ["https://vscode.dev/redirect", "http://localhost:33418/"],
		},
	];
	for (const { client_name, redirect_uris, kept, opens, refused } of cases) {
		const reg = await registerReq({ client_name, redirect_uris });
		assert.equal(reg.status, 201, client_name);
		const { client_id, redirect_uris: said } = (await reg.json()) as {
			client_id: string;
			redirect_uris: string[];
		};
		assert.equal(said.length, kept);
		for (const [uri, who, goesTo] of opens) {
			const res = await consentPage(client_id, uri);
			assert.equal(res.status, 200, uri);
			assert.ok(
				(res.headers.get("content-security-policy") ?? "").includes(
					`form-action 'self' ${goesTo};`,
				),
				uri,
			);
			const html = await res.text();
			assert.ok(html.includes(`<b class="host">${who}</b> wants to`), uri);
			assert.ok(html.includes(`It calls itself “${client_name}”`));
		}
		for (const uri of refused)
			assert.equal((await consentPage(client_id, uri)).status, 400, uri);
	}
	// none that is allowed: nothing is registered
	const none = await registerReq({
		redirect_uris: ["https://vscode.dev/redirect", "https://evil.example/cb"],
	});
	assert.equal(none.status, 400);
});

test("registration is rate limited per address", async () => {
	const ip = { "x-real-ip": "198.51.100.20" };
	for (let i = 0; i < 10; i++)
		assert.equal(
			(await registerReq({ redirect_uris: [REDIRECT] }, ip)).status,
			201,
		);
	const res = await registerReq({ redirect_uris: [REDIRECT] }, ip);
	assert.equal(res.status, 429);
	assert.equal(
		(
			await registerReq(
				{ redirect_uris: [REDIRECT] },
				{ "x-real-ip": "198.51.100.21" },
			)
		).status,
		201,
	);
});

test("a connected client survives 250 anonymous registrations, and eviction spares clients with live tokens", async () => {
	const first = await connected();
	const db = await getDb();
	const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
	// an old client that is still connected (a live refresh token), and many stale ones
	await db.insert(oauthClients).values([
		{
			clientId: "old-connected",
			redirectUris: [REDIRECT],
			auth: "none",
			createdAt: old,
		},
		...Array.from({ length: MAX_CLIENTS + 20 }, (_, i) => ({
			clientId: `stale-${i}`,
			redirectUris: [REDIRECT],
			auth: "none" as const,
			createdAt: old,
		})),
	]);
	await db.insert(oauthTokens).values({
		tokenHash: "f".repeat(64),
		kind: "refresh",
		label: "me",
		clientId: "old-connected",
		resource: `${BASE}/api/mcp`,
		expiresAt: new Date(Date.now() + 86_400_000),
	});

	const statuses = new Map<number, number>();
	for (let i = 0; i < 250; i++) {
		const res = await registerReq(
			{ redirect_uris: [REDIRECT] },
			{ "x-real-ip": `100.64.${i >> 8}.${i & 255}` },
		);
		statuses.set(res.status, (statuses.get(res.status) ?? 0) + 1);
	}
	// the global ceiling stops the flood
	assert.ok((statuses.get(429) ?? 0) >= 200, JSON.stringify([...statuses]));

	// the first client still works: its token, its refresh
	assert.equal(
		await labelForToken(`Bearer ${first.access_token}`, mcpReq()),
		"me",
	);
	const r = await token(
		form({
			grant_type: "refresh_token",
			refresh_token: first.refresh_token,
			client_id: first.client_id,
		}),
	);
	assert.equal(r.status, 200);

	// eviction: stale clients went down to the cap, the connected ones stayed
	const ids = new Set(
		(await db.select({ id: oauthClients.clientId }).from(oauthClients)).map(
			(c) => c.id,
		),
	);
	assert.ok(ids.has(first.client_id));
	assert.ok(ids.has("old-connected"));
	const [{ n }] = await db.select({ n: count() }).from(oauthClients);
	assert.ok(n <= MAX_CLIENTS, String(n));
	assert.equal(await evictStaleClients(), 0);
});

test("authorization codes live hashed in Postgres, and one used twice ends what it gave", async () => {
	const reg = await registerReq({ redirect_uris: [REDIRECT] });
	const { client_id } = (await reg.json()) as { client_id: string };
	const { verifier, challenge } = pkce();
	const code =
		new URL(
			(await signIn(client_id, challenge)).headers.get("location") ?? "",
		).searchParams.get("code") ?? "";
	const db = await getDb();
	const rows = await db
		.select()
		.from(oauthCodes)
		.where(eq(oauthCodes.clientId, client_id));
	assert.equal(rows.length, 1);
	assert.notEqual(rows[0].codeHash, code);
	assert.equal(rows[0].codeHash.length, 64);
	const ttl = rows[0].expiresAt.getTime() - Date.now();
	assert.ok(ttl > 9 * 60_000 && ttl <= 10 * 60_000, String(ttl));
	const exchange = () =>
		token(
			form({
				grant_type: "authorization_code",
				code,
				client_id,
				code_verifier: verifier,
			}),
		);
	const first = await exchange();
	assert.equal(first.status, 200);
	const { access_token } = (await first.json()) as { access_token: string };
	const mcp = new Request(`${BASE}/api/mcp`, { method: "POST" });
	assert.equal(await labelForToken(`Bearer ${access_token}`, mcp), "me");
	assert.equal((await exchange()).status, 400);
	assert.equal(await labelForToken(`Bearer ${access_token}`, mcp), null);
});

test("a rotated refresh token used again later revokes every token of its client", async () => {
	const c = await connected();
	const r1 = await token(
		form({
			grant_type: "refresh_token",
			refresh_token: c.refresh_token,
			client_id: c.client_id,
		}),
	);
	assert.equal(r1.status, 200);
	const t2 = (await r1.json()) as {
		access_token: string;
		refresh_token: string;
	};

	// right away: the client racing itself, refused but nothing revoked
	const race = await token(
		form({
			grant_type: "refresh_token",
			refresh_token: c.refresh_token,
			client_id: c.client_id,
		}),
	);
	assert.equal(race.status, 400);
	assert.equal(
		await labelForToken(`Bearer ${t2.access_token}`, mcpReq()),
		"me",
	);

	// a minute later: a stolen copy
	const db = await getDb();
	await db
		.update(oauthTokens)
		.set({ rotatedAt: new Date(Date.now() - 60_000) })
		.where(eq(oauthTokens.clientId, c.client_id));
	const warn = console.warn;
	console.warn = () => {};
	try {
		const reuse = await token(
			form({
				grant_type: "refresh_token",
				refresh_token: c.refresh_token,
				client_id: c.client_id,
			}),
		);
		assert.equal(reuse.status, 400);
	} finally {
		console.warn = warn;
	}
	assert.equal(
		await labelForToken(`Bearer ${t2.access_token}`, mcpReq()),
		null,
	);
	const r3 = await token(
		form({
			grant_type: "refresh_token",
			refresh_token: t2.refresh_token,
			client_id: c.client_id,
		}),
	);
	assert.equal(r3.status, 400);
});

test("OAuth bodies over 16 KB are refused with 413", async () => {
	const big = (path: string, type: string) =>
		new Request(`${BASE}${path}`, {
			method: "POST",
			headers: {
				"content-type": type,
				"content-length": String(5 * 1024 * 1024),
			},
			body: "x",
		});
	assert.equal(
		(await register(big("/oauth/register", "application/json"))).status,
		413,
	);
	assert.equal(
		(await token(big("/oauth/token", "application/x-www-form-urlencoded")))
			.status,
		413,
	);
	assert.equal(
		(
			await authorizePost(
				big("/oauth/authorize", "application/x-www-form-urlencoded"),
			)
		).status,
		413,
	);
	// streamed without a length: cut off as well
	let pulled = 0;
	const stream = new ReadableStream<Uint8Array>({
		pull(c) {
			pulled++;
			if (pulled > 5 * 1024) return c.close();
			c.enqueue(new Uint8Array(1024).fill(97));
		},
	});
	const res = await token(
		new Request(`${BASE}/oauth/token`, {
			method: "POST",
			body: stream,
			duplex: "half",
		} as RequestInit),
	);
	assert.equal(res.status, 413);
	assert.ok(pulled < 40, `read ${pulled} KB`);
});

test("wrong access codes on the OAuth sign-in page share the app's limit", async () => {
	const reg = await registerReq({ redirect_uris: [REDIRECT] });
	const { client_id } = (await reg.json()) as { client_id: string };
	const { challenge } = pkce();
	for (let i = 0; i < 20; i++)
		assert.equal(
			(await signIn(client_id, challenge, `wrong-${i}`)).status,
			401,
		);
	// blocked: the right code is not even looked at
	const res = await signIn(client_id, challenge);
	assert.equal(res.status, 401);
	assert.match(await res.text(), /Too many attempts\. Wait a few minutes\./);
});

test("past the ceiling of an app with a short code, the OAuth sign-in page says the app is refusing everyone", async () => {
	const warn = console.warn;
	console.warn = () => {};
	try {
		const reg = await registerReq({ redirect_uris: [REDIRECT] });
		const { client_id } = (await reg.json()) as { client_id: string };
		for (let i = 0; i < 200; i++)
			access.accessCodeFailures.hit(
				new Request(BASE, {
					headers: { "x-real-ip": `100.64.${i >> 8}.${i & 255}` },
				}),
			);
		const res = await signIn(client_id, pkce().challenge);
		assert.match(
			await res.text(),
			/Too many attempts on this app\. Try again in a while\./,
		);
	} finally {
		console.warn = warn;
	}
});

test("consent page: where the access goes comes before the name the client chose", async () => {
	for (const [redirect_uri, who] of [
		[REDIRECT, "A program on this computer"],
		["https://claude.ai/api/mcp/auth_callback", "claude.ai"],
	]) {
		const reg = await registerReq({
			client_name: "Test official",
			redirect_uris: [redirect_uri],
		});
		const { client_id } = (await reg.json()) as { client_id: string };
		const res = await consentPage(client_id, redirect_uri);
		assert.equal(res.status, 200);
		const html = await res.text();
		const where = html.indexOf(`<b class="host">${who}</b> wants`);
		const name = html.indexOf("Test official");
		assert.ok(where > 0, "where it goes leads the sentence");
		assert.ok(name > where, "the chosen name comes after");
	}
});

test("Allow, as <label>: same site only (use_session)", async () => {
	const reg = await register(
		new Request(`${BASE}/oauth/register`, {
			method: "POST",
			body: JSON.stringify({ client_name: "t", redirect_uris: [REDIRECT] }),
		}),
	);
	const { client_id } = (await reg.json()) as { client_id: string };
	const cookie = (access.issue("secret-code")?.cookie ?? "").split(";")[0];
	const body = () =>
		new URLSearchParams({
			response_type: "code",
			client_id,
			redirect_uri: REDIRECT,
			state: "s",
			code_challenge: crypto.randomBytes(32).toString("base64url"),
			code_challenge_method: "S256",
			scope: "mcp",
			resource: `${BASE}/api/mcp`,
			use_session: "1",
		});
	const post = (headers: Record<string, string>) =>
		authorizePost(
			new Request(`${BASE}/oauth/authorize`, {
				method: "POST",
				headers: {
					"content-type": "application/x-www-form-urlencoded",
					cookie,
					...headers,
				},
				body: body(),
			}),
		);
	const same = await post({ "sec-fetch-site": "same-origin" });
	assert.equal(same.status, 302);
	assert.match(same.headers.get("location") ?? "", /code=/);
	const cross = await post({
		"sec-fetch-site": "cross-site",
		origin: "https://evil.example",
	});
	assert.equal(cross.status, 403);
	const foreignOrigin = await post({ origin: "https://evil.example" });
	assert.equal(foreignOrigin.status, 403);
});
