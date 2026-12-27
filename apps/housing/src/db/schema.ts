// The tables of the migrations, described for typed queries. src/db/db.test.ts fails until both agree.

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
	uniqueIndex,
} from "drizzle-orm/pg-core";

import type {
	By,
	Channel,
	Decision,
	Facts,
	Given,
	Means,
	Search,
	Slot,
	StepKind,
	Verdict,
	VisitStatus,
} from "#/housing/contract";

/** The app's own Postgres schema: its name is the id of module.json. */
export const db = pgSchema("housing");

const time = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => time("created_at").notNull().defaultNow();
const removedAt = () => time("removed_at");
const owner = () => text("owner").notNull();

export const homes = db.table(
	"homes",
	{
		id: text("id").primaryKey(),
		owner: owner(),
		sourceId: text("source_id"),
		url: text("url"),
		urlKey: text("url_key"),
		site: text("site"),
		title: text("title"),
		place: text("place"),
		address: text("address"),
		lat: doublePrecision("lat"),
		lng: doublePrecision("lng"),
		rent: doublePrecision("rent"),
		charges: doublePrecision("charges"),
		rentAll: doublePrecision("rent_all"),
		bills: doublePrecision("bills"),
		fee: doublePrecision("fee"),
		deposit: doublePrecision("deposit"),
		surface: doublePrecision("surface"),
		rooms: doublePrecision("rooms"),
		furnished: boolean("furnished"),
		floor: text("floor"),
		energy: text("energy"),
		availableOn: text("available_on"),
		landlord: text("landlord").$type<Facts["landlord"]>(),
		description: text("description"),
		photos: jsonb("photos").$type<string[]>(),
		has: jsonb("has").$type<string[]>(),
		hasNot: jsonb("has_not").$type<string[]>(),
		moneyAsked: text("money_asked"),
		pasted: text("pasted"),
		given: jsonb("given").$type<Given>().notNull().default({}),
		unread: boolean("unread").notNull().default(false),
		decision: text("decision").$type<Decision>(),
		reason: text("reason"),
		joinedTo: text("joined_to"),
		joinedBy: text("joined_by").$type<"rule" | "you" | "assistant">(),
		firstSeenOn: text("first_seen_on").notNull(),
		lastSeenOn: text("last_seen_on").notNull(),
		createdAt: createdAt(),
		removedAt: removedAt(),
	},
	(t) => [
		uniqueIndex("homes_source_idx").on(t.owner, t.sourceId),
		uniqueIndex("homes_url_idx").on(t.owner, t.urlKey),
	],
);

export const homePairs = db.table(
	"home_pairs",
	{
		owner: owner(),
		homeA: text("home_a").notNull(),
		homeB: text("home_b").notNull(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.homeA, t.homeB] })],
);

export const ways = db.table(
	"ways",
	{
		owner: owner(),
		fromHome: text("from_home").notNull(),
		toHome: text("to_home").notNull().default(""),
		minutes: integer("minutes").notNull(),
		means: text("means").$type<Means>().notNull(),
		givenBy: text("given_by").$type<By>().notNull(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.fromHome, t.toHome] })],
);

export const contacts = db.table(
	"contacts",
	{
		id: text("id").primaryKey(),
		owner: owner(),
		homeId: text("home_id").notNull(),
		name: text("name"),
		channel: text("channel").$type<Channel>().notNull(),
		phone: text("phone"),
		email: text("email"),
		message: text("message"),
		createdOn: text("created_on").notNull(),
		createdAt: createdAt(),
		removedAt: removedAt(),
	},
	(t) => [index("contacts_owner_idx").on(t.owner, t.homeId)],
);

export const steps = db.table(
	"steps",
	{
		id: text("id").primaryKey(),
		owner: owner(),
		contactId: text("contact_id").notNull(),
		kind: text("kind").$type<StepKind>().notNull(),
		day: text("day").notNull(),
		note: text("note"),
		createdAt: createdAt(),
		removedAt: removedAt(),
	},
	(t) => [index("steps_owner_idx").on(t.owner, t.contactId)],
);

export const visits = db.table(
	"visits",
	{
		id: text("id").primaryKey(),
		owner: owner(),
		homeId: text("home_id").notNull(),
		status: text("status").$type<VisitStatus>().notNull(),
		day: text("day"),
		time: text("time"),
		minutes: integer("minutes"),
		slots: jsonb("slots").$type<Slot[]>().notNull().default([]),
		address: text("address"),
		addressBy: text("address_by").$type<By>(),
		who: text("who"),
		phone: text("phone"),
		note: text("note"),
		liked: jsonb("liked").$type<string[]>().notNull().default([]),
		disliked: jsonb("disliked").$type<string[]>().notNull().default([]),
		verdict: text("verdict").$type<Verdict>(),
		offeredOn: text("offered_on").notNull(),
		createdAt: createdAt(),
		removedAt: removedAt(),
	},
	(t) => [index("visits_owner_idx").on(t.owner, t.day)],
);

export const papers = db.table(
	"papers",
	{
		id: text("id").primaryKey(),
		owner: owner(),
		name: text("name").notNull(),
		ready: boolean("ready").notNull().default(false),
		note: text("note"),
		createdAt: createdAt(),
		removedAt: removedAt(),
	},
	(t) => [index("papers_owner_idx").on(t.owner)],
);

export const search = db.table("search", {
	owner: text("owner").primaryKey(),
	moveBy: text("move_by"),
	rentMax: doublePrecision("rent_max"),
	surfaceMin: doublePrecision("surface_min"),
	furnished: text("furnished").$type<Search["furnished"]>().notNull(),
	places: jsonb("places").$type<string[]>().notNull(),
	dailyPlace: text("daily_place"),
	dailyLat: doublePrecision("daily_lat"),
	dailyLng: doublePrecision("daily_lng"),
	mustHave: jsonb("must_have").$type<string[]>().notNull(),
	giveUpFirst: text("give_up_first").$type<Search["giveUpFirst"]>(),
});

export const sources = db.table(
	"sources",
	{
		owner: owner(),
		name: text("name").notNull(),
		ok: boolean("ok").notNull(),
		answeredAt: time("answered_at"),
	},
	(t) => [primaryKey({ columns: [t.owner, t.name] })],
);

export const tables = {
	homes,
	homePairs,
	ways,
	contacts,
	steps,
	visits,
	papers,
	search,
	sources,
};
