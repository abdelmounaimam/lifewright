// A small app for the tests of the frame: one table of notes, two tools, two people.

import { randomBytes } from "node:crypto";

import { profileSchema } from "@lifewright/core/profile";
import { eq } from "drizzle-orm";
import { pgSchema, text } from "drizzle-orm/pg-core";
import { z } from "zod";

import { defineEnv } from "../src/env";
import { type AppServerOptions, createAppServer } from "../src/server/index";
import { data, READ, toolKit, WRITE } from "../src/server/mcp";
import { freshPostgresDatabase } from "../src/testing";

export const BASE = "http://localhost:3999";
export const CODES = { alex: "alex-code-000001", sam: "sam-code-0000002" };
process.env.ACCESS_CODES = `alex:${CODES.alex},sam:${CODES.sam}`;
process.env.PUBLIC_URL = "";
process.env.RAILWAY_PUBLIC_DOMAIN = "";

export const MODULE = {
	version: 1,
	id: "example",
	name: "Example",
	tagline: "An app under test.",
	kinds: ["app"],
	status: "ready",
	app: { port: 3999, accent: 200, connector: true },
	questions: [
		{
			id: "goal",
			ask: "How many notes a day?",
			why: "It is shown on the first screen.",
			type: "number",
			min: 1,
			max: 20,
			default: 3,
		},
	],
};

const db = pgSchema("example");
export const notes = db.table("notes", {
	id: text("id").primaryKey(),
	owner: text("owner").notNull(),
	day: text("day").notNull(),
	body: text("body").notNull(),
});
const tables = { notes };

const MIGRATION = {
	name: "0100_notes.sql",
	sql: `CREATE TABLE notes (id text PRIMARY KEY, owner text NOT NULL, day text NOT NULL, body text NOT NULL);
SELECT live_table('notes');`,
};

const { defineTool } = toolKit<typeof tables>();
export const TOOLS = [
	defineTool({
		name: "read_notes",
		title: "Read",
		description: "The notes.",
		inputSchema: {},
		annotations: READ,
		run: async (_args, me) =>
			data(
				`Notes of ${me.owner}.`,
				await me.db.select().from(notes).where(eq(notes.owner, me.owner)),
			),
	}),
	defineTool({
		name: "add_note",
		title: "Add",
		description: "Adds a note.",
		inputSchema: { id: z.string(), body: z.string() },
		annotations: WRITE,
		run: async ({ id, body }, me) => {
			await me.db
				.insert(notes)
				.values({ id, body, owner: me.owner, day: me.today });
			return data("Added.", { id });
		},
	}),
];

export const PROFILE = profileSchema.parse({
	version: 1,
	owner: "alex",
	modules: ["example"],
	people: {
		alex: {
			name: "Alex",
			language: "en",
			locale: "en-US",
			timeZone: "Pacific/Auckland",
			country: "NZ",
			currency: "NZD",
			principles: ["No sugar."],
			modules: { example: { goal: 5 } },
		},
	},
});

export const exampleApp = <Item = unknown>(
	options: Partial<AppServerOptions<typeof tables, Item>> = {},
) =>
	createAppServer({
		module: MODULE,
		env: defineEnv({}),
		pgSchema: db,
		tables,
		migrations: () => [MIGRATION],
		mcp: {
			instructions: "Notes, one line each.",
			consent: "read and add notes",
			tools: TOOLS,
		},
		profile: PROFILE,
		...options,
	});

/** Bytes that say they are a JPEG. */
export const jpeg = (size: number) =>
	Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), randomBytes(size - 3)]);

/**
 * The databases a test runs on: PGlite always, a real Postgres too when TEST_POSTGRES_URL names one. `on`
 * gives the test an app of its own there.
 */
export const DATABASES = (
	process.env.TEST_POSTGRES_URL ? ["pglite", "postgres"] : ["pglite"]
).map((where) => ({
	where,
	on:
		(
			options: Parameters<typeof exampleApp>[0],
			work: (server: ReturnType<typeof exampleApp>) => unknown,
		) =>
		async () => {
			const pg =
				where === "postgres"
					? await freshPostgresDatabase(process.env.TEST_POSTGRES_URL ?? "")
					: null;
			if (pg) process.env.DATABASE_URL = pg.url;
			const server = exampleApp(options);
			try {
				await work(server);
			} finally {
				await server.closeDb();
				delete process.env.DATABASE_URL;
				await pg?.drop();
			}
		},
}));

/** The session cookie an access code gives. */
export function cookieOf(
	server: ReturnType<typeof exampleApp>,
	who: keyof typeof CODES,
) {
	const session = server.access.issue(CODES[who]);
	if (!session) throw new Error(`no session for ${who}`);
	return session.cookie.split(";")[0] ?? "";
}
