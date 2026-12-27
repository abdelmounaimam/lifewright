// The rows of the stylist as the screens see them.

import { and, asc, eq, isNull } from "drizzle-orm";

import type {
	stylistLooks,
	stylistMessages,
	stylistRuns,
	stylistSeries,
} from "#/db/schema";
import { tasteNotes } from "#/db/schema";
import type { Me } from "#/server/me";

import type {
	PieceCard,
	StylistLook,
	StylistMessage,
	StylistNote,
	StylistRun,
	StylistSeries,
} from "./contract";

/** What is not theirs yet. null: a price is missing, or they are in several currencies, and nothing is converted. */
export function totalOf(items: readonly PieceCard[]): StylistLook["total"] {
	const toBuy = items.filter((c) => !c.owned);
	const currency = toBuy[0]?.currency ?? items[0]?.currency;
	if (
		!currency ||
		toBuy.some((c) => c.price === null || c.currency !== currency)
	)
		return null;
	const amount = toBuy.reduce((sum, c) => sum + (c.price ?? 0), 0);
	return { amount: Math.round(amount * 100) / 100, currency };
}

export const lookView = (r: typeof stylistLooks.$inferSelect): StylistLook => ({
	id: r.id,
	conversationId: r.conversationId,
	items: r.items,
	outerOpen: r.outerOpen,
	why: r.why,
	total: totalOf(r.items),
	status: r.outfitId ? "tried" : "proposed",
	outfitId: r.outfitId,
	createdAt: r.createdAt.toISOString(),
});

export const seriesView = (
	r: typeof stylistSeries.$inferSelect,
): StylistSeries => ({
	id: r.id,
	conversationId: r.conversationId,
	title: r.title,
	axis: r.axis,
	tiles: r.tiles,
	status: r.status,
	vote: r.vote,
	createdAt: r.createdAt.toISOString(),
});

export const messageView = (
	r: typeof stylistMessages.$inferSelect,
): StylistMessage => ({
	id: r.id,
	conversationId: r.conversationId,
	role: r.role,
	blocks: r.blocks,
	context: r.context,
	feedback: r.feedback,
	createdAt: r.createdAt.toISOString(),
});

export const runView = (r: typeof stylistRuns.$inferSelect): StylistRun => ({
	id: r.id,
	conversationId: r.conversationId,
	messageId: r.messageId,
	status: r.status,
	startedAt: r.startedAt.toISOString(),
	finishedAt: r.finishedAt?.toISOString() ?? null,
});

/** The taste of this person: the stylist, their assistant and the screen read and write the same notes. */
export async function notesOf(me: Me): Promise<StylistNote[]> {
	const rows = await me.db
		.select()
		.from(tasteNotes)
		.where(and(eq(tasteNotes.owner, me.owner), isNull(tasteNotes.removedAt)))
		.orderBy(asc(tasteNotes.createdAt), tasteNotes.id);
	return rows.map((r) => ({
		id: r.id,
		text: r.body,
		createdAt: r.createdAt.toISOString(),
	}));
}
