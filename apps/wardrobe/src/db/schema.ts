// The tables of the migrations, described for typed queries. A new table is two edits: its CREATE TABLE in the next
// migration, its description here. src/db/db.test.ts fails until both agree. The shape of a jsonb value is a type of
// the contract.ts next to its service.

import {
	boolean,
	customType,
	doublePrecision,
	index,
	integer,
	pgSchema,
	primaryKey,
	timestamp,
} from "drizzle-orm/pg-core";

import type { Vote } from "#/friends/contract";
import { storable } from "#/lib/plain";
import type {
	Angle,
	Hotspot,
	OutfitPiece,
	OutfitStatus,
	Setting,
	Slots,
} from "#/outfits/contract";
import type { Quality } from "#/pictures/contract";
import type { FailureKind } from "#/pictures/failures";
import type {
	Choices,
	FirstStep,
	Gender,
	Measurements,
	PersonMode,
	PhotoCheck,
	Proportions,
	StylePrefs,
} from "#/profile/contract";
import type {
	CategoryId,
	PieceColour,
	PieceFields,
	PiecePhoto,
	PieceSource,
	Picture,
	SlotId,
	Style,
	UserSizes,
} from "#/rack/contract";
import type {
	PieceCard,
	RunStatus,
	SeriesStatus,
	SeriesTile,
	SeriesVote,
	StylistBlock,
	StylistContext,
} from "#/stylist/contract";

/** The app's own Postgres schema: its name is the id of module.json. */
export const db = pgSchema("wardrobe");

/** Texts come from pages, phones and models: what the database cannot hold is taken out here, once for every column. */
const text = customType<{ data: string }>({
	dataType: () => "text",
	toDriver: storable,
});
const jsonb = customType<{ data: unknown }>({
	dataType: () => "jsonb",
	toDriver: (value) =>
		JSON.stringify(value, (_, v: unknown) =>
			typeof v === "string" ? storable(v) : v,
		),
	fromDriver: (value) =>
		typeof value === "string" ? (JSON.parse(value) as unknown) : value,
});

const time = (name: string) => timestamp(name, { withTimezone: true });
const id = () => text("id").primaryKey();
const owner = () => text("owner").notNull();
const createdAt = () => time("created_at").notNull().defaultNow();

export const pieces = db.table(
	"pieces",
	{
		id: id(),
		owner: owner(),
		category: text("category").$type<CategoryId>().notNull(),
		name: text("name").notNull(),
		brand: text("brand").notNull(),
		group: text("group_name").notNull(),
		price: doublePrecision("price"),
		currency: text("currency").notNull(),
		readDay: text("read_day").notNull(),
		url: text("url"),
		material: text("material").notNull(),
		fit: text("fit").notNull(),
		visual: text("visual").notNull(),
		style: text("style").$type<Style>().notNull(),
		owned: boolean("owned").notNull(),
		note: text("note").notNull(),
		colours: jsonb("colours").$type<PieceColour[]>().notNull(),
		from: text("source").$type<PieceSource>().notNull(),
		away: boolean("away").notNull().default(false),
		addedBy: text("added_by"),
		createdAt: createdAt(),
		removedAt: time("removed_at"),
		removedBy: text("removed_by"),
	},
	(t) => [index("pieces_owner_idx").on(t.owner, t.createdAt)],
);

export const drafts = db.table("drafts", {
	id: id(),
	owner: owner(),
	from: text("source").$type<"link" | "picture">().notNull(),
	url: text("url"),
	found: jsonb("found").$type<Partial<PieceFields>>().notNull(),
	photos: jsonb("photos").$type<PiecePhoto[]>().notNull(),
	problem: text("problem"),
	costUsd: doublePrecision("cost_usd").notNull().default(0),
	createdAt: createdAt(),
});

export const profiles = db.table("profiles", {
	owner: text("owner").primaryKey(),
	gender: text("gender").$type<Gender>(),
	adultDay: text("adult_day"),
	measurements: jsonb("measurements").$type<Partial<Measurements>>().notNull(),
	proportions: jsonb("proportions").$type<Proportions>(),
	sizes: jsonb("sizes").$type<Partial<UserSizes>>().notNull(),
	style: jsonb("style").$type<StylePrefs>().notNull(),
	passed: jsonb("passed").$type<FirstStep[]>().notNull().default([]),
	doneAt: time("done_at"),
	photoRemovals: jsonb("photo_removals")
		.$type<Record<string, number>>()
		.notNull()
		.default({}),
});

export const referencePhotos = db.table(
	"reference_photos",
	{
		owner: owner(),
		slot: integer("slot").notNull(),
		picture: jsonb("picture").$type<Picture>().notNull(),
		day: text("day").notNull(),
		check: jsonb("photo_check").$type<PhotoCheck>().notNull(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.slot] })],
);

export const choices = db.table("choices", {
	owner: text("owner").primaryKey(),
	chosen: jsonb("chosen").$type<Partial<Choices>>().notNull(),
});

export const outfits = db.table(
	"outfits",
	{
		id: id(),
		owner: owner(),
		madeBy: text("made_by").notNull(),
		createdAt: createdAt(),
		status: text("status").$type<OutfitStatus>().notNull(),
		slots: jsonb("slots").$type<Slots>().notNull(),
		pieces: jsonb("pieces").$type<Omit<OutfitPiece, "here">[]>().notNull(),
		note: text("note").notNull(),
		setting: text("setting").$type<Setting>().notNull(),
		angle: text("angle").$type<Angle>().notNull(),
		quality: text("quality").$type<Quality>().notNull(),
		parentId: text("parent_id"),
		usesParent: boolean("uses_parent").notNull().default(false),
		changedSlot: text("changed_slot").$type<SlotId>(),
		picture: jsonb("picture").$type<Picture>(),
		hotspots: jsonb("hotspots").$type<Hotspot[]>().notNull(),
		approved: boolean("approved").notNull().default(false),
		liked: boolean("liked").notNull().default(false),
		mode: text("person_mode").$type<PersonMode>(),
		requestKey: text("request_key").notNull(),
		queuedAt: time("queued_at"),
		startedAt: time("started_at"),
		beatAt: time("beat_at"),
		failure: text("failure").$type<FailureKind>(),
		expectedUsd: doublePrecision("expected_usd"),
		costUsd: doublePrecision("cost_usd").notNull().default(0),
		conversationId: text("conversation_id"),
		removedAt: time("removed_at"),
		removedBy: text("removed_by"),
	},
	(t) => [index("outfits_owner_idx").on(t.owner, t.createdAt)],
);

export const spending = db.table(
	"spending",
	{
		id: id(),
		owner: owner(),
		spentAt: time("spent_at").notNull().defaultNow(),
		month: text("month").notNull(),
		what: text("what")
			.$type<"picture" | "markers" | "piece" | "photo">()
			.notNull(),
		about: text("about"),
		model: text("model").notNull(),
		usd: doublePrecision("usd").notNull(),
		uncertain: boolean("uncertain").notNull().default(false),
	},
	(t) => [index("spending_owner_idx").on(t.owner, t.month)],
);

export const collections = db.table("collections", {
	id: id(),
	owner: owner(),
	name: text("name").notNull(),
	outfitIds: jsonb("outfit_ids").$type<string[]>().notNull(),
	createdAt: createdAt(),
	updatedAt: time("updated_at").notNull().defaultNow(),
	removedAt: time("removed_at"),
});

export const purchases = db.table(
	"purchases",
	{
		owner: owner(),
		pieceId: text("piece_id").notNull(),
		colour: text("colour").notNull(),
		day: text("day").notNull(),
		price: doublePrecision("price"),
		currency: text("currency").notNull(),
	},
	(t) => [primaryKey({ columns: [t.owner, t.pieceId, t.colour] })],
);

export const voteLinks = db.table("vote_links", {
	id: id(),
	owner: owner(),
	token: text("token").notNull().unique(),
	title: text("title"),
	byName: text("by_name").notNull(),
	outfitIds: jsonb("outfit_ids").$type<string[]>().notNull(),
	createdAt: createdAt(),
	endsAt: time("ends_at").notNull(),
	revokedAt: time("revoked_at"),
	removedAt: time("removed_at"),
});

export const voteVisits = db.table(
	"vote_visits",
	{
		linkId: text("link_id")
			.notNull()
			.references(() => voteLinks.id, { onDelete: "cascade" }),
		visitor: text("visitor").notNull(),
		owner: owner(),
		openedAt: time("opened_at").notNull().defaultNow(),
		votedAt: time("voted_at"),
		network: text("network"),
		liked: jsonb("liked").$type<Vote["liked"]>(),
		disliked: jsonb("disliked").$type<Vote["disliked"]>(),
		podium: jsonb("podium").$type<Vote["podium"]>(),
	},
	(t) => [primaryKey({ columns: [t.linkId, t.visitor] })],
);

export const stylings = db.table("stylings", {
	id: id(),
	owner: owner(),
	stylist: text("stylist").notNull(),
	status: text("status")
		.$type<"waiting" | "accepted" | "declined" | "ended">()
		.notNull(),
	createdAt: createdAt(),
	answeredAt: time("answered_at"),
});

export const suggestions = db.table("suggestions", {
	id: id(),
	owner: owner(),
	stylist: text("stylist").notNull(),
	title: text("title").notNull(),
	outfitIds: jsonb("outfit_ids").$type<string[]>().notNull(),
	status: text("status").$type<"waiting" | "accepted" | "declined">().notNull(),
	createdAt: createdAt(),
});

export const stylistConversations = db.table("stylist_conversations", {
	id: id(),
	owner: owner(),
	title: text("title"),
	inputTokens: integer("input_tokens").notNull().default(0),
	createdAt: createdAt(),
	updatedAt: time("updated_at").notNull().defaultNow(),
	removedAt: time("removed_at"),
});

const conversationId = () =>
	text("conversation_id")
		.notNull()
		.references(() => stylistConversations.id, { onDelete: "cascade" });

export const stylistMessages = db.table("stylist_messages", {
	id: id(),
	owner: owner(),
	conversationId: conversationId(),
	position: integer("position").notNull(),
	role: text("role").$type<"user" | "assistant">().notNull(),
	blocks: jsonb("blocks").$type<StylistBlock[]>().notNull(),
	/** messages of the model's own format, written and read by stylist/run.server.ts only */
	transcript: jsonb("transcript").$type<unknown[]>().notNull(),
	context: jsonb("context").$type<StylistContext>(),
	feedback: text("feedback").$type<"up" | "down">(),
	createdAt: createdAt(),
});

export const stylistRuns = db.table("stylist_runs", {
	id: id(),
	owner: owner(),
	conversationId: conversationId(),
	messageId: text("message_id").notNull(),
	status: text("status").$type<RunStatus>().notNull(),
	startedAt: time("started_at").notNull().defaultNow(),
	finishedAt: time("finished_at"),
	costUsd: doublePrecision("cost_usd").notNull().default(0),
});

export const stylistLooks = db.table("stylist_looks", {
	id: id(),
	owner: owner(),
	conversationId: conversationId(),
	items: jsonb("items").$type<PieceCard[]>().notNull(),
	outerOpen: boolean("outer_open").notNull(),
	why: text("why").notNull(),
	outfitId: text("outfit_id"),
	createdAt: createdAt(),
});

export const stylistSeries = db.table("stylist_series", {
	id: id(),
	owner: owner(),
	conversationId: conversationId(),
	title: text("title").notNull(),
	axis: text("axis").notNull(),
	tiles: jsonb("tiles").$type<SeriesTile[]>().notNull(),
	status: text("status").$type<SeriesStatus>().notNull(),
	vote: jsonb("vote").$type<SeriesVote>(),
	createdAt: createdAt(),
});

export const tasteNotes = db.table("taste_notes", {
	id: id(),
	owner: owner(),
	body: text("body").notNull(),
	createdAt: createdAt(),
	removedAt: time("removed_at"),
});

export const tables = {
	pieces,
	drafts,
	profiles,
	referencePhotos,
	choices,
	outfits,
	spending,
	collections,
	purchases,
	voteLinks,
	voteVisits,
	stylings,
	suggestions,
	stylistConversations,
	stylistMessages,
	stylistRuns,
	stylistLooks,
	stylistSeries,
	tasteNotes,
};
