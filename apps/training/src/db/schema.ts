// The tables of the migrations, described for typed queries. A new table is two edits: its CREATE TABLE
// in the next migration, its description here. src/db/db.test.ts fails until both agree.

import {
	boolean,
	doublePrecision,
	index,
	integer,
	jsonb,
	pgSchema,
	primaryKey,
	text,
	timestamp,
} from "drizzle-orm/pg-core";

/** The app's own Postgres schema: its name is the id of module.json. */
export const db = pgSchema("training");

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** The keys of a record with no column of their own, rebuilt as they were (logbook-codec.server.ts). */
type Extra = Record<string, unknown>;

// ---- the logbook: one row per record, rebuilt into the app's documents by src/server/logbook-codec.server.ts ----

export const workouts = db.table(
	"workouts",
	{
		owner: text("owner").notNull(),
		/** the record's key in the logbook */
		id: text("id").notNull(),
		/** the local date of the workout */
		day: text("day").notNull(),
		dayId: text("day_id").notNull(),
		startedAtMs: doublePrecision("started_at_ms").notNull(),
		endedAtMs: doublePrecision("ended_at_ms"),
		deload: boolean("deload"),
		planId: text("plan_id"),
		note: text("note"),
		updatedAtMs: doublePrecision("updated_at_ms").notNull(),
		deleted: boolean("deleted"),
		absent: jsonb("absent").$type<string[]>(),
		extra: jsonb("extra").$type<Extra>(),
	},
	(t) => [
		primaryKey({ columns: [t.owner, t.id] }),
		index("workouts_owner_day_idx").on(t.owner, t.day),
	],
);

export const workoutEntries = db.table(
	"workout_entries",
	{
		owner: text("owner").notNull(),
		workoutId: text("workout_id").notNull(),
		position: integer("position").notNull(),
		entryId: text("entry_id"),
		key: text("key").notNull(),
		name: text("name").notNull(),
		swapped: boolean("swapped"),
		assisted: boolean("assisted"),
		note: text("note"),
		absent: jsonb("absent").$type<string[]>(),
		extra: jsonb("extra").$type<Extra>(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.workoutId, t.position] })],
);

export const workoutSets = db.table(
	"workout_sets",
	{
		owner: text("owner").notNull(),
		workoutId: text("workout_id").notNull(),
		entryPosition: integer("entry_position").notNull(),
		position: integer("position").notNull(),
		setId: text("set_id").notNull(),
		/** kg; a bodyweight lift: added load (0 = bodyweight, negative = assistance) */
		weightKg: doublePrecision("weight_kg"),
		/** reps, or seconds for a hold */
		reps: doublePrecision("reps"),
		/** reps in reserve (0 = failure) */
		rir: doublePrecision("rir"),
		done: boolean("done"),
		warmUp: boolean("warm_up"),
		absent: jsonb("absent").$type<string[]>(),
		extra: jsonb("extra").$type<Extra>(),
	},
	(t) => [
		primaryKey({
			columns: [t.owner, t.workoutId, t.entryPosition, t.position],
		}),
	],
);

export const bodyLogs = db.table(
	"body_logs",
	{
		owner: text("owner").notNull(),
		id: text("id").notNull(),
		day: text("day").notNull(),
		weightKg: doublePrecision("weight_kg"),
		waistCm: doublePrecision("waist_cm"),
		updatedAtMs: doublePrecision("updated_at_ms").notNull(),
		deleted: boolean("deleted"),
		absent: jsonb("absent").$type<string[]>(),
		extra: jsonb("extra").$type<Extra>(),
	},
	(t) => [
		primaryKey({ columns: [t.owner, t.id] }),
		index("body_logs_owner_day_idx").on(t.owner, t.day),
	],
);

export const plans = db.table(
	"plans",
	{
		owner: text("owner").notNull(),
		id: text("id").notNull(),
		updatedAtMs: doublePrecision("updated_at_ms").notNull(),
		doc: jsonb("doc").$type<unknown>().notNull(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.id] })],
);

export const settings = db.table("settings", {
	owner: text("owner").primaryKey(),
	updatedAtMs: doublePrecision("updated_at_ms"),
	deloadUntil: text("deload_until"),
	restSound: boolean("rest_sound"),
	planId: text("plan_id"),
	planUpdatedAtMs: doublePrecision("plan_updated_at_ms"),
	planLog: jsonb("plan_log").$type<unknown>(),
	absent: jsonb("absent").$type<string[]>(),
	extra: jsonb("extra").$type<Extra>(),
});

// ---- server state ----

/** The latest coach answer of each conversation (src/server/chat-runs.server.ts). */
export const chatRuns = db.table(
	"chat_runs",
	{
		owner: text("owner").notNull(),
		threadId: text("thread_id").notNull(),
		msgId: text("msg_id").notNull(),
		title: text("title").notNull(),
		status: text("status").notNull(),
		events: jsonb("events").$type<unknown>().notNull(),
		startedAtMs: doublePrecision("started_at_ms").notNull(),
		endedAtMs: doublePrecision("ended_at_ms"),
		updatedAt: ts("updated_at").notNull().defaultNow(),
	},
	(t) => [
		primaryKey({ columns: [t.owner, t.threadId] }),
		index("chat_runs_updated_at_idx").on(t.updatedAt),
	],
);

/** The conversations of the coach tab, as the model needs them to go on (src/server/sessions.server.ts). */
export const agentSessions = db.table(
	"agent_sessions",
	{
		sessionId: text("session_id").primaryKey(),
		owner: text("owner").notNull(),
		messages: jsonb("messages").$type<unknown>().notNull(),
		updatedAt: ts("updated_at").notNull().defaultNow(),
	},
	(t) => [index("agent_sessions_updated_at_idx").on(t.updatedAt)],
);

/** The plan the assistant proposed and nobody applied yet, one per person (src/server/drafts.server.ts). */
export const planDrafts = db.table("plan_drafts", {
	owner: text("owner").primaryKey(),
	plan: jsonb("plan").$type<unknown>().notNull(),
	atMs: doublePrecision("at_ms").notNull(),
});

// ---- the boards ----

/** Who joined the boards, under which name and DOTS curve (src/server/board.server.ts). */
export const boardMembers = db.table("board_members", {
	owner: text("owner").primaryKey(),
	name: text("name").notNull(),
	/** the DOTS curve: "m", "f", or null (discipline board only) */
	sex: text("sex").$type<"m" | "f">(),
	joinedAtMs: doublePrecision("joined_at_ms").notNull(),
	updatedAtMs: doublePrecision("updated_at_ms").notNull(),
});

export const tables = {
	workouts,
	workoutEntries,
	workoutSets,
	bodyLogs,
	plans,
	settings,
	chatRuns,
	agentSessions,
	planDrafts,
	boardMembers,
};
