// Run: pnpm test. The security layer of every app: client address, rate limits, the access cookie,
// sign in and its cross site check, the signing key, the boot warning, cache rules, body caps, and what
// a failed server function may tell the screen. The app here is "test" (cookie test_access); each app
// keeps the tests of its own wiring (its routes, its caps) in its security.test.ts.

import assert from "node:assert/strict";
import { afterEach, before, test } from "node:test";

import { createAccess } from "./access.server.ts";
import {
	createBodyLimits,
	DEFAULT_MAX,
	FORM_MAX,
	MCP_MAX,
	SERVER_FN_MAX,
} from "./http/body-limit.ts";
import { cacheControlFor } from "./http/cache.ts";
import { readTextBody } from "./http/json-body.ts";
import { clientIp, createLimiter } from "./http/rate-limit.ts";
import {
	createErrorPolicy,
	GENERIC_ERROR,
	SignedOut,
	UserError,
} from "./http/server-fn-errors.ts";
import { access, config, withEnv } from "./test-kit.ts";

const {
	accessPost,
	COOKIE,
	issue,
	readAccess,
	warnWeakAccessCodes,
	weakAccessLabels,
	accessCodeFailures,
} = access;
const { sessionSecret } = config;
// the caps of an app with an MCP endpoint, OAuth and push
const { bodyCap, bodyRefusal, refuseBody } = createBodyLimits({
	formPaths: ["/oauth/", "/api/access", "/api/push"],
	exact: { "/api/mcp": MCP_MAX },
});
const { publicError } = createErrorPolicy(["FoodError"]);

const BASE = "http://localhost:3127";

before(() => {
	process.env.ACCESS_CODES = "me:secret-code,other:other-code";
});
afterEach(() => {
	accessCodeFailures.clear();
});

// ---- the client address ----

test("clientIp: X-Real-IP, else the rightmost X-Forwarded-For entry, never the leftmost", () => {
	const r = (h: Record<string, string>) =>
		new Request(`${BASE}/`, { headers: h });
	assert.equal(clientIp(r({ "x-real-ip": "198.51.100.9" })), "198.51.100.9");
	assert.equal(
		clientIp(
			r({
				"x-real-ip": "198.51.100.9",
				"x-forwarded-for": "6.6.6.6, 198.51.100.9",
			}),
		),
		"198.51.100.9",
	);
	assert.equal(
		clientIp(r({ "x-forwarded-for": "6.6.6.6, 7.7.7.7 , 203.0.113.7" })),
		"203.0.113.7",
	);
	assert.equal(clientIp(r({})), "local");
});

// ---- the limiter ----

test("limiter: per address, a global ceiling logged once, bounded memory", () => {
	let t = 0;
	const warn = console.warn;
	const logged: string[] = [];
	console.warn = (m: string) => logged.push(m);
	try {
		const l = createLimiter({
			name: "test",
			perKey: 3,
			windowMs: 1000,
			globalPerHour: 10,
			maxKeys: 5,
			now: () => t,
		});
		for (let i = 0; i < 3; i++) l.hit("a");
		assert.equal(l.blocked("a"), true);
		assert.equal(l.blockedBy("a"), "key");
		assert.equal(l.blocked("b"), false);
		assert.equal(l.blockedBy("b"), null);
		t = 1001; // the window passed
		assert.equal(l.blocked("a"), false);
		// many addresses: the global ceiling refuses everyone, with one log line
		for (let i = 0; i < 12; i++) l.hit(`ip${i}`);
		assert.equal(l.blocked("someone-new"), true);
		assert.equal(l.blockedBy("someone-new"), "global");
		assert.equal(logged.length, 1);
		assert.match(logged[0], /test: 10 in the last hour/);
		// never more than maxKeys addresses remembered
		assert.ok(l.size() <= 5, String(l.size()));
		t += 60 * 60 * 1000; // an hour later the ceiling has gone
		assert.equal(l.blocked("someone-new"), false);
	} finally {
		console.warn = warn;
	}
});

// ---- /api/access ----

const signIn = (code: string, headers: Record<string, string> = {}) =>
	accessPost(
		new Request(`${BASE}/api/access`, {
			method: "POST",
			headers: { "content-type": "application/json", ...headers },
			body: JSON.stringify({ code }),
		}),
	);

test("/api/access: 25 wrong codes with fresh cookies and a spoofed leftmost X-Forwarded-For get 429 after the limit", async () => {
	const statuses: number[] = [];
	for (let i = 0; i < 25; i++) {
		const res = await signIn(`guess-${i}`, {
			// a new browser id and a new forged address every time: neither counts
			cookie: `test_gate=fresh${i}abcdefgh`,
			"x-forwarded-for": `10.0.${i}.1, 203.0.113.7`,
		});
		statuses.push(res.status);
	}
	assert.deepEqual(statuses.slice(0, 20), Array(20).fill(401));
	assert.deepEqual(statuses.slice(20), Array(5).fill(429));
	// one address over its count: the per address words
	const again = await signIn("again", {
		"x-forwarded-for": "1.2.3.4, 203.0.113.7",
	});
	assert.deepEqual(await again.json(), {
		error: "Too many attempts. Wait a few minutes.",
	});
	// blocked: even the right code is not looked at (no oracle for guesses)
	const right = await signIn("secret-code", {
		"x-forwarded-for": "1.2.3.4, 203.0.113.7",
	});
	assert.equal(right.status, 429);
	assert.equal(right.headers.get("set-cookie"), null);
	// another address is unaffected, and a right code works there
	const other = await signIn("secret-code", { "x-real-ip": "198.51.100.1" });
	assert.equal(other.status, 200);
	assert.match(other.headers.get("set-cookie") ?? "", /^test_access=/);
});

test("/api/access: the same count behind X-Real-IP, whatever X-Forwarded-For says", async () => {
	for (let i = 0; i < 20; i++)
		await signIn("nope", {
			"x-real-ip": "198.51.100.2",
			"x-forwarded-for": `9.9.9.${i}`,
		});
	assert.equal(
		(await signIn("nope", { "x-real-ip": "198.51.100.2" })).status,
		429,
	);
});

test("/api/access: with a short code, guesses spread over many addresses hit a ceiling", async () => {
	const warn = console.warn;
	console.warn = () => {};
	try {
		for (let i = 0; i < 200; i++)
			await signIn("nope", { "x-real-ip": `100.64.${i >> 8}.${i & 255}` });
		const res = await signIn("nope", { "x-real-ip": "198.51.100.3" });
		assert.equal(res.status, 429);
		// everyone is refused, so it says the app, not this address
		assert.deepEqual(await res.json(), {
			error: "Too many attempts on this app. Try again in a while.",
		});
		assert.equal(res.headers.get("cache-control"), "private, no-store");
		// the app wide ceiling counts over the last hour
		assert.equal(res.headers.get("retry-after"), "3600");
	} finally {
		console.warn = warn;
	}
});

test("/api/access: a 5 MB body is refused with 413, never read whole", async () => {
	// declared: refused before reading
	const declared = await accessPost(
		new Request(`${BASE}/api/access`, {
			method: "POST",
			headers: { "content-length": String(5 * 1024 * 1024) },
			body: "x",
		}),
	);
	assert.equal(declared.status, 413);
	// streamed without a length: cut off past the cap
	let pulled = 0;
	const stream = new ReadableStream<Uint8Array>({
		pull(c) {
			pulled++;
			if (pulled > 5 * 1024) return c.close();
			c.enqueue(new Uint8Array(1024).fill(97));
		},
	});
	const res = await accessPost(
		new Request(`${BASE}/api/access`, {
			method: "POST",
			body: stream,
			duplex: "half",
		} as RequestInit),
	);
	assert.equal(res.status, 413);
	assert.ok(pulled < 40, `read ${pulled} KB`);
});

test("readTextBody: under the cap, empty, over the cap", async () => {
	const post = (body?: string) =>
		new Request(`${BASE}/x`, { method: "POST", body });
	assert.equal(await readTextBody(post("a=1"), 16), "a=1");
	assert.equal(await readTextBody(post(), 16), "");
	assert.equal(await readTextBody(post("a".repeat(17)), 16), null);
});

// ---- the access cookie ----

const cookieOf = (setCookie: string) => setCookie.split(";")[0];

test("access cookie: signed, expires, and dies when its code leaves ACCESS_CODES", async () => {
	const issued = issue("secret-code");
	assert.ok(issued);
	const cookie = cookieOf(issued.cookie);
	assert.deepEqual(readAccess(cookie), { label: "me" });
	assert.match(issued.cookie, /HttpOnly; SameSite=Lax/);

	// a forged payload (another label) with the old signature: refused
	const [payload, sig] = cookie.slice(COOKIE.length + 1).split(".");
	const forged = Buffer.from(
		JSON.stringify({ l: "other", e: Date.now() + 1e9 }),
	).toString("base64url");
	assert.equal(readAccess(`${COOKIE}=${forged}.${sig}`), null);
	assert.equal(readAccess(`${COOKIE}=${payload}.${sig.slice(0, -2)}xx`), null);
	assert.equal(readAccess(`${COOKIE}=${payload}`), null);
	assert.equal(readAccess(null), null);

	// signed with another secret: refused
	await withEnv({ SESSION_SECRET: "another-secret-of-32-characters!" }, () =>
		assert.equal(readAccess(cookie), null),
	);

	// expired
	const realNow = Date.now;
	Date.now = () => realNow() + 61 * 24 * 60 * 60 * 1000;
	try {
		assert.equal(readAccess(cookie), null);
	} finally {
		Date.now = realNow;
	}

	// revoked: the code left ACCESS_CODES
	await withEnv({ ACCESS_CODES: "other:other-code" }, () =>
		assert.equal(readAccess(cookie), null),
	);
	assert.deepEqual(readAccess(cookie), { label: "me" });
});

test("sessionSecret: required in production, purpose-bound", async () => {
	await withEnv({ NODE_ENV: "production", SESSION_SECRET: undefined }, () =>
		assert.throws(() => sessionSecret(), /SESSION_SECRET/),
	);
	await withEnv({ NODE_ENV: "production", SESSION_SECRET: "short" }, () =>
		assert.throws(() => sessionSecret(), /SESSION_SECRET/),
	);
	await withEnv(
		{
			NODE_ENV: "production",
			SESSION_SECRET: "a-secret-of-32-characters-long!!",
		},
		() => {
			assert.equal(sessionSecret(), "a-secret-of-32-characters-long!!");
			assert.equal(
				sessionSecret("oauth"),
				"oauth:a-secret-of-32-characters-long!!",
			);
		},
	);
});

test("boot: a warning (never a refusal) for production codes shorter than 16 characters", async () => {
	const warn = console.warn;
	const logged: string[] = [];
	console.warn = (m: string) => logged.push(m);
	try {
		await withEnv(
			{
				NODE_ENV: "production",
				SESSION_SECRET: "a-secret-of-32-characters-long!!",
				ACCESS_CODES: "me:short,partner:a-long-enough-random-code",
			},
			() => {
				assert.deepEqual(weakAccessLabels(), ["me"]);
				warnWeakAccessCodes();
				// the short code still signs in
				assert.equal(issue("short")?.label, "me");
			},
		);
		assert.equal(logged.length, 1);
		assert.match(logged[0], /me is shorter than 16/);
		assert.ok(!logged[0].includes("short,"), "the code itself is never logged");
	} finally {
		console.warn = warn;
	}
});

// ---- cache rules ----

test("pages are never stored: Back would show one after a sign out; sw.js and the manifest revalidate", () => {
	assert.equal(
		cacheControlFor("/", "text/html; charset=utf-8"),
		"private, no-store",
	);
	assert.equal(cacheControlFor("/settings", "text/html"), "private, no-store");
	assert.equal(cacheControlFor("/sw.js", "text/javascript"), "no-cache");
	assert.equal(
		cacheControlFor("/manifest.webmanifest", "application/manifest+json"),
		"no-cache",
	);
	assert.equal(cacheControlFor("/assets/x.js", "text/javascript"), null);
	assert.equal(
		cacheControlFor("/_serverFn/abc", "application/json"),
		"private, no-store",
	);
});

test("refuseBody: a 413 that closes the connection, its body never read", async () => {
	let pulled = false;
	const body = new ReadableStream<Uint8Array>({
		pull(c) {
			pulled = true;
			c.enqueue(new Uint8Array(1024));
		},
	});
	const req = new Request(`${BASE}/_serverFn/abc`, {
		method: "POST",
		body,
		headers: { "content-length": "400000000" },
		duplex: "half",
	} as RequestInit);
	const res = refuseBody(req, "/_serverFn/abc", "serverFn");
	assert.equal(res?.status, 413);
	assert.equal(res?.headers.get("connection"), "close");
	// the shared plain answer, never cached
	assert.equal(res?.headers.get("content-type"), "text/plain; charset=utf-8");
	assert.equal(res?.headers.get("cache-control"), "private, no-store");
	assert.equal(req.bodyUsed, false);
	assert.equal(pulled, false);
	assert.equal(await res?.text(), "Request body too large");
	const small = new Request(`${BASE}/_serverFn/abc`, {
		method: "POST",
		body: "{}",
		headers: { "content-length": "2" },
	});
	assert.equal(refuseBody(small, "/_serverFn/abc", "serverFn"), null);
});

test("server function errors: the person's own pass, the rest is generic and logged", () => {
	const logged: unknown[] = [];
	const log = (...a: unknown[]) => logged.push(a);
	const signedOut = new SignedOut();
	assert.equal(publicError(signedOut, log), signedOut);
	assert.match(signedOut.message, /sign in/i);
	const own = new UserError("not_found", "That food is gone.");
	assert.equal(publicError(own, log), own);
	const copy = Object.assign(new Error("Meal not found."), {
		name: "UserError",
	});
	assert.equal(publicError(copy, log), copy);
	const food = Object.assign(new Error("Unknown barcode."), {
		name: "FoodError",
	});
	assert.equal(publicError(food, log), food);
	assert.equal(logged.length, 0);
	const sql = new Error('relation "food_log" does not exist');
	const shown = publicError(sql, log) as Error;
	assert.equal(shown.message, GENERIC_ERROR);
	assert.equal(shown.stack?.includes("food_log"), false);
	assert.equal(logged.length, 1);
	// a redirect (a Response) or notFound() is TanStack's control flow: untouched
	const redirect = new Response(null, { status: 307 });
	assert.equal(publicError(redirect, log), redirect);
});

test("body caps: per route, from the declared length, before any read", () => {
	assert.equal(bodyCap("/_serverFn/abc", "serverFn"), SERVER_FN_MAX);
	assert.equal(bodyCap("/api/mcp", "router"), MCP_MAX);
	assert.equal(bodyCap("/oauth/token", "router"), FORM_MAX);
	assert.equal(bodyCap("/api/access", "router"), FORM_MAX);
	assert.equal(bodyCap("/api/push", "router"), FORM_MAX);
	assert.equal(bodyCap("/api/version", "router"), DEFAULT_MAX);
	const call = (contentLength: string | null, method = "POST") =>
		bodyRefusal({
			method,
			pathname: "/_serverFn/abc",
			handlerType: "serverFn",
			contentLength,
		});
	assert.equal(call("120"), null);
	assert.equal(call(String(SERVER_FN_MAX)), null);
	assert.equal(call(String(SERVER_FN_MAX + 1)), 413);
	assert.equal(call("400000000"), 413);
	assert.equal(call("99999999999999999999999"), 413);
	// a server function call that writes must say how long its body is (browsers always do)
	assert.equal(call(null), 411);
	assert.equal(call("chunked"), 411);
	// reads carry their arguments in the URL
	assert.equal(call(null, "GET"), null);
	// other routes without a length read it capped while it streams (readTextBody)
	assert.equal(
		bodyRefusal({
			method: "POST",
			pathname: "/oauth/token",
			handlerType: "router",
			contentLength: null,
		}),
		null,
	);
	assert.equal(
		bodyRefusal({
			method: "POST",
			pathname: "/api/mcp",
			handlerType: "router",
			contentLength: String(MCP_MAX + 1),
		}),
		413,
	);
});

// ---- the /api/access route, as every app mounts it ----

test("the /api/access handlers: sign in and sign out from this site only, JSON only", async () => {
	const post = (headers: Record<string, string>) =>
		access.handlers.POST({
			request: new Request(`${BASE}/api/access`, {
				method: "POST",
				headers,
				body: JSON.stringify({ code: "secret-code" }),
			}),
		});
	const json = { "content-type": "application/json" };
	// another site: refused before the code is looked at, nothing counted, no cookie
	const cross = await post({ ...json, origin: "https://evil.example" });
	assert.equal(cross.status, 403);
	assert.equal(cross.headers.get("set-cookie"), null);
	// this site, but a form (text/plain needs no preflight): refused
	assert.equal(
		(
			await post({
				"content-type": "text/plain",
				"sec-fetch-site": "same-origin",
			})
		).status,
		415,
	);
	const ok = await post({ ...json, "sec-fetch-site": "same-origin" });
	assert.equal(ok.status, 200);
	assert.match(ok.headers.get("set-cookie") ?? "", /^test_access=/);
	// sign out: another site may not
	const out = (headers: Record<string, string>) =>
		access.handlers.DELETE({
			request: new Request(`${BASE}/api/access`, { method: "DELETE", headers }),
		});
	assert.equal(out({ origin: "https://evil.example" }).status, 403);
	const signedOut = out({ "sec-fetch-site": "same-origin" });
	assert.equal(signedOut.status, 200);
	assert.match(signedOut.headers.get("set-cookie") ?? "", /Max-Age=0/);
	// who is signed in: a GET, open to anyone, never cached
	const who = access.handlers.GET({
		request: new Request(`${BASE}/api/access`),
	});
	assert.deepEqual(await who.json(), { ok: false, label: null });
	assert.equal(who.headers.get("cache-control"), "private, no-store");
});

test("who is a valid label, which label a code opens, and the cookie of a label are three questions", () => {
	assert.deepEqual([...access.accessLabels()], ["me", "other"]);
	assert.deepEqual(access.labelList(), ["me", "other"]);
	assert.equal(access.isAccessLabel("other"), true);
	assert.equal(access.isAccessLabel("intruder"), false);
	assert.equal(access.labelForCode(" secret-code "), "me");
	assert.equal(access.labelForCode("nope"), null);
	// a session for a label, decided elsewhere (another way to sign in), reads back as that label
	const cookie = access.issueCookie("other").split(";")[0];
	assert.deepEqual(access.readAccess(cookie), { label: "other" });
	// but never for a label that is not (or no longer) valid
	assert.equal(
		access.readAccess(access.issueCookie("intruder").split(";")[0]),
		null,
	);
});

test("the cookie is named after the app, unless the app names it otherwise", async () => {
	assert.equal(access.COOKIE, "test_access");
	const kept = createAccess({ app: "money", config, cookieName: "mn_access" });
	assert.equal(kept.COOKIE, "mn_access");
	assert.match(kept.issue("secret-code")?.cookie ?? "", /^mn_access=/);
	// one app's cookie is not another's
	const cookie = (kept.issue("secret-code")?.cookie ?? "").split(";")[0];
	assert.equal(access.readAccess(cookie), null);
	// Secure in production only
	await withEnv(
		{
			NODE_ENV: "production",
			SESSION_SECRET: "a-secret-of-32-characters-long!!",
		},
		() => assert.match(access.issueCookie("me"), /; Secure$/),
	);
	assert.doesNotMatch(access.issueCookie("me"), /Secure/);
});

test("no ACCESS_CODES: dev:dev outside production, nobody in production", async () => {
	await withEnv({ ACCESS_CODES: undefined, NODE_ENV: undefined }, () =>
		assert.equal(access.labelForCode("dev"), "dev"),
	);
	await withEnv(
		{
			ACCESS_CODES: undefined,
			NODE_ENV: "production",
			SESSION_SECRET: "a-secret-of-32-characters-long!!",
		},
		() => assert.deepEqual(access.labelList(), []),
	);
});
