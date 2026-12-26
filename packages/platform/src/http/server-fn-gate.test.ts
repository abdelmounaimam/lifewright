// Run: pnpm test. The session gate of server function calls (an app's src/start.ts), and GET
// /api/access, the one question asked signed out.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { before, test } from "node:test";

import { access, gate } from "../test-kit.ts";
import {
	createServerFnGate,
	isPlainPayload,
	isServerFnId,
	serverFnPayloadRefusal,
} from "./server-fn-gate.ts";

const { accessGet, COOKIE, issue } = access;
const { serverFnGuard, serverFnRefusal } = gate;

const SECRET = "abcdefghijklmnopqrstuvwxyz0123456789";

before(() => {
	process.env.ACCESS_CODES = "me:secret-code";
	process.env.SESSION_SECRET = SECRET;
});

/** A cookie signed with the server's secret, for any label and expiry. */
function signed(label: string, expires: number) {
	const payload = Buffer.from(
		JSON.stringify({ l: label, e: expires }),
	).toString("base64url");
	const sig = crypto
		.createHmac("sha256", SECRET)
		.update(payload)
		.digest("base64url");
	return `${COOKIE}=${payload}.${sig}`;
}

const valid = () => {
	const c = issue("secret-code");
	assert.ok(c);
	return c.cookie.split(";")[0];
};
const forged = () => {
	// the payload of a real cookie for another label, with the real signature: the HMAC no longer matches
	const [name, value] = valid().split("=");
	const [, sig] = value.split(".");
	const payload = Buffer.from(
		JSON.stringify({ l: "intruder", e: Date.now() + 1e9 }),
	).toString("base64url");
	return `${name}=${payload}.${sig}`;
};
const expired = () => signed("me", Date.now() - 1000);

const call = (method: string, cookie?: string) =>
	new Request("http://localhost/_serverFn/abc", {
		method,
		headers: cookie ? { cookie } : {},
	});

for (const method of ["GET", "POST"]) {
	test(`server function ${method}: a valid cookie goes through`, () => {
		assert.equal(serverFnRefusal(call(method, valid()), "serverFn"), null);
		// among other cookies
		assert.equal(
			serverFnRefusal(call(method, `a=1; ${valid()}; b=2`), "serverFn"),
			null,
		);
	});

	for (const [name, cookie] of [
		["no", undefined],
		["a forged", forged],
		["an expired", expired],
		["a garbage", () => `${COOKIE}=nope`],
	] as const)
		test(`server function ${method}: ${name} cookie is refused with a plain 401`, async () => {
			const res = serverFnRefusal(
				call(method, typeof cookie === "function" ? cookie() : cookie),
				"serverFn",
			);
			assert.ok(res);
			assert.equal(res.status, 401);
			assert.equal(res.headers.get("cache-control"), "private, no-store");
			assert.match(res.headers.get("content-type") ?? "", /^text\/plain/);
			assert.equal(await res.text(), "Sign in again.");
		});
}

test("a revoked label is refused even with a well signed, unexpired cookie", () => {
	const res = serverFnRefusal(
		call("POST", signed("removed", Date.now() + 1e9)),
		"serverFn",
	);
	assert.equal(res?.status, 401);
});

test("pages and API routes are not the gate's business (they check on their own)", () => {
	assert.equal(serverFnRefusal(call("GET"), "router"), null);
	assert.equal(serverFnRefusal(call("POST", expired()), "router"), null);
});

test("GET /api/access: signed in, signed out, forged, expired; never cached", async () => {
	const ask = async (cookie?: string) => {
		const res = accessGet(
			new Request("http://localhost/api/access", {
				headers: cookie ? { cookie } : {},
			}),
		);
		assert.equal(res.status, 200);
		assert.equal(res.headers.get("cache-control"), "private, no-store");
		return res.json();
	};
	assert.deepEqual(await ask(valid()), { ok: true, label: "me" });
	assert.deepEqual(await ask(), { ok: false, label: null });
	assert.deepEqual(await ask(forged()), { ok: false, label: null });
	assert.deepEqual(await ask(expired()), { ok: false, label: null });
});

const ID = "0e312dfcdcf71c83a689b93897bf1aef1d22fba68bca5571455913e1e8445aef";
const at = (path: string, cookie?: string, method = "GET") =>
	new Request(`http://localhost${path}`, {
		method,
		headers: cookie ? { cookie } : {},
	});

test("server function ids: a build's sha256 hex (deduplicated or not) and dev's base64url JSON", () => {
	assert.ok(isServerFnId(ID));
	assert.ok(isServerFnId(`${ID}_2`));
	const dev = Buffer.from(
		JSON.stringify({ file: "/src/server/x.ts", export: "y" }),
	).toString("base64url");
	assert.ok(isServerFnId(dev));
	for (const bad of ["", "abc", "x", `${ID}!`, ID.toUpperCase(), "%ZZ", "eyJ"])
		assert.equal(isServerFnId(bad), false, bad);
});

test("the guard before TanStack Start: 401 signed out, 404 for a path that names no function", async () => {
	for (const method of ["GET", "POST"]) {
		for (const path of [
			"/_serverFn/",
			"/_serverFn//x",
			"/_serverFn/abc",
			`/_serverFn/${ID}`,
		]) {
			const res = serverFnGuard(at(path, undefined, method));
			assert.equal(res?.status, 401, `${method} ${path}`);
		}
		for (const path of [
			"/_serverFn/",
			"/_serverFn//x",
			"/_serverFn/junk!@",
			"/_serverFn/abc",
		]) {
			const res = serverFnGuard(at(path, valid(), method));
			assert.equal(res?.status, 404, `${method} ${path}`);
			assert.equal(res?.headers.get("cache-control"), "private, no-store");
			assert.equal(await res?.text(), "Not found.");
		}
		assert.equal(serverFnGuard(at(`/_serverFn/${ID}`, valid(), method)), null);
		assert.equal(
			serverFnGuard(at(`/_serverFn/${ID}/extra`, valid(), method)),
			null,
		);
	}
	// not a server function call: none of its business
	assert.equal(serverFnGuard(at("/_serverFnX")), null);
	assert.equal(serverFnGuard(at("/goals")), null);
});

// ---- the payload, before Start parses it ----

const FN = `/_serverFn/${"a".repeat(64)}`;
/** What TanStack Start's client sends for { data: { day, meal, items: [shared, shared] } } (Seroval). */
const LEGIT = JSON.stringify({
	t: {
		t: 10,
		i: 0,
		p: {
			k: ["data"],
			v: [
				{
					t: 10,
					i: 1,
					p: {
						k: ["day", "meal", "n", "u", "ok", "when", "items", "again"],
						v: [
							{ t: 1, s: "2026-11-21" },
							{ t: 1, s: "lunch" },
							{ t: 0, s: -1.5 },
							{ t: 2, s: 1 },
							{ t: 2, s: 2 },
							{ t: 5, i: 2, s: "1970-01-01T00:00:00.000Z" },
							{
								t: 9,
								i: 3,
								a: [
									{
										t: 10,
										i: 4,
										p: { k: ["id"], v: [{ t: 1, s: "x" }] },
										o: 0,
									},
									{ t: 4, i: 4 },
								],
								o: 0,
							},
							{ t: 4, i: 2 },
						],
					},
					o: 0,
				},
			],
		},
		o: 0,
	},
	f: 127,
	m: [4, 2],
});

const post = (body: string, type = "application/json") =>
	new Request(`http://localhost${FN}`, {
		method: "POST",
		headers: { "content-type": type, cookie: "x" },
		body,
	});
const get = (payload: string | null) =>
	new Request(
		`http://localhost${FN}${payload === null ? "" : `?payload=${encodeURIComponent(payload)}`}`,
	);

test("a payload Start cannot read as plain data gets a plain 400, no stack", async () => {
	const logged: string[] = [];
	const log = (l: string) => logged.push(l);
	for (const bad of [
		"garbage",
		"{",
		"",
		"null",
		"1",
		"[]",
		'{"t":999}',
		'{"foo":1}',
		'{"t":{"t":77},"f":127,"m":[]}',
		// a Map, a Promise, a plugin node: never sent by this app
		'{"t":{"t":15,"i":0,"e":[]},"f":127,"m":[]}',
		'{"t":{"t":12,"i":0,"s":1},"f":127,"m":[]}',
		'{"t":{"t":25,"i":0,"c":"x","s":{}},"f":127,"m":[]}',
		// a reference to an ancestor (a cycle), or to nothing
		'{"t":{"t":10,"i":0,"p":{"k":["a"],"v":[{"t":4,"i":0}]},"o":0},"f":127,"m":[0]}',
		'{"t":{"t":4,"i":5},"f":127,"m":[5]}',
		// the same id twice, keys and values out of step, a non string key
		'{"t":{"t":9,"i":0,"a":[{"t":9,"i":0,"a":[],"o":0}],"o":0},"f":127,"m":[]}',
		'{"t":{"t":10,"i":0,"p":{"k":["a","b"],"v":[{"t":0,"s":1}]},"o":0},"f":127,"m":[]}',
		'{"t":{"t":10,"i":0,"p":{"k":[1],"v":[{"t":0,"s":1}]},"o":0},"f":127,"m":[]}',
		'{"t":{"t":0,"s":"1"},"f":"x","m":[]}',
	]) {
		for (const req of [post(bad), get(bad)]) {
			const res = await serverFnPayloadRefusal(req, log);
			assert.equal(res?.status, 400, `${req.method} ${bad}`);
			assert.equal(await res?.text(), "That request was malformed.");
			assert.equal(res?.headers.get("cache-control"), "private, no-store");
		}
	}
	assert.ok(
		logged.every((l) => !l.includes("\n")),
		"one line, no stack",
	);
	// deep nesting is refused before it costs anything
	let deep = '{"t":1,"s":"x"}';
	for (let i = 0; i < 40; i++) deep = `{"t":9,"i":${i},"a":[${deep}],"o":0}`;
	assert.equal(
		isPlainPayload(JSON.parse(`{"t":${deep},"f":127,"m":[]}`)),
		false,
	);
});

test("a call of this app goes through, its body still readable after the check", async () => {
	const req = post(LEGIT);
	assert.equal(await serverFnPayloadRefusal(req), null);
	assert.equal(await req.text(), LEGIT, "the check read a clone");
	assert.equal(await serverFnPayloadRefusal(get(LEGIT)), null);
	// no payload at all (a read without arguments), a form post: Start's own business
	assert.equal(await serverFnPayloadRefusal(get(null)), null);
	assert.equal(
		await serverFnPayloadRefusal(
			post("a=1", "application/x-www-form-urlencoded"),
		),
		null,
	);
	assert.equal(
		await serverFnPayloadRefusal(
			new Request(`http://localhost${FN}`, { method: "POST" }),
		),
		null,
	);
	// another path: none of its business
	assert.equal(
		await serverFnPayloadRefusal(
			new Request("http://localhost/api/mcp", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "garbage",
			}),
		),
		null,
	);
});

test("an app's own check runs on signed in calls only, in the gate and in the guard", () => {
	const seen: string[] = [];
	const own = createServerFnGate({
		readAccess: access.readAccess,
		check: (_request, label) => {
			seen.push(label);
			return new Response("refused", { status: 409 });
		},
	});
	assert.equal(own.serverFnRefusal(call("POST"), "serverFn")?.status, 401);
	assert.deepEqual(seen, []);
	assert.equal(
		own.serverFnRefusal(call("POST", valid()), "serverFn")?.status,
		409,
	);
	assert.equal(own.serverFnGuard(call("POST", valid()))?.status, 409);
	assert.equal(own.serverFnRefusal(call("POST", valid()), "router"), null);
	assert.deepEqual(seen, ["me", "me"]);
});
