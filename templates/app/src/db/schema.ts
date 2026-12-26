// The tables of the migrations, described for typed queries. A new table is two edits: its CREATE TABLE
// in the next migration, its description here. src/log/log.test.ts fails until both agree.

import { index, integer, pgSchema, text, timestamp } from "drizzle-orm/pg-core";

/** The app's own Postgres schema: its name is the id of module.json. */
export const db = pgSchema("starter");

const time = (name: string) => timestamp(name, { withTimezone: true });

export const entries = db.table(
	"entries",
	{
		id: text("id").primaryKey(),
		owner: text("owner").notNull(),
		day: text("day").notNull(),
		body: text("body").notNull(),
		createdAt: time("created_at").notNull().defaultNow(),
		removedAt: time("removed_at"),
	},
	(t) => [index("entries_owner_day_idx").on(t.owner, t.day)],
);

export const settings = db.table("settings", {
	owner: text("owner").primaryKey(),
	goal: integer("goal").notNull(),
});

export const tables = { entries, settings };
