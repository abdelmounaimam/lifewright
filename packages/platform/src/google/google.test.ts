// Run: pnpm test. Google sign-in against a fake OpenID provider speaking real HTTP (fake-provider.ts),
// so openid-client does the discovery, the code exchange and the ID token checks as it would with
// Google: the happy path, every refusal (login CSRF, replay, another audience, a bad signature, an
// unverified or uninvited email), the redirect after sign-in, the flow's cookie, the connector page,
// the labels and the purge, the configuration errors and the off state.

import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";

import { purgeUnknownOwners } from "../db/purge.server";
import { defineEnv } from "../env.server";
import {
	access,
	closeDb,
	config,
	database,
	getDb,
	oauth,
	pushSubscriptions,
	testEnv,
	withEnv,
} from "../test-kit";
import { type FakeProvider, startFakeProvider } from "./fake-provider";
import { createGoogleSignIn, FLOW_TTL_MS } from "./google.server";

const BASE = "http://localhost:3127";
const CLIENT = { clientId: "test-client.example", clientSecret: "test-secret" };
const GUESTS =
	"me:Me@Example.com,me:me.too@example.com,cousin:cousin@example.com";

let fake: FakeProvider;
const google = createGoogleSignIn({ config, access });

const googleOn = () => ({
	GOOGLE_CLIENT_ID: CLIENT.clientId,
	GOOGLE_CLIENT_SECRET: CLIENT.clientSecret,
	GOOGLE_ACCOUNTS: GUESTS,
	GOOGLE_ISSUER: fake.issuer,
});

before(async () => {
	fake = await startFakeProvider(CLIENT);
	delete process.env.PUBLIC_URL;
	delete process.env.RAILWAY_PUBLIC_DOMAIN;
});
beforeEach(() => {
	process.env.ACCESS_CODES = "me:secret-code,other:other-code";
	Object.assign(process.env, googleOn());
	fake.signInAs({ email: "me@example.com" });
});
afterEach(() => {
	google.attempts.clear();
	for (const k of Object.keys(googleOn())) delete process.env[k];
});
after(async () => {
	await fake.close();
	await closeDb();
});

/** "name=value" of a Set-Cookie line. */
const pair = (setCookie: string) => setCookie.split(";")[0] ?? "";
const cookiesOf = (res: Response) => res.headers.getSetCookie();
const location = (res: Response) => res.headers.get("location") ?? "";

/** The start route: its redirect to the provider, and the flow's cookie it sets. */
async function begin(next?: string) {
	const q = next === undefined ? "" : `?next=${encodeURIComponent(next)}`;
	const res = await google.start(new Request(`${BASE}/api/auth/google${q}`));
	assert.equal(res.status, 302);
	const flow = cookiesOf(res).find((c) => c.startsWith(`${google.COOKIE}=`));
	return { res, flow: flow ?? "", to: location(res) };
}

/** The browser at the provider: it answers with a redirect to the callback. */
async function atProvider(to: string) {
	const res = await fetch(to, { redirect: "manual" });
	assert.equal(res.status, 302);
	return location(res);
}

const finish = (callbackUrl: string, cookie?: string) =>
	google.callback(
		new Request(callbackUrl, { headers: cookie ? { cookie } : {} }),
	);

/** A whole sign-in in one browser. */
async function signIn(next?: string) {
	const { flow, to } = await begin(next);
	const back = await atProvider(to);
	const res = await finish(back, pair(flow));
	return { res, back, flow };
}

/** The label the session cookie of a response opens, or null. */
const sessionOf = (res: Response) => {
	const c = cookiesOf(res).find((x) => x.startsWith(`${access.COOKIE}=`));
	return c ? (access.readAccess(pair(c))?.label ?? null) : null;
};

const refusedWith = (res: Response, code: string) => {
	assert.equal(res.status, 302);
	const to = new URL(location(res), BASE);
	assert.equal(to.pathname, "/signin");
	assert.equal(to.searchParams.get("google_error"), code);
	assert.equal(sessionOf(res), null);
	return to;
};

// ---- the happy path ----

test("a verified, invited email gets the session of its label, whatever its case, and goes back to next", async () => {
	fake.signInAs({ email: "ME@example.COM" });
	const { flow, to } = await begin("/week?d=2026-12-09#top");
	const authorize = new URL(to);
	assert.equal(authorize.origin, fake.issuer);
	assert.equal(authorize.searchParams.get("client_id"), CLIENT.clientId);
	assert.equal(
		authorize.searchParams.get("redirect_uri"),
		`${BASE}/api/auth/google/callback`,
	);
	assert.equal(authorize.searchParams.get("scope"), "openid email");
	assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
	assert.ok(authorize.searchParams.get("state"));
	assert.ok(authorize.searchParams.get("nonce"));
	// the verifier never leaves the server in the clear: only its challenge goes to the provider
	assert.ok(!to.includes("code_verifier"));

	const res = await finish(await atProvider(to), pair(flow));
	assert.equal(res.status, 302);
	assert.equal(location(res), "/week?d=2026-12-09#top");
	assert.equal(sessionOf(res), "me");
	// the flow's cookie is cleared with the answer
	assert.ok(
		cookiesOf(res).some(
			(c) => c.startsWith(`${google.COOKIE}=;`) && c.includes("Max-Age=0"),
		),
	);
	assert.equal(res.headers.get("referrer-policy"), "no-referrer");
	assert.equal(res.headers.get("cache-control"), "no-store");
});

test("a label may have several emails; a label only on the guest list is a label like any other", async () => {
	fake.signInAs({ email: "me.too@example.com" });
	assert.equal(sessionOf((await signIn()).res), "me");
	fake.signInAs({ email: "cousin@example.com" });
	const { res } = await signIn();
	assert.equal(location(res), "/");
	assert.equal(sessionOf(res), "cousin");
	assert.equal(access.isAccessLabel("cousin"), true);
	assert.deepEqual(access.labelList(), ["me", "other", "cousin"]);
});

// ---- where to go after ----

test("next stays on this site: another host, a protocol-relative path or a backslash land on /", async () => {
	for (const next of [
		"https://evil.example/x",
		"//evil.example/x",
		"/\\evil.example",
		"javascript:alert(1)",
	]) {
		const { res } = await signIn(next);
		assert.equal(location(res), "/", next);
		assert.equal(sessionOf(res), "me");
	}
	// the connector's way back: the authorize request, on this site
	const back =
		"/oauth/authorize?client_id=c1&state=s1&redirect_uri=http%3A%2F%2Flocalhost%3A8976%2Fcb";
	assert.equal(location((await signIn(back)).res), back);
	// a refusal keeps where the person was going, on this site only
	fake.signInAs({ email: "stranger@example.com" });
	const refused = refusedWith((await signIn(back)).res, "not_invited");
	assert.equal(refused.searchParams.get("redirect"), back);
	const offsite = refusedWith(
		(await signIn("https://evil.example/")).res,
		"not_invited",
	);
	assert.equal(offsite.searchParams.get("redirect"), null);
});

// ---- refusals ----

test("login CSRF: a callback this browser did not start is refused, even with a valid code", async () => {
	// the attacker's own flow, finished in a browser that holds no flow, or another one
	const attacker = await begin();
	const attackerBack = await atProvider(attacker.to);
	refusedWith(await finish(attackerBack), "expired");
	const victim = await begin();
	refusedWith(await finish(attackerBack, pair(victim.flow)), "expired");
	// a forged flow cookie (wrong signature) is no flow either
	const [name, value] = pair(attacker.flow).split("=");
	refusedWith(
		await finish(attackerBack, `${name}=${value?.slice(0, -2)}xx`),
		"expired",
	);
});

test("replay: a callback address used once is refused the second time", async () => {
	const { res, back, flow } = await signIn();
	assert.equal(sessionOf(res), "me");
	// the browser no longer holds the flow (cleared with the answer)
	refusedWith(await finish(back), "expired");
	// with a copy of the old cookie, the provider refuses the spent code
	refusedWith(await finish(back, pair(flow)), "failed");
});

test("an ID token for another audience, issuer or nonce, expired, or signed with another key is refused", async () => {
	for (const tamper of [
		{ aud: "someone-else.example" },
		{ iss: "https://evil.example" },
		{ nonce: "another-nonce" },
		{ expired: true },
		{ foreignKey: true },
	]) {
		fake.tamper(tamper);
		refusedWith((await signIn()).res, "failed");
	}
	// the signature is checked against the provider's published keys, not only the claims
	const warn = console.warn;
	const said: string[] = [];
	console.warn = (m: string) => said.push(m);
	try {
		fake.tamper({ foreignKey: true });
		refusedWith((await signIn()).res, "failed");
	} finally {
		console.warn = warn;
	}
	assert.match(said.join(), /signature verification failed/);
});

test("an unverified email is refused, an uninvited one too, without saying who is invited", async () => {
	fake.signInAs({ email: "me@example.com", email_verified: false });
	refusedWith((await signIn()).res, "unverified");
	fake.signInAs({ email: "stranger@example.com" });
	const to = refusedWith((await signIn()).res, "not_invited");
	assert.ok(!to.href.includes("stranger"));
	assert.ok(!to.href.includes("example.com"));
});

test("a person who cancels at the provider, or a provider error, comes back with a message", async () => {
	fake.signInAs(null);
	refusedWith((await signIn()).res, "cancelled");
	fake.signInAs({ email: "me@example.com" });
	fake.tamper({ error: "server_error" });
	refusedWith((await signIn()).res, "failed");
});

test("a label removed from the guest list loses its session, and cannot sign in again", async () => {
	fake.signInAs({ email: "cousin@example.com" });
	const { res } = await signIn();
	const session = cookiesOf(res).find((c) => c.startsWith(`${access.COOKIE}=`));
	assert.equal(access.readAccess(pair(session ?? ""))?.label, "cousin");
	// a flow started while invited, finished after the removal
	const started = await begin();
	const back = await atProvider(started.to);
	process.env.GOOGLE_ACCOUNTS = "me:me@example.com";
	assert.equal(access.readAccess(pair(session ?? "")), null);
	assert.equal(access.isAccessLabel("cousin"), false);
	refusedWith(await finish(back, pair(started.flow)), "not_invited");
});

test("the provider unreachable: the sign-in page says so", async () => {
	process.env.GOOGLE_ISSUER = "http://127.0.0.1:1";
	const res = await google.start(new Request(`${BASE}/api/auth/google`));
	refusedWith(res, "unavailable");
});

test("attempts are limited per address", async () => {
	const from = { "x-real-ip": "198.51.100.7" };
	for (let i = 0; i < 30; i++) {
		const res = await google.start(
			new Request(`${BASE}/api/auth/google`, { headers: from }),
		);
		assert.equal(new URL(location(res)).origin, fake.issuer);
	}
	const res = await google.start(
		new Request(`${BASE}/api/auth/google`, { headers: from }),
	);
	refusedWith(res, "too_many");
	// another address is not held back
	const other = await google.start(
		new Request(`${BASE}/api/auth/google`, {
			headers: { "x-real-ip": "198.51.100.8" },
		}),
	);
	assert.equal(new URL(location(other)).origin, fake.issuer);
});

// ---- the flow's cookie ----

test("the flow's cookie: HttpOnly, SameSite=Lax, only for the callback, ten minutes, Secure in production", async () => {
	const { flow } = await begin();
	assert.match(flow, /; HttpOnly/);
	assert.match(flow, /; SameSite=Lax/);
	assert.match(flow, /; Path=\/api\/auth\/google\/callback/);
	assert.match(flow, new RegExp(`; Max-Age=${FLOW_TTL_MS / 1000}$`));
	assert.doesNotMatch(flow, /Secure/);
	await withEnv(
		{
			NODE_ENV: "production",
			SESSION_SECRET: "a-throwaway-secret-of-32-characters",
		},
		async () => {
			const prod = await begin();
			assert.match(prod.flow, /; Secure/);
		},
	);
});

// ---- the connector's sign-in page ----

test("the connector page offers Google when it is on and nobody is signed in, and keeps its policy", async () => {
	const reg = await oauth.register(
		new Request(`${BASE}/oauth/register`, {
			method: "POST",
			body: JSON.stringify({
				client_name: "test",
				redirect_uris: ["http://localhost:8976/cb"],
			}),
		}),
	);
	const { client_id } = (await reg.json()) as { client_id: string };
	const authorize = `${BASE}/oauth/authorize?${new URLSearchParams({
		response_type: "code",
		client_id,
		redirect_uri: "http://localhost:8976/cb",
		state: "s1",
		code_challenge: "x".repeat(43),
		code_challenge_method: "S256",
	})}`;
	const page = async (cookie?: string) => {
		const res = await oauth.authorizeGet(
			new Request(authorize, { headers: cookie ? { cookie } : {} }),
		);
		return {
			html: await res.text(),
			csp: res.headers.get("content-security-policy"),
		};
	};
	const on = await page();
	const href = /<a class="google" href="([^"]+)"/.exec(on.html)?.[1] ?? "";
	assert.ok(href.startsWith("/api/auth/google?next="));
	const next = new URL(href.replaceAll("&amp;", "&"), BASE).searchParams.get(
		"next",
	);
	const nextUrl = new URL(next ?? "", BASE);
	assert.equal(nextUrl.pathname, "/oauth/authorize");
	assert.deepEqual(
		Object.fromEntries(nextUrl.searchParams),
		Object.fromEntries(new URL(authorize).searchParams),
	);
	assert.match(on.html, /Continue with Google/);
	assert.equal(
		on.csp,
		"default-src 'none'; style-src 'unsafe-inline'; form-action 'self' http://localhost:8976; frame-ancestors 'none'; base-uri 'none'",
	);
	// the Google flow comes back to that request signed in: the page asks to allow as the label
	const { res } = await signIn(next ?? "");
	assert.equal(location(res), next);
	const session = cookiesOf(res).find((c) => c.startsWith(`${access.COOKIE}=`));
	const signedIn = await page(pair(session ?? ""));
	assert.match(signedIn.html, /Allow, as me/);
	assert.doesNotMatch(signedIn.html, /Continue with Google/);
	// off: the page with an access code alone
	for (const k of Object.keys(googleOn())) delete process.env[k];
	const off = await page();
	assert.doesNotMatch(off.html, /Continue with Google|api\/auth\/google/);
	assert.equal(off.csp, on.csp);
});

// ---- labels and the purge ----

test("the purge of unknown owners keeps the labels only on the guest list", async () => {
	const db = await getDb();
	const row = (owner: string) => ({
		owner,
		endpoint: `https://push.example/${owner}`,
		p256dh: "k",
		auth: "a",
		prefs: {},
	});
	await db
		.insert(pushSubscriptions)
		.values([row("me"), row("cousin"), row("gone")]);
	await purgeUnknownOwners(getDb, access.labelList(), database.schemaName);
	const owners = (await db.select().from(pushSubscriptions))
		.map((r) => r.owner)
		.sort();
	assert.deepEqual(owners, ["cousin", "me"]);
	await db.delete(pushSubscriptions);
});

test("with Google on, ACCESS_CODES may be empty in production: the guest list alone signs in", async () => {
	await withEnv(
		{
			NODE_ENV: "production",
			ACCESS_CODES: undefined,
			SESSION_SECRET: "a-throwaway-secret-of-32-characters",
		},
		async () => {
			assert.deepEqual(testEnv.problems(), []);
			assert.deepEqual(access.labelList(), ["me", "cousin"]);
			assert.equal(sessionOf((await signIn()).res), "me");
		},
	);
});

// ---- off ----

test("off: both routes answer 404, the labels and /api/access know nothing of Google", async () => {
	for (const k of Object.keys(googleOn())) delete process.env[k];
	assert.equal(google.enabled(), false);
	assert.equal(access.googleEnabled(), false);
	assert.equal(
		(await google.start(new Request(`${BASE}/api/auth/google`))).status,
		404,
	);
	assert.equal(
		(
			await google.callback(
				new Request(`${BASE}/api/auth/google/callback?code=x&state=y`),
			)
		).status,
		404,
	);
	assert.deepEqual(access.labelList(), ["me", "other"]);
	assert.equal(access.isAccessLabel("cousin"), false);
	const who = access.handlers.GET({
		request: new Request(`${BASE}/api/access`),
	});
	assert.deepEqual(await who.json(), { ok: false, label: null });
	// on: the sign-in page learns it from the same answer
	Object.assign(process.env, googleOn());
	const on = access.handlers.GET({
		request: new Request(`${BASE}/api/access`),
	});
	assert.deepEqual(await on.json(), { ok: false, label: null, google: true });
});

// ---- configuration ----

test("configuration: all three or none, one label per email, a well-formed list, an https issuer", () => {
	const check = (vars: Record<string, string>) =>
		defineEnv(
			{},
			{ source: () => ({ NODE_ENV: "development", ...vars }) },
		).problems();
	assert.deepEqual(check({}), []);
	assert.deepEqual(
		check({
			GOOGLE_CLIENT_ID: "id",
			GOOGLE_CLIENT_SECRET: "secret-value",
			GOOGLE_ACCOUNTS: "me:me@example.com",
		}),
		[],
	);
	const partial = check({ GOOGLE_CLIENT_ID: "id-value-123" });
	assert.equal(partial.length, 1);
	assert.match(
		partial[0] ?? "",
		/^GOOGLE_CLIENT_SECRET, GOOGLE_ACCOUNTS: required/,
	);
	assert.ok(!partial.join().includes("id-value-123"));
	const twice = check({
		GOOGLE_CLIENT_ID: "id",
		GOOGLE_CLIENT_SECRET: "secret-value",
		GOOGLE_ACCOUNTS: "me:Same@example.com,other:same@example.com",
	});
	assert.deepEqual(twice, [
		"GOOGLE_ACCOUNTS: the same email is listed under two labels",
	]);
	assert.ok(!twice.join().includes("same@"));
	assert.deepEqual(
		check({
			GOOGLE_CLIENT_ID: "id",
			GOOGLE_CLIENT_SECRET: "secret-value",
			GOOGLE_ACCOUNTS: "me@example.com",
		}),
		["GOOGLE_ACCOUNTS: every entry must be label:email"],
	);
	// the same email twice under the same label is harmless
	assert.deepEqual(
		check({
			GOOGLE_CLIENT_ID: "id",
			GOOGLE_CLIENT_SECRET: "secret-value",
			GOOGLE_ACCOUNTS: "me:a@example.com, me:A@example.com",
		}),
		[],
	);
	assert.match(
		check({ GOOGLE_ISSUER: "http://evil.example" }).join(),
		/^GOOGLE_ISSUER: must be an https URL/,
	);
	assert.deepEqual(check({ GOOGLE_ISSUER: "http://127.0.0.1:4100" }), []);
	assert.deepEqual(
		check({ GOOGLE_ISSUER: "https://accounts.google.com/" }),
		[],
	);
});

test("a duplicate email signs nobody in, even if the server were started anyway", async () => {
	process.env.GOOGLE_ACCOUNTS = "me:me@example.com,other:me@example.com";
	refusedWith((await signIn()).res, "not_invited");
});
