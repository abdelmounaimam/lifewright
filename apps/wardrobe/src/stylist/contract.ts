// The stylist in the app: a conversation on the person's own Anthropic key. It asks, looks on the rack, shows pieces,
// proposes looks and series. It never makes a picture nor a link: the person's tap does.
//
// The model writes no screen. It calls tools, and the server keeps what they show as blocks on the assistant's message.
// A turn (a run) goes on when the browser leaves; `stylistEventsPath` streams what happens in it.

import type { FromKnowledge } from "@lifewright/app/server";
import { z } from "zod";

import { agreedUsd, Quality } from "#/pictures/contract";
import {
	idSchema,
	PiecePhoto,
	SlotIdSchema,
	WebAddress,
} from "#/rack/contract";

export const STYLIST_LIMITS = {
	/** tool calls in one turn before it must answer with what it has */
	stepsPerTurn: 12,
	/** searches of the web in one turn, when they are allowed */
	searchesPerTurn: 3,
	/** past this many tokens a conversation asks to start another */
	conversationTokens: 150_000,
	notesMax: 30,
	noteChars: 120,
	messageChars: 2000,
} as const;

// ---------- What a message shows ----------

/** A piece in a carousel or a look, as it was then: the thread still reads if the piece changes or goes. */
export const PieceCard = z.object({
	pieceId: z.string(),
	/** the colour's code and name */
	colour: z.string(),
	colourName: z.string(),
	hex: z.string().nullable(),
	slot: SlotIdSchema,
	brand: z.string(),
	name: z.string(),
	url: z.string().nullable(),
	price: z.number().nullable(),
	currency: z.string(),
	owned: z.boolean(),
	photo: PiecePhoto.nullable(),
	/** one line from the stylist: why this one */
	reason: z.string().nullable(),
});
export type PieceCard = z.infer<typeof PieceCard>;

/** A page the web search gave. No price: only the page itself, once read, gives one. */
export const FoundLink = z.object({
	url: WebAddress,
	title: z.string(),
	site: z.string(),
	why: z.string().nullable(),
});
export type FoundLink = z.infer<typeof FoundLink>;

export const LookStatus = z.enum([
	/** on the card, waiting for the tap */
	"proposed",
	/** the outfit exists (`outfitId`): flat, or its picture on its way */
	"tried",
]);
export type LookStatus = z.infer<typeof LookStatus>;

export const StylistLook = z.object({
	id: z.string(),
	conversationId: z.string(),
	items: z.array(PieceCard),
	outerOpen: z.boolean(),
	/** the reason for the whole look, one or two sentences */
	why: z.string(),
	/** what is not owned yet; null when a price is missing, or when they are in several currencies */
	total: z.object({ amount: z.number(), currency: z.string() }).nullable(),
	status: LookStatus,
	outfitId: z.string().nullable(),
	createdAt: z.string(),
});
export type StylistLook = z.infer<typeof StylistLook>;

// ---------- Series: several looks to compare, generate and vote on ----------

/** Looks a series proposes, besides its optional reference tile. */
export const SERIES_LOOKS_MIN = 3;
export const SERIES_LOOKS_MAX = 8;
/** The podium of a series vote: gold, silver, bronze. */
export const SERIES_PODIUM = 3;

/**
 * One tile of a series board. A proposed look (`lookId`), or the reference: an outfit the person already has (a
 * previous winner, `outfitId`), shown again so the vote compares against it. It costs nothing.
 */
export const SeriesTile = z.object({
	id: z.string(),
	lookId: z.string().nullable(),
	outfitId: z.string().nullable(),
	/** The one thing this tile changes, a few words ("Navy trousers"); the reference is labelled "Reference". */
	label: z.string(),
	reference: z.boolean(),
});
export type SeriesTile = z.infer<typeof SeriesTile>;

/** The person's vote on a series, by tile id: hearts, crosses, and the top three in order. */
export const SeriesVote = z.object({
	liked: z.array(z.string()),
	disliked: z.array(z.string()),
	podium: z.array(z.string()).max(SERIES_PODIUM),
});
export type SeriesVote = z.infer<typeof SeriesVote>;

export const SeriesStatus = z.enum([
	/** On the board, waiting for "Make them all". */
	"proposed",
	/** The tap happened: the pictures arrive one by one (each outfit has its own status). */
	"generating",
	/** The vote was sent: the board shows the medals and crosses, read only. */
	"voted",
]);
export type SeriesStatus = z.infer<typeof SeriesStatus>;

/** A round of looks proposed together (propose_series): one board in the thread that changes state in place. */
export const StylistSeries = z.object({
	id: z.string(),
	conversationId: z.string(),
	/** A short name for the round ("Trousers"). */
	title: z.string(),
	/** What varies from tile to tile, one sentence, shown under the title. */
	axis: z.string(),
	tiles: z.array(SeriesTile),
	status: SeriesStatus,
	vote: SeriesVote.nullable(),
	createdAt: z.string(),
});
export type StylistSeries = z.infer<typeof StylistSeries>;

/** How one tile came out of a vote, for the receipt the person's vote message shows. */
export const SeriesResult = z.enum([
	"gold",
	"silver",
	"bronze",
	"liked",
	"disliked",
	"skipped",
]);
export type SeriesResult = z.infer<typeof SeriesResult>;

export const StylistBlock = z.discriminatedUnion("type", [
	/** Plain text from the agent (markdown limited to bold, italics and lists), or the person's message. */
	z.object({ type: z.literal("text"), text: z.string() }),
	/** show_pieces: a carousel of pieces of the rack. */
	z.object({ type: z.literal("items"), items: z.array(PieceCard) }),
	/** show_links: pages found on the web. A tap reads one into a draft (`draftFromLink`): nothing is on the rack before */
	z.object({ type: z.literal("links"), links: z.array(FoundLink) }),
	/** what someone they trust said, quoted from the knowledge of the app */
	z.object({ type: z.literal("source"), source: z.custom<FromKnowledge>() }),
	/** ask: one question with chips; `answer` is filled once the person replied (chips or free text). */
	z.object({
		type: z.literal("ask"),
		question: z.string(),
		choices: z.array(z.string()).max(8),
		multiple: z.boolean(),
		answer: z.array(z.string()).nullable(),
	}),
	/** propose_outfit: the look card. The look's live state comes from StylistLook. */
	z.object({ type: z.literal("look"), lookId: z.string() }),
	/** propose_series: the board of a round. Its live state comes from StylistSeries and the looks of its tiles. */
	z.object({ type: z.literal("series"), seriesId: z.string() }),
	/**
	 * The person's vote on a series, as their own message: a compact receipt (a snapshot, so it renders even if the
	 * series changes). Sending it starts the agent's turn.
	 */
	z.object({
		type: z.literal("vote"),
		seriesId: z.string(),
		title: z.string(),
		tiles: z.array(
			z.object({
				tileId: z.string(),
				label: z.string(),
				outfitId: z.string().nullable(),
				result: SeriesResult,
			}),
		),
	}),
	/**
	 * present_pick: the round converged on one outfit. The card shows it with its pieces and offers to keep it in a
	 * collection (name suggested by the agent, created only by the person's tap), a high quality take, and a vote link
	 * for friends. Nothing is created by the agent.
	 */
	z.object({
		type: z.literal("pick"),
		outfitId: z.string(),
		why: z.string(),
		collectionName: z.string(),
	}),
	/** A tool at work, shown as a one line step ("Looking on the rack"). */
	z.object({
		type: z.literal("step"),
		tool: z.string(),
		label: z.string(),
		status: z.enum(["running", "done", "failed"]),
	}),
	/** remember: a taste note was written ("Noted: no skinny fits"), with Undo while it exists. */
	z.object({ type: z.literal("note"), noteId: z.string(), text: z.string() }),
	/** Something the person should know that is not the agent speaking. */
	z.object({
		type: z.literal("notice"),
		kind: z.enum([
			"interrupted",
			"stopped",
			"limit",
			"too_long",
			"refused",
			"error",
		]),
		text: z.string(),
	}),
]);
export type StylistBlock = z.infer<typeof StylistBlock>;

/** What a conversation started from: an outfit to rework, a piece to match. */
export const StylistContext = z
	.object({
		outfitId: z.string().optional(),
		pieceId: z.string().optional(),
		colour: z.string().optional(),
	})
	.refine((x) => !(x.outfitId && x.pieceId), {
		message: "An outfit or a piece, not both",
	});
export type StylistContext = z.infer<typeof StylistContext>;

export const StylistMessage = z.object({
	id: z.string(),
	conversationId: z.string(),
	role: z.enum(["user", "assistant"]),
	blocks: z.array(StylistBlock),
	/** The person's message only: what it was opened from. */
	context: StylistContext.nullable(),
	/** The assistant message only: the person's thumbs. */
	feedback: z.enum(["up", "down"]).nullable(),
	createdAt: z.string(),
});
export type StylistMessage = z.infer<typeof StylistMessage>;

export const RunStatus = z.enum([
	"running",
	"done",
	"stopped",
	"interrupted",
	"failed",
]);
export type RunStatus = z.infer<typeof RunStatus>;

/** One turn: from the person's message to the end of the answer. */
export const StylistRun = z.object({
	id: z.string(),
	conversationId: z.string(),
	/** the assistant's message it writes into */
	messageId: z.string(),
	status: RunStatus,
	startedAt: z.string(),
	finishedAt: z.string().nullable(),
});
export type StylistRun = z.infer<typeof StylistRun>;

export type StylistConversation = {
	id: string;
	/** written from the first message; null until then */
	title: string | null;
	/** the last thing said, one line */
	preview: string | null;
	/** an answer is being written: the list shows a dot, the composer waits */
	running: boolean;
	/** too long to go on: the composer offers a new one */
	full: boolean;
	createdAt: string;
	updatedAt: string;
};

export type StylistThread = {
	conversation: StylistConversation;
	messages: StylistMessage[];
	looks: StylistLook[];
	series: StylistSeries[];
	/** the answer being written, if any: follow its events */
	run: StylistRun | null;
};

export type StylistNote = { id: string; text: string; createdAt: string };

export type StylistHome = {
	/** the conversation works: there is an Anthropic key. false: the screen sends to their own assistant */
	on: boolean;
	/** answers written by the code, no key and no cost (FAKE_LLM=1) */
	fake: boolean;
	/** the most that one answer may cost, said before it is asked for */
	turnUsd: number;
	conversations: StylistConversation[];
	/** whose words it answers from, when the app was given a subject; empty: nobody's */
	voices: string[];
};

// ---------- The stream ----------

/**
 * GET stylistEventsPath(runId, after): one StylistEvent a line (NDJSON), an empty line now and then to keep the line
 * open. `after`: the last `seq` seen, to go on after a cut. The last event is a `run` that is over; the thread, read
 * again, then holds the same content.
 */
export const stylistEventsPath = (runId: string, after = 0) =>
	`/api/stylist-run?run=${encodeURIComponent(runId)}&after=${after}`;

export const StylistEvent = z.discriminatedUnion("type", [
	/** The run started, or changed status (stopped, interrupted, done, failed). */
	z.object({ type: z.literal("run"), seq: z.number(), run: StylistRun }),
	/** A new block on the assistant message, at `index`. */
	z.object({
		type: z.literal("block"),
		seq: z.number(),
		messageId: z.string(),
		index: z.number(),
		block: StylistBlock,
	}),
	/** More text for the text block at `index` (the agent writing). */
	z.object({
		type: z.literal("delta"),
		seq: z.number(),
		messageId: z.string(),
		index: z.number(),
		text: z.string(),
	}),
	/** A block changed (a step done, an ask answered, a note undone). */
	z.object({
		type: z.literal("update"),
		seq: z.number(),
		messageId: z.string(),
		index: z.number(),
		block: StylistBlock,
	}),
	/** A look was proposed or changed state. */
	z.object({ type: z.literal("look"), seq: z.number(), look: StylistLook }),
	/** A series was proposed or changed state (generating, voted). */
	z.object({
		type: z.literal("series"),
		seq: z.number(),
		series: StylistSeries,
	}),
]);
export type StylistEvent = z.infer<typeof StylistEvent>;

// ---------- What is sent ----------

const Text = z.string().trim().min(1).max(STYLIST_LIMITS.messageChars);
export const SendMessage = z.object({
	/** left out: a new conversation */
	conversationId: idSchema.optional(),
	text: Text,
	context: StylistContext.optional(),
	/** the chips chosen, when it answers the last question */
	answers: z.array(z.string().max(200)).max(8).optional(),
});
export type SendMessage = z.input<typeof SendMessage>;

/** The tap on a look. `keep`: laid flat, free. */
export const TryLook = z.object({
	id: idSchema,
	quality: Quality.default("medium"),
	agreedUsd,
});
/** The tap on a board: every look not tried yet, or none when the month has no room for all. */
export const TrySeries = z.object({
	id: idSchema,
	quality: Quality.default("low"),
	/** for the whole board */
	agreedUsd,
});
export const VoteSeries = SeriesVote.extend({ id: idSchema });
export const noteText = z.string().trim().min(1).max(STYLIST_LIMITS.noteChars);
