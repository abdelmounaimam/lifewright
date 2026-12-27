// The tables of the migrations, described for typed queries. A new table is two edits: its CREATE TABLE
// in the next migration, its description here. src/server/db.test.ts fails until both agree.

import type { Caller } from "@lifewright/app/server";
import {
	boolean,
	doublePrecision,
	index,
	integer,
	jsonb,
	pgSchema,
	text,
	timestamp,
} from "drizzle-orm/pg-core";

import type {
	Asked,
	Back,
	Channel,
	OfferStatus,
	Per,
	Remote,
	StepKind,
	TextStatus,
} from "#/jobs/contract";

/** The app's own Postgres schema: its name is the id of module.json. */
export const db = pgSchema("jobs");

const time = (name: string) => timestamp(name, { withTimezone: true });
const kept = () => ({
	id: text("id").primaryKey(),
	owner: text("owner").notNull(),
	createdAt: time("created_at").notNull().defaultNow(),
});
const common = () => ({
	...kept(),
	removedAt: time("removed_at"),
});
const pay = () => ({
	payMin: doublePrecision("pay_min"),
	payMax: doublePrecision("pay_max"),
	payCurrency: text("pay_currency"),
	/** null: for a year */
	payPer: text("pay_per").$type<Per>(),
	payHours: doublePrecision("pay_hours"),
});

export const companies = db.table("companies", {
	...kept(),
	name: text("name").notNull(),
	nameKey: text("name_key").notNull(),
	careersUrl: text("careers_url"),
	board: text("board"),
	followed: boolean("followed").notNull().default(false),
	readAt: time("read_at"),
	readFound: integer("read_found"),
	readProblem: text("read_problem"),
});

export const offers = db.table(
	"offers",
	{
		...common(),
		companyId: text("company_id").notNull(),
		sourceId: text("source_id"),
		foundBy: text("found_by")
			.$type<"computer" | "person" | "assistant">()
			.notNull(),
		title: text("title").notNull(),
		url: text("url"),
		place: text("place"),
		remote: text("remote").$type<Remote>(),
		...pay(),
		postedOn: text("posted_on"),
		body: text("body"),
		why: text("why"),
		foundOn: text("found_on").notNull(),
		status: text("status").$type<OfferStatus>().notNull().default("new"),
		refusedWhy: text("refused_why"),
		seenAt: time("seen_at"),
		decidedAt: time("decided_at"),
		closedOn: text("closed_on"),
	},
	(t) => [index("offers_owner_status_idx").on(t.owner, t.status)],
);

export const applications = db.table(
	"applications",
	{
		...common(),
		companyId: text("company_id").notNull(),
		offerId: text("offer_id"),
		title: text("title").notNull(),
		url: text("url"),
		place: text("place"),
		source: text("source"),
		...pay(),
		note: text("note"),
		waitingFor: text("waiting_for"),
		waitingUntil: text("waiting_until"),
	},
	(t) => [index("applications_owner_idx").on(t.owner, t.createdAt)],
);

export const steps = db.table(
	"application_steps",
	{
		...common(),
		applicationId: text("application_id").notNull(),
		kind: text("kind").$type<StepKind>().notNull(),
		day: text("day").notNull(),
		proof: text("proof"),
		note: text("note"),
	},
	(t) => [index("application_steps_idx").on(t.owner, t.applicationId)],
);

export const facts = db.table("facts", {
	...common(),
	kind: text("kind").$type<"fact" | "story">().notNull(),
	title: text("title").notNull(),
	body: text("body"),
	proof: text("proof"),
	confirmedOn: text("confirmed_on"),
});

export const texts = db.table(
	"texts",
	{
		...common(),
		applicationId: text("application_id").notNull(),
		channel: text("channel").$type<Channel>().notNull(),
		question: text("question"),
		maxChars: integer("max_chars"),
		writtenBy: text("written_by").$type<"person" | "assistant">().notNull(),
		draft: text("draft").notNull(),
		final: text("final"),
		status: text("status").$type<TextStatus>().notNull().default("draft"),
		sentOn: text("sent_on"),
		sentStep: text("sent_step"),
		beforeSent: text("before_sent").$type<"draft" | "agreed">(),
		finalBy: text("final_by").$type<"person" | "assistant">(),
	},
	(t) => [index("texts_owner_idx").on(t.owner, t.applicationId)],
);

export const textFacts = db.table(
	"text_facts",
	{
		id: text("id").primaryKey(),
		owner: text("owner").notNull(),
		textId: text("text_id").notNull(),
		place: integer("place").notNull(),
		says: text("says").notNull(),
		factId: text("fact_id"),
	},
	(t) => [index("text_facts_idx").on(t.owner, t.textId)],
);

export const textMarks = db.table(
	"text_marks",
	{
		...common(),
		textId: text("text_id").notNull(),
		truth: integer("truth"),
		relevance: integer("relevance"),
		story: integer("story"),
		honesty: integer("honesty"),
		specificity: integer("specificity"),
		tone: integer("tone"),
		comment: text("comment"),
		rewrite: text("rewrite"),
		markedOn: text("marked_on").notNull(),
	},
	(t) => [index("text_marks_idx").on(t.owner, t.textId)],
);

export const settings = db.table("settings", {
	owner: text("owner").primaryKey(),
	answers: jsonb("answers").$type<Caller["answers"]>().notNull().default({}),
	neverWords: jsonb("never_words").$type<string[]>().notNull().default([]),
	prepareUnasked: boolean("prepare_unasked").notNull().default(false),
	said: jsonb("said").$type<Asked[]>().notNull().default([]),
});

export const lastLook = db.table("last_look", {
	owner: text("owner").primaryKey(),
	leftOut: jsonb("left_out").$type<Back["titles"]>().notNull().default([]),
});

export const tables = {
	companies,
	offers,
	applications,
	steps,
	facts,
	texts,
	textFacts,
	textMarks,
	settings,
	lastLook,
};
