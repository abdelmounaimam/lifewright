// The infrastructure tables every app of the platform may have, for drizzle's typed queries:
// app_meta (small server state), and for an app with an MCP server or notifications, the OAuth tables
// and push_subscriptions. Each app owns one Postgres schema named after it (food, money, ...), and its
// copy of these tables lives there, next to its domain tables: so several apps can share one database
// without two `oauth_clients` meeting. The SQL that creates them stays in each app's numbered migrations
// (their names and checksums are recorded in each database): this file only describes them.
//
//   // the app's src/db/schema.ts
//   export const food = pgSchema("food");
//   export const { appMeta, oauthClients, oauthTokens, oauthCodes, pushSubscriptions } = infraTables(food);

import {
	index,
	jsonb,
	type PgSchema,
	primaryKey,
	text,
	timestamp,
} from "drizzle-orm/pg-core";

/** A timestamp with time zone, read as a Date. */
export const ts = (name: string) =>
	timestamp(name, { withTimezone: true, mode: "date" });

export type StoredPushPrefs = Record<string, boolean>;

/** The infrastructure tables, declared in the app's schema (an app takes the ones its migrations create). */
export function infraTables(schema: PgSchema<string>) {
	const oauthClients = schema.table(
		"oauth_clients",
		{
			clientId: text("client_id").primaryKey(),
			clientName: text("client_name"),
			redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
			auth: text("auth")
				.$type<"none" | "client_secret_post" | "client_secret_basic">()
				.notNull(),
			secretHash: text("secret_hash"),
			createdAt: ts("created_at").notNull().defaultNow(),
		},
		(t) => [index("oauth_clients_created_at_idx").on(t.createdAt)],
	);

	const oauthTokens = schema.table(
		"oauth_tokens",
		{
			tokenHash: text("token_hash").primaryKey(),
			kind: text("kind").$type<"access" | "refresh">().notNull(),
			label: text("label").notNull(),
			clientId: text("client_id")
				.notNull()
				.references(() => oauthClients.clientId, { onDelete: "cascade" }),
			resource: text("resource").notNull(),
			expiresAt: ts("expires_at").notNull(),
			/** refresh tokens: when it was exchanged (a later use is a reuse) */
			rotatedAt: ts("rotated_at"),
			/** the access code it was given under, as access.server.ts marks it; null: before there were marks */
			mark: text("mark"),
		},
		(t) => [
			index("oauth_tokens_expires_at_idx").on(t.expiresAt),
			index("oauth_tokens_label_idx").on(t.label),
			index("oauth_tokens_client_id_idx").on(t.clientId),
		],
	);

	/** Authorization codes (sha256 hex), single use, ten minutes. A used one stays until then: seen again, it
	 * revokes what it gave. */
	const oauthCodes = schema.table(
		"oauth_codes",
		{
			codeHash: text("code_hash").primaryKey(),
			clientId: text("client_id")
				.notNull()
				.references(() => oauthClients.clientId, { onDelete: "cascade" }),
			redirectUri: text("redirect_uri").notNull(),
			challenge: text("challenge").notNull(),
			label: text("label").notNull(),
			resource: text("resource").notNull(),
			expiresAt: ts("expires_at").notNull(),
			mark: text("mark"),
			usedAt: ts("used_at"),
		},
		(t) => [index("oauth_codes_expires_at_idx").on(t.expiresAt)],
	);

	const pushSubscriptions = schema.table(
		"push_subscriptions",
		{
			owner: text("owner").notNull(),
			endpoint: text("endpoint").notNull(),
			p256dh: text("p256dh").notNull(),
			auth: text("auth").notNull(),
			prefs: jsonb("prefs").$type<StoredPushPrefs>().notNull(),
			createdAt: ts("created_at").notNull().defaultNow(),
			updatedAt: ts("updated_at").notNull().defaultNow(),
		},
		(t) => [primaryKey({ columns: [t.owner, t.endpoint] })],
	);

	const appMeta = schema.table("app_meta", {
		key: text("key").primaryKey(),
		value: jsonb("value").$type<unknown>().notNull(),
		updatedAt: ts("updated_at").notNull().defaultNow(),
	});

	return { oauthClients, oauthTokens, oauthCodes, pushSubscriptions, appMeta };
}

/** The infrastructure tables of one app, as infraTables declares them. */
export type InfraTables = ReturnType<typeof infraTables>;
/** app_meta, as createMeta reads and writes it. */
export type AppMetaTable = InfraTables["appMeta"];
/** The three OAuth tables, as createOAuth reads and writes them. */
export type OAuthTables = Pick<
	InfraTables,
	"oauthClients" | "oauthTokens" | "oauthCodes"
>;
/** push_subscriptions, as createPush reads and writes it. */
export type PushSubscriptionsTable = InfraTables["pushSubscriptions"];
