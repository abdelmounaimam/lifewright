// Shared by the package's own tests (*.test.ts): a platform wired as an app would wire it, on the live
// environment, for an app named "test" (cookie test_access), with the infrastructure tables in its
// schema "test" of a PGlite database in memory (the SQL of an app's first migrations), its OAuth
// server and its push.
// Not exported, not imported by apps.

import { pgSchema } from "drizzle-orm/pg-core";

import { createAccess } from "./access.server";
import { createConfig } from "./config.server";
import { createDatabase } from "./db/client.server";
import { createMeta } from "./db/meta.server";
import type { Migration } from "./db/migrate";
import { infraTables } from "./db/schema";
import { defineEnv } from "./env.server";
import { createServerFnGate } from "./http/server-fn-gate";
import { createOAuth } from "./oauth.server";
import { cleanPayload } from "./push/push";
import { createPush } from "./push/push.server";
import { createSessions } from "./sessions.server";

export const testEnv = defineEnv({});
export const config = createConfig(testEnv.platform);
export const access = createAccess({ app: "test", config });
export const gate = createServerFnGate({ readAccess: access.readAccess });

/** Runs `fn` with these variables set (undefined: unset), then puts the environment back. */
export async function withEnv<T>(
	vars: Record<string, string | undefined>,
	fn: () => T | Promise<T>,
): Promise<T> {
	const was = Object.fromEntries(
		Object.keys(vars).map((k) => [k, process.env[k]]),
	);
	const put = (values: Record<string, string | undefined>) => {
		for (const [k, v] of Object.entries(values))
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
	};
	put(vars);
	try {
		return await fn();
	} finally {
		put(was);
	}
}

/** The infrastructure tables as an app's migrations create them (0001_infra, then the OAuth hardening). */
export const INFRA_MIGRATIONS: Migration[] = [
	{
		name: "0001_infra.sql",
		sql: [
			"-- OAuth clients of the MCP server (dynamic client registration). The secret is a sha256 hex, never the secret.",
			"CREATE TABLE oauth_clients (",
			"  client_id     text PRIMARY KEY,",
			"  client_name   text,",
			"  redirect_uris jsonb NOT NULL,",
			"  auth          text NOT NULL CHECK (auth IN ('none', 'client_secret_post', 'client_secret_basic')),",
			"  secret_hash   text,",
			"  created_at    timestamptz NOT NULL DEFAULT now()",
			");",
			"CREATE INDEX oauth_clients_created_at_idx ON oauth_clients (created_at DESC);",
			"",
			"-- Access and refresh tokens, stored as sha256 hex of the token. `label` is the access label (ACCESS_CODES)",
			"-- the token stands for: a label removed from ACCESS_CODES loses every token at once (checked on use).",
			"CREATE TABLE oauth_tokens (",
			"  token_hash text PRIMARY KEY,",
			"  kind       text NOT NULL CHECK (kind IN ('access', 'refresh')),",
			"  label      text NOT NULL,",
			"  client_id  text NOT NULL REFERENCES oauth_clients (client_id) ON DELETE CASCADE,",
			"  resource   text NOT NULL,",
			"  expires_at timestamptz NOT NULL",
			");",
			"CREATE INDEX oauth_tokens_expires_at_idx ON oauth_tokens (expires_at);",
			"CREATE INDEX oauth_tokens_label_idx ON oauth_tokens (label);",
			"",
			"-- Web Push subscriptions, one row per device of an owner (access label).",
			"CREATE TABLE push_subscriptions (",
			"  owner      text NOT NULL,",
			"  endpoint   text NOT NULL,",
			"  p256dh     text NOT NULL,",
			"  auth       text NOT NULL,",
			"  prefs      jsonb NOT NULL,",
			"  created_at timestamptz NOT NULL DEFAULT now(),",
			"  updated_at timestamptz NOT NULL DEFAULT now(),",
			"  PRIMARY KEY (owner, endpoint)",
			");",
			"",
			"-- Small server state, key to JSON value (the last build announced by push, ...).",
			"CREATE TABLE app_meta (",
			"  key        text PRIMARY KEY,",
			"  value      jsonb NOT NULL,",
			"  updated_at timestamptz NOT NULL DEFAULT now()",
			");",
		].join("\n"),
	},
	{
		name: "0002_oauth_hardening.sql",
		sql: [
			"-- Authorization codes, in Postgres rather than in memory: a code issued by the old instance during a",
			"-- deploy overlap still works on the new one. sha256 hex of the code, single use (deleted when",
			"-- exchanged), ten minutes.",
			"CREATE TABLE oauth_codes (",
			"  code_hash    text PRIMARY KEY,",
			"  client_id    text NOT NULL REFERENCES oauth_clients (client_id) ON DELETE CASCADE,",
			"  redirect_uri text NOT NULL,",
			"  challenge    text NOT NULL,",
			"  label        text NOT NULL,",
			"  resource     text NOT NULL,",
			"  expires_at   timestamptz NOT NULL",
			");",
			"CREATE INDEX oauth_codes_expires_at_idx ON oauth_codes (expires_at);",
			"",
			"-- A refresh token is marked rotated instead of deleted when exchanged: presenting it again later is a",
			"-- reuse (a stolen copy), and revokes every token of its client.",
			"ALTER TABLE oauth_tokens ADD COLUMN rotated_at timestamptz;",
			"CREATE INDEX oauth_tokens_client_id_idx ON oauth_tokens (client_id);",
		].join("\n"),
	},
	{
		name: "0003_access_marks.sql",
		sql: `ALTER TABLE oauth_tokens ADD COLUMN mark text;
ALTER TABLE oauth_codes ADD COLUMN mark text, ADD COLUMN used_at timestamptz;`,
	},
];

export const testSchema = pgSchema("test");
export const {
	oauthClients,
	oauthTokens,
	oauthCodes,
	pushSubscriptions,
	appMeta,
} = infraTables(testSchema);
export const schema = {
	oauthClients,
	oauthTokens,
	oauthCodes,
	pushSubscriptions,
	appMeta,
};
export const database = createDatabase({
	app: "test",
	config,
	pgSchema: testSchema,
	schema,
	migrations: () => INFRA_MIGRATIONS,
});
export const { getDb, closeDb } = database;
export const meta = createMeta(getDb, appMeta);

export const oauth = createOAuth({
	app: "Test",
	consent: "read and change your things in Test",
	config,
	access,
	getDb,
	tables: { oauthClients, oauthTokens, oauthCodes },
});

export const sessions = createSessions({
	app: "test",
	access,
	getDb,
	meta,
	tables: { oauthTokens, oauthCodes, pushSubscriptions },
});

export type TestPrefs = { alerts: boolean; updates: boolean };
export const PREFS_OFF: TestPrefs = { alerts: false, updates: false };
export const push = createPush<typeof schema, TestPrefs, "alerts" | "updates">({
	config,
	getDb,
	table: pushSubscriptions,
	meta,
	readPrefs: (x) =>
		x && typeof x === "object"
			? {
					alerts: Reflect.get(x, "alerts") === true,
					updates: Reflect.get(x, "updates") === true,
				}
			: null,
	prefsOff: PREFS_OFF,
	cleanPayload: (p) => cleanPayload(p, { title: "Test", tag: "test" }),
});
