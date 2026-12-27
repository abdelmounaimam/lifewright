// The routes every app has, as its route files use them: who gets in, who is refused, and that nothing
// of one person reaches another.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, afterEach, before, describe, test } from "node:test";

import {
	DEFAULT_MAX,
	FORM_MAX,
	MCP_MAX,
	SERVER_FN_MAX,
} from "@lifewright/platform/http";

import * as routes from "../src/server/routes";
import { type FakeProvider, startFakeProvider } from "../src/testing";
import { BASE, CODES, cookieOf, exampleApp } from "./example";

const server = exampleApp({
	notifications: [{ id: "evening", label: "Evening", detail: "Each evening" }],
});
const alex = cookieOf(server, "alex");
let sam = cookieOf(server, "sam");
after(server.closeDb);
afterEach(() => server.access.accessCodeFailures.clear());

const ask = (
	path: string,
	{
		cookie,
		method = "GET",
		json,
		form,
	}: {
		cookie?: string;
		method?: string;
		json?: unknown;
		form?: Record<string, string>;
	} = {},
) => ({
	request: new Request(`${BASE}${path}`, {
		method,
		headers: {
			...(cookie ? { cookie } : {}),
			...(json === undefined ? {} : { "content-type": "application/json" }),
		},
		body: form
			? new URLSearchParams(form)
			: json === undefined
				? undefined
				: JSON.stringify(json),
	}),
});

test("health and version: public, no data, never cached", async () => {
	const res = await routes.health.GET();
	assert.equal(res.status, 200);
	assert.deepEqual(await res.json(), {
		ok: true,
		version: "test",
		builtAt: 0,
		db: "ok",
	});
	const version = routes.version.GET();
	assert.equal(version.headers.get("cache-control"), "no-store");
	assert.deepEqual(await version.json(), { id: "test", builtAt: 0 });
});

describe("the door", () => {
	test("a code gives a cookie named after the app; a wrong one does not", async () => {
		const path = "/api/access";
		const wrong = await routes.access.POST(
			ask(path, { method: "POST", json: { code: "nope" } }),
		);
		assert.equal(wrong.status, 401);
		const right = await routes.access.POST(
			ask(path, { method: "POST", json: { code: CODES.alex } }),
		);
		assert.equal(right.status, 200);
		assert.match(right.headers.get("set-cookie") ?? "", /^example_access=/);
		const out = await routes.access.DELETE(
			ask(path, { method: "DELETE", cookie: alex }),
		);
		assert.match(out.headers.get("set-cookie") ?? "", /Max-Age=0/i);
	});

	test("sign out everywhere: the other devices are out, the one that asks stays", async () => {
		const path = "/api/access?everywhere";
		const phone = cookieOf(server, "sam");
		const laptop = cookieOf(server, "sam");
		const live = await routes.live.GET(ask("/api/live", { cookie: phone }));
		const everywhere = (cookie?: string) =>
			routes.access.DELETE(ask(path, { method: "DELETE", cookie, json: {} }));
		assert.equal((await everywhere()).status, 401);
		const elsewhere = ask(path, { method: "DELETE", cookie: phone, json: {} });
		elsewhere.request.headers.set("sec-fetch-site", "cross-site");
		assert.equal((await routes.access.DELETE(elsewhere)).status, 403);

		const res = await everywhere(laptop);
		assert.equal(res.status, 200);
		const again = (res.headers.get("set-cookie") ?? "").split(";")[0];
		const status = async (cookie?: string) =>
			(await routes.push.GET(ask("/api/push", { cookie }))).status;
		assert.deepEqual(
			await Promise.all([phone, laptop, again, alex].map(status)),
			[401, 401, 200, 200],
		);
		// its open screen has ended
		await live.text();
		sam = cookieOf(server, "sam");
	});

	test("who is signed in, with their formats; nobody signed out", async () => {
		const me = await routes.access.GET(ask("/api/access", { cookie: alex }));
		const { ok, label, viewer } = (await me.json()) as Record<string, unknown>;
		assert.deepEqual([ok, label], [true, "alex"]);
		assert.deepEqual(viewer, server.viewer("alex"));
		const out = await routes.access.GET(ask("/api/access"));
		assert.deepEqual(await out.json(), { ok: false, label: null });
		const forged = `${alex.split("=")[0]}=e30.forged`;
		const no = await routes.access.GET(ask("/api/access", { cookie: forged }));
		assert.deepEqual(await no.json(), { ok: false, label: null });
	});

	test("without a session: 401 everywhere data is", async () => {
		const refused = [
			routes.live.GET(ask("/api/live")),
			routes.push.GET(ask("/api/push")),
			...(["PUT", "PATCH", "DELETE"] as const).map((method) =>
				routes.push[method](ask("/api/push", { method, json: {} })),
			),
			routes.pushTest.POST(
				ask("/api/push/send-test", { method: "POST", json: {} }),
			),
		];
		for (const res of refused) assert.equal((await res).status, 401);
		const mcp = await routes.mcp.POST(
			ask("/api/mcp", {
				method: "POST",
				// the cookie of the app is not a token
				cookie: alex,
				json: { jsonrpc: "2.0", id: 1, method: "tools/list" },
			}),
		);
		assert.equal(mcp.status, 401);
		assert.match(
			mcp.headers.get("www-authenticate") ?? "",
			/resource_metadata=/,
		);
	});

	test("a request body is capped before it is read, by route", () => {
		const { bodyCap, bodyRefusal } = server.bodyLimits;
		assert.equal(bodyCap("/_serverFn/abc", "serverFn"), SERVER_FN_MAX);
		assert.equal(bodyCap("/api/mcp", "router"), MCP_MAX);
		for (const path of ["/oauth/token", "/api/access", "/api/push"])
			assert.equal(bodyCap(path, "router"), FORM_MAX, path);
		assert.equal(bodyCap("/api/version", "router"), DEFAULT_MAX);
		assert.equal(
			bodyRefusal({
				method: "POST",
				pathname: "/_serverFn/abc",
				handlerType: "serverFn",
				contentLength: String(SERVER_FN_MAX + 1),
			}),
			413,
		);
	});
});

describe("notifications", () => {
	const device = (n: string) => ({
		endpoint: `https://fcm.googleapis.com/fcm/send/${n}`,
		keys: { p256dh: "p".repeat(20), auth: "a".repeat(16) },
	});
	const state = async (cookie: string, n: string) =>
		(await (
			await routes.push.GET(
				ask(`/api/push?endpoint=${encodeURIComponent(device(n).endpoint)}`, {
					cookie,
				}),
			)
		).json()) as {
			enabled: boolean;
			device: boolean | null;
			kinds: { id: string; on: boolean }[];
		};

	test("off without keys, and it says so", async () => {
		assert.equal((await state(alex, "a")).enabled, false);
		const res = await routes.push.PUT(
			ask("/api/push", {
				method: "PUT",
				cookie: alex,
				json: { subscription: device("a") },
			}),
		);
		assert.equal(res.status, 503);
	});

	describe("with keys", () => {
		before(() => {
			process.env.VAPID_PUBLIC_KEY = "public";
			process.env.VAPID_PRIVATE_KEY = "private";
			process.env.VAPID_SUBJECT = "https://example.com";
		});
		after(() => {
			delete process.env.VAPID_PUBLIC_KEY;
			delete process.env.VAPID_PRIVATE_KEY;
			delete process.env.VAPID_SUBJECT;
		});
		const put = async (cookie: string, subscription: unknown) =>
			(
				await routes.push.PUT(
					ask("/api/push", { method: "PUT", cookie, json: { subscription } }),
				)
			).status;

		test("a browser belongs to the last person who turned it on; nobody removes another's", async () => {
			assert.equal(await put(alex, { endpoint: "https://evil.example" }), 400);
			assert.equal(await put(alex, device("shared")), 200);
			assert.equal(await put(alex, device("phone")), 200);
			assert.equal((await state(alex, "shared")).device, true);
			assert.equal(await put(sam, device("shared")), 200);
			assert.equal((await state(alex, "shared")).device, null);
			assert.equal((await state(sam, "shared")).device, true);
			const remove = (cookie: string) =>
				routes.push.DELETE(
					ask("/api/push", {
						method: "DELETE",
						cookie,
						json: { endpoint: device("phone").endpoint },
					}),
				);
			await remove(sam);
			assert.equal((await state(alex, "phone")).device, true);
			await remove(alex);
			assert.equal((await state(alex, "phone")).device, null);
		});

		test("the account's choices: every kind with its switch, for one person", async () => {
			const choose = (json: unknown) =>
				routes.push.PATCH(
					ask("/api/push", { method: "PATCH", cookie: alex, json }),
				);
			assert.equal((await choose({ kind: "other", on: true })).status, 400);
			assert.equal((await choose({ kind: "evening" })).status, 400);
			assert.equal((await choose({ kind: "evening", on: false })).status, 200);
			const on = async (cookie: string) =>
				(await state(cookie, "x")).kinds.map((k) => [k.id, k.on]);
			assert.deepEqual(await on(alex), [
				["evening", false],
				["updates", true],
			]);
			assert.deepEqual(await on(sam), [
				["evening", true],
				["updates", true],
			]);
		});
	});
});

test("the connector: an assistant signs in with a code and works for that person only", async () => {
	const prm = (await routes.protectedResource
		.GET(ask("/.well-known/oauth-protected-resource/api/mcp"))
		.json()) as { resource: string };
	assert.equal(prm.resource, `${BASE}/api/mcp`);
	const as = (await routes.authorizationServer
		.GET(ask("/.well-known/oauth-authorization-server"))
		.json()) as { token_endpoint: string };
	assert.equal(as.token_endpoint, `${BASE}/oauth/token`);

	const redirect_uri = "http://localhost:8976/callback";
	const { client_id } = (await (
		await routes.oauthRegister.POST(
			ask("/oauth/register", {
				method: "POST",
				json: { client_name: "Assistant", redirect_uris: [redirect_uri] },
			}),
		)
	).json()) as { client_id: string };
	const verifier = crypto.randomBytes(32).toString("base64url");
	const params = {
		response_type: "code",
		client_id,
		redirect_uri,
		state: "s",
		code_challenge: crypto
			.createHash("sha256")
			.update(verifier)
			.digest("base64url"),
		code_challenge_method: "S256",
		scope: "mcp",
		resource: prm.resource,
	};
	const page = await routes.oauthAuthorize.GET(
		ask(`/oauth/authorize?${new URLSearchParams(params)}`),
	);
	const html = await page.text();
	assert.match(html, /Connect Example/);
	assert.match(html, /read and add notes/);

	const tokenFor = async (access_code: string) => {
		const allowed = await routes.oauthAuthorize.POST(
			ask("/oauth/authorize", {
				method: "POST",
				form: { ...params, access_code },
			}),
		);
		const code = new URL(
			allowed.headers.get("location") ?? "",
		).searchParams.get("code");
		const res = await routes.oauthToken.POST(
			ask("/oauth/token", {
				method: "POST",
				form: {
					grant_type: "authorization_code",
					code: code ?? "",
					client_id,
					redirect_uri,
					code_verifier: verifier,
				},
			}),
		);
		return ((await res.json()) as { access_token: string }).access_token;
	};
	const call = async (token: string, name: string, args = {}) => {
		const { request } = ask("/api/mcp", {
			method: "POST",
			json: {
				jsonrpc: "2.0",
				id: 1,
				method: "tools/call",
				params: { name, arguments: args },
			},
		});
		request.headers.set("authorization", `Bearer ${token}`);
		request.headers.set("accept", "application/json, text/event-stream");
		const res = await routes.mcp.POST({ request });
		assert.equal(res.status, 200);
		return res.text();
	};
	const [forAlex, forSam] = [
		await tokenFor(CODES.alex),
		await tokenFor(CODES.sam),
	];
	await call(forAlex, "add_note", { id: "r1", body: "from the connector" });
	assert.match(await call(forAlex, "read_notes"), /from the connector/);
	assert.doesNotMatch(await call(forSam, "read_notes"), /from the connector/);
});

describe("Google sign-in", () => {
	const CLIENT = {
		clientId: "test-client.example",
		clientSecret: "test-secret",
	};
	let provider: FakeProvider;
	const off = () => {
		for (const k of ["CLIENT_ID", "CLIENT_SECRET", "ACCOUNTS", "ISSUER"])
			delete process.env[`GOOGLE_${k}`];
	};
	before(async () => {
		provider = await startFakeProvider(CLIENT);
	});
	afterEach(off);
	after(() => provider.close());

	test("off: its two routes answer 404", async () => {
		for (const [route, path] of [
			[routes.google, "/api/auth/google"],
			[routes.googleCallback, "/api/auth/google/callback?code=x&state=y"],
		] as const)
			assert.equal((await route.GET(ask(path))).status, 404);
	});

	test("on: an invited account gets the session of its label", async () => {
		process.env.GOOGLE_CLIENT_ID = CLIENT.clientId;
		process.env.GOOGLE_CLIENT_SECRET = CLIENT.clientSecret;
		process.env.GOOGLE_ACCOUNTS =
			"alex:alex@example.com,guest:guest@example.com";
		process.env.GOOGLE_ISSUER = provider.issuer;
		const who = await routes.access.GET(ask("/api/access"));
		assert.deepEqual(await who.json(), {
			ok: false,
			label: null,
			google: true,
		});
		provider.signInAs({ email: "Guest@example.com" });
		const begun = await routes.google.GET(
			ask("/api/auth/google?next=%2Fsettings"),
		);
		assert.equal(begun.status, 302);
		const flow = begun.headers.getSetCookie()[0]?.split(";")[0] ?? "";
		const back = await fetch(begun.headers.get("location") ?? "", {
			redirect: "manual",
		});
		const done = await routes.googleCallback.GET({
			request: new Request(back.headers.get("location") ?? "", {
				headers: { cookie: flow },
			}),
		});
		assert.equal(done.headers.get("location"), "/settings");
		const session = done.headers
			.getSetCookie()
			.find((c) => c.startsWith("example_access="));
		assert.equal(
			server.access.readAccess(session?.split(";")[0] ?? null)?.label,
			"guest",
		);
	});
});
