// Run: pnpm test. A lost phone: every way there is to end what a person has open, on PGlite in memory. A
// restart is a second reading of the database (`load`), with the environment it would start with.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, afterEach, beforeEach, test } from "node:test";

import { networkOf } from "./http/network";
import {
	access,
	appMeta,
	closeDb,
	config,
	getDb,
	oauth,
	oauthTokens,
	push,
	sessions,
	withEnv,
} from "./test-kit";

const BASE = "http://localhost:3127";
const REDIRECT = "http://localhost:8976/callback";
const LONG = { me: "abcd-efgh-jkmn-pqrs", other: "bcde-fghj-kmnp-qrst" };
const codes = (me = LONG.me) => `me:${me},other:${LONG.other}`;

beforeEach(async () => {
	process.env.ACCESS_CODES = codes();
	await sessions.load();
});
afterEach(() => {
	access.accessCodeFailures.clear();
	oauth.registrations.clear();
});
after(closeDb);

const pair = (setCookie: string) => setCookie.split(";")[0] ?? "";
const cookie = (label: string) => pair(access.issueCookie(label));
const isIn = (c: string) => access.readAccess(c) !== null;

/** The tokens the assistant holds after "Allow, as me" with this session. */
async function connect(session: string) {
	const post = (path: string, body: Record<string, string>, json = false) =>
		new Request(`${BASE}${path}`, {
			method: "POST",
			headers: { cookie: session },
			body: json ? JSON.stringify(body) : new URLSearchParams(body),
		});
	const reg = await oauth.register(
		new Request(`${BASE}/oauth/register`, {
			method: "POST",
			body: JSON.stringify({ redirect_uris: [REDIRECT] }),
		}),
	);
	const { client_id } = (await reg.json()) as { client_id: string };
	const verifier = crypto.randomBytes(32).toString("base64url");
	const allowed = await oauth.authorizePost(
		post("/oauth/authorize", {
			response_type: "code",
			client_id,
			redirect_uri: REDIRECT,
			code_challenge: crypto
				.createHash("sha256")
				.update(verifier)
				.digest("base64url"),
			code_challenge_method: "S256",
			use_session: "1",
		}),
	);
	const code = new URL(allowed.headers.get("location") ?? "").searchParams.get(
		"code",
	);
	const ask = async (body: Record<string, string>) => {
		const res = await oauth.token(post("/oauth/token", { client_id, ...body }));
		return {
			status: res.status,
			...((await res.json()) as {
				access_token: string;
				refresh_token: string;
			}),
		};
	};
	const first = await ask({
		grant_type: "authorization_code",
		code: code ?? "",
		code_verifier: verifier,
	});
	return {
		...first,
		works: async () =>
			(await oauth.labelForToken(
				`Bearer ${first.access_token}`,
				new Request(`${BASE}/api/mcp`),
			)) !== null,
		renew: async () =>
			(
				await ask({
					grant_type: "refresh_token",
					refresh_token: first.refresh_token,
				})
			).status,
	};
}

test("sign out everywhere: the cookies, the assistant and the other devices of one person, now and after a restart", async () => {
	const [phone, laptop, kim] = [cookie("me"), cookie("me"), cookie("other")];
	const assistant = await connect(phone);
	const assistantOfKim = await connect(kim);
	const device = (n: string) => ({
		endpoint: `https://fcm.googleapis.com/fcm/send/${n}`,
		keys: { p256dh: "BPhoneKey", auth: "auth" },
	});
	for (const n of ["phone", "laptop"])
		await push.saveSub("me", device(n), { alerts: true, updates: false });
	assert.ok(isIn(phone) && (await assistant.works()));

	await sessions.endAll("me", device("laptop").endpoint);
	const again = cookie("me");
	const closed = async () => {
		assert.ok(!isIn(phone) && !isIn(laptop));
		assert.equal(await assistant.works(), false);
		assert.equal(await assistant.renew(), 400);
		// the one who asked, and everyone else, are still in
		assert.ok(isIn(again) && isIn(kim));
		assert.equal(await assistantOfKim.works(), true);
		assert.deepEqual(
			(await push.readSubs("me")).map((s) => s.endpoint),
			[device("laptop").endpoint],
		);
	};
	await closed();
	await sessions.load();
	await closed();
});

test("a new code, alone, ends what the old one opened", async () => {
	const phone = cookie("me");
	const kim = cookie("other");
	const assistant = await connect(phone);
	const assistantOfKim = await connect(kim);
	await withEnv({ ACCESS_CODES: codes("wxyz-wxyz-2345-2345") }, async () => {
		// at once, before anything was read again
		assert.equal(isIn(phone), false);
		assert.equal(await assistant.works(), false);
		await sessions.load();
		assert.equal(await assistant.renew(), 400);
		assert.ok(isIn(kim) && (await assistantOfKim.works()));
		assert.ok(isIn(cookie("me")));
	});
	// the old code put back does not bring the old session back
	await sessions.load();
	assert.equal(isIn(phone), false);
});

test("with Google alone, where there is no code: lw says that it was renewed", async () => {
	const google = {
		ACCESS_CODES: undefined,
		GOOGLE_CLIENT_ID: "id",
		GOOGLE_CLIENT_SECRET: "x",
		GOOGLE_ACCOUNTS: "me:me@example.com",
	};
	await withEnv(google, async () => {
		await sessions.load();
		const phone = cookie("me");
		assert.ok(isIn(phone));
		await withEnv({ ACCESS_RENEWED: "me:2026-12-27T10:00:00.000Z" }, () =>
			assert.equal(isIn(phone), false),
		);
	});
});

test("what was opened before this version goes on, until the code changes", async () => {
	const db = await getDb();
	const assistant = await connect(cookie("me"));
	const old = Buffer.from(
		JSON.stringify({ l: "me", e: Date.now() + 60 * 86_400_000 }),
	).toString("base64url");
	const sign = crypto
		.createHmac("sha256", config.sessionSecret())
		.update(old)
		.digest("base64url");
	const phone = `${access.COOKIE}=${old}.${sign}`;
	const asBefore = async () => {
		await db.update(oauthTokens).set({ mark: null });
		await db.delete(appMeta);
	};
	await asBefore();
	await sessions.load();
	assert.ok(isIn(phone) && (await assistant.works()));

	// the new version and the new code arrive together: lw says so
	await asBefore();
	await withEnv(
		{
			ACCESS_CODES: codes("wxyz-wxyz-2345-2345"),
			ACCESS_RENEWED: "me:2026-12-27T10:00:00.000Z",
		},
		async () => {
			await sessions.load();
			assert.equal(isIn(phone), false);
			assert.equal(await assistant.works(), false);
		},
	);
});

test("a backup of before does not sign the lost phone in again", async () => {
	const phone = cookie("me");
	await sessions.endAll("me");
	await (await getDb()).delete(appMeta);
	await sessions.load({ restored: true });
	assert.equal(isIn(phone), false);
	assert.ok(isIn(cookie("me")));
});

// ---- who is kept out by the wrong codes of others ----

const signIn = (code: string, ip: string, cookies = "") =>
	access.accessPost(
		new Request(`${BASE}/api/access`, {
			method: "POST",
			headers: { "x-real-ip": ip, cookie: cookies },
			body: JSON.stringify({ code }),
		}),
	);

test("moved into an empty database, what an app holds stays as it was sent, byte for byte", async () => {
	const db = await getDb();
	const row = async () =>
		JSON.stringify(
			(await db.select().from(appMeta)).filter((r) => r.key === "access_ended"),
		);
	await withEnv(
		{
			ACCESS_CODES: "nour:cdef-ghjk-mnpq-rstu",
			ACCESS_RENEWED: "nour:2026-12-01",
		},
		async () => {
			await db.delete(appMeta);
			// the empty place starts: it takes the new code for one of today
			await sessions.ready();
			assert.ok(access.endedAt("nour") > 0);
			await db.delete(appMeta);
			const sent = {
				nour: { at: 1_766_000_000_000, mark: access.mark("nour") },
			};
			await db.insert(appMeta).values({ key: "access_ended", value: sent });
			const before = await row();
			await sessions.load({ restored: true });
			assert.equal(await row(), before);
			// and a backup that says nothing of it is given nothing to say
			await db.delete(appMeta);
			await withEnv({ ACCESS_CODES: "lou:defg-hjkm-npqr-stuv" }, () =>
				sessions.load({ restored: true }),
			);
			assert.equal(await row(), "[]");
		},
	);
});

test("with the codes of lw, 400 wrong codes from 20 addresses keep nobody out", async () => {
	for (let i = 0; i < 400; i++)
		await signIn(`wrong-${i}`, `100.64.0.${i % 20}`);
	assert.equal((await signIn("wrong", "100.64.0.1")).status, 429);
	assert.equal((await signIn(LONG.me, "198.51.100.7")).status, 200);
});

test("an address of IPv6 is a home: another one of the same /64 is the same guesser", async () => {
	for (let i = 0; i < 20; i++) await signIn("wrong", `2001:db8:1:2::${i + 1}`);
	assert.equal((await signIn(LONG.me, "2001:db8:1:2:ffff::1")).status, 429);
	assert.equal((await signIn(LONG.me, "2001:db8:1:3::1")).status, 200);
	assert.equal(networkOf("::ffff:198.51.100.7"), "198.51.100.7");
	assert.equal(networkOf("fe80::1%eth0"), "fe80:0:0:0::/64");
	assert.equal(networkOf("not:an:address"), "not:an:address");
	assert.equal(networkOf("local"), "local");
});

test("with a short code there is a ceiling, and a device that signed in before is not behind it", async () => {
	const warn = console.warn;
	console.warn = () => {};
	try {
		await withEnv({ ACCESS_CODES: "me:short" }, async () => {
			const first = await signIn("short", "198.51.100.7");
			const device = first.headers.getSetCookie().map(pair)[1] ?? "";
			assert.match(device, /^test_access_device=/);
			assert.equal(isIn(device.replace("_device", "")), false);
			for (let i = 0; i < 220; i++)
				await signIn("wrong", `100.64.${i >> 4}.${i & 15}`);
			assert.equal((await signIn("short", "198.51.100.8")).status, 429);
			assert.equal((await signIn("short", "198.51.100.8", device)).status, 200);
			// it has a count of its own
			for (let i = 0; i < 20; i++) await signIn("no", "198.51.100.8", device);
			assert.equal((await signIn("short", "198.51.100.8", device)).status, 429);
			// and "Sign out everywhere" forgets it
			access.accessCodeFailures.clear();
			access.setEnded("me", Date.now());
			for (let i = 0; i < 220; i++)
				await signIn("wrong", `100.64.${i >> 4}.${i & 15}`);
			assert.equal((await signIn("short", "198.51.100.8", device)).status, 429);
		});
	} finally {
		console.warn = warn;
	}
});
