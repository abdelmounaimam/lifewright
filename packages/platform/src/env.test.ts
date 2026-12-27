// Run: pnpm test. The typed environment: defaults, live reads, the boot check, and the public origin.

import assert from "node:assert/strict";
import { test } from "node:test";

import { z } from "zod";

import { createConfig } from "./config.server.ts";
import { defineEnv, EnvError } from "./env.server.ts";

/** An environment read from a plain object instead of process.env. */
const fixed = (values: Record<string, string | undefined>) =>
	defineEnv(
		{
			FOOD_SOURCE: z.enum(["mock", "off"]).optional(),
			SYNC_TOKEN: z.string().optional(),
		},
		{ source: () => values },
	);

test("defaults are applied, optional stays optional, numbers are numbers", () => {
	const env = fixed({}).get;
	assert.equal(env("DATABASE_POOL_MAX"), 5);
	assert.equal(env("PUSH_ANNOUNCE_DELAY_MS"), 60_000);
	assert.equal(env("PURGE_UNKNOWN_OWNERS"), false);
	assert.equal(env("APP_TZ"), undefined);
	assert.equal(env("ACCESS_CODES"), undefined);
	assert.equal(env("SYNC_TOKEN"), undefined);
	const set = fixed({
		DATABASE_POOL_MAX: "12",
		PURGE_UNKNOWN_OWNERS: "1",
		APP_TZ: "  America/New_York ",
		SYNC_TOKEN: "t",
	}).get;
	assert.equal(set("DATABASE_POOL_MAX"), 12);
	assert.equal(set("PURGE_UNKNOWN_OWNERS"), true);
	assert.equal(set("APP_TZ"), "America/New_York");
	assert.equal(set("SYNC_TOKEN"), "t");
	// anything but "1" is no purge, an empty zone is unset
	assert.equal(
		fixed({ PURGE_UNKNOWN_OWNERS: "true" }).get("PURGE_UNKNOWN_OWNERS"),
		false,
	);
	assert.equal(fixed({ APP_TZ: " " }).get("APP_TZ"), undefined);
});

test("every read is live: a change of the environment is seen at once", () => {
	const values: Record<string, string | undefined> = { ACCESS_CODES: "a:1" };
	const env = fixed(values).get;
	assert.equal(env("ACCESS_CODES"), "a:1");
	values.ACCESS_CODES = "b:2";
	assert.equal(env("ACCESS_CODES"), "b:2");
	delete values.ACCESS_CODES;
	assert.equal(env("ACCESS_CODES"), undefined);
});

test("a variable that does not parse throws on read, naming it and never its value", () => {
	const env = fixed({ FOOD_SOURCE: "secret-looking-value" }).get;
	assert.throws(
		() => env("FOOD_SOURCE"),
		(err: unknown) =>
			err instanceof EnvError &&
			/FOOD_SOURCE/.test(err.message) &&
			!err.message.includes("secret-looking-value"),
	);
	// the other variables still read
	assert.equal(env("DATABASE_POOL_MAX"), 5);
});

test("the boot check lists every problem, the production rule included, without values", () => {
	const right = {
		ACCESS_CODES: "me:abcd-efgh-jkmn-pqrs",
		SESSION_SECRET: "a-secret-of-32-characters-long!!",
	};
	assert.doesNotThrow(() => fixed(right).assertValid());
	const bad = fixed({
		...right,
		NODE_ENV: "production",
		SESSION_SECRET: "short-secret",
		FOOD_SOURCE: "nope",
	});
	const problems = bad.problems();
	assert.equal(problems.length, 2);
	assert.match(problems.join("\n"), /FOOD_SOURCE/);
	assert.match(problems.join("\n"), /SESSION_SECRET: .* required/);
	assert.ok(!problems.join("\n").includes("short-secret"));
	assert.ok(!problems.join("\n").includes("nope"));
	assert.throws(() => bad.assertValid(), EnvError);
	assert.deepEqual(fixed({ NODE_ENV: "production", ...right }).problems(), []);
});

test("without a code or a key of its own, only `vite dev` and a test start", () => {
	const start = (values: Record<string, string>) =>
		fixed(values)
			.problems()
			.map((p) => p.slice(0, p.indexOf(":")));
	// `node .output/server/index.mjs` by hand says nothing of where it runs
	for (const NODE_ENV of ["", "production", "staging"])
		assert.deepEqual(start({ NODE_ENV }), ["SESSION_SECRET", "ACCESS_CODES"]);
	assert.deepEqual(start({}), ["SESSION_SECRET", "ACCESS_CODES"]);
	assert.deepEqual(start({ NODE_ENV: "development" }), []);
	assert.deepEqual(start({ NODE_TEST_CONTEXT: "child-v8" }), []);
	assert.throws(
		() => createConfig(fixed({}).platform).sessionSecret(),
		/SESSION_SECRET is required/,
	);
	const google = {
		GOOGLE_CLIENT_ID: "id",
		GOOGLE_CLIENT_SECRET: "x",
		GOOGLE_ACCOUNTS: "me:me@example.com",
	};
	assert.deepEqual(start(google), ["SESSION_SECRET"]);
});

test("an app's own rule joins the boot check", () => {
	const env = defineEnv(
		{ SYNC_TOKEN: z.string().optional() },
		{
			source: () => ({ NODE_ENV: "development" }),
			rules: [() => "SYNC_TOKEN: required by this app"],
		},
	);
	assert.deepEqual(env.problems(), ["SYNC_TOKEN: required by this app"]);
});

test("the public origin: PUBLIC_URL, else Railway's domain, else the request's own", () => {
	const origin = (values: Record<string, string | undefined>) =>
		createConfig(fixed(values).platform).baseUrl(
			new Request("http://localhost:3000/x"),
		);
	assert.equal(origin({}), "http://localhost:3000");
	assert.equal(
		origin({ RAILWAY_PUBLIC_DOMAIN: "food.up.railway.app" }),
		"https://food.up.railway.app",
	);
	assert.equal(
		origin({
			PUBLIC_URL: "https://food.example//",
			RAILWAY_PUBLIC_DOMAIN: "food.up.railway.app",
		}),
		"https://food.example",
	);
});
