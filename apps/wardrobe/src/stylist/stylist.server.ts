// The stylist, for the screens and for the person's assistant: conversations, the taps on its cards, notes. What it
// says is written by run.server.ts.

import { randomUUID } from "node:crypto";

import { nameLine, UserError } from "@lifewright/app/server";
import type { Anthropic } from "@lifewright/chat";
import { and, asc, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import type { z } from "zod";

import {
	outfits,
	stylistConversations,
	stylistLooks,
	stylistMessages,
	stylistRuns,
	stylistSeries,
	tasteNotes,
} from "#/db/schema";
import { appEnv, stylistIsOn } from "#/env.server";
import { isBeingMade, type Outfit } from "#/outfits/contract";
import { outfitsOf } from "#/outfits/outfits.server";
import { isMore, usd } from "#/pictures/contract";
import { moneyOf, priceOf } from "#/pictures/money.server";
import { startWaiting } from "#/pictures/queue.server";
import { oneLine, untrusted } from "#/rack/present";
import { rackOf } from "#/rack/rack.server";
import type { Me } from "#/server/me";

import {
	type SendMessage,
	SERIES_PODIUM,
	type SeriesResult,
	STYLIST_LIMITS,
	type StylistBlock,
	type StylistContext,
	type StylistConversation,
	type StylistHome,
	type StylistNote,
	type StylistSeries,
	type StylistThread,
	type TryLook,
	type TrySeries,
	type VoteSeries,
} from "./contract";
import { noteRefusal } from "./rules";
import {
	findRun,
	isWriting,
	limits,
	settle,
	spentToday,
	startRun,
	stopRun,
	tellThread,
} from "./run.server";
import {
	lookView,
	messageView,
	notesOf,
	runView,
	seriesView,
} from "./store.server";
import { slotsOf } from "./tools.server";

type Conversation = typeof stylistConversations.$inferSelect;
type LookRow = typeof stylistLooks.$inferSelect;
type SeriesRow = typeof stylistSeries.$inferSelect;
type Words = Anthropic.TextBlockParam;

const GONE = "This conversation is not there any more.";
const isFull = (c: Conversation) =>
	c.inputTokens >= STYLIST_LIMITS.conversationTokens;

/** What a message says, in one line. */
function previewOf(blocks: readonly StylistBlock[]): string | null {
	for (const b of [...blocks].reverse()) {
		if (b.type === "text") return oneLine(b.text.replace(/[*_#]/g, ""), 120);
		if (b.type === "ask") return b.question;
		if (b.type === "vote") return `Your votes on ${b.title}`;
		if (b.type === "series") return "Looks to compare";
		if (b.type === "look") return "A look for you";
	}
	return null;
}

const RESULT: Record<SeriesResult, string> = {
	gold: "gold, first place",
	silver: "silver, second place",
	bronze: "bronze, third place",
	liked: "liked",
	disliked: "crossed out",
	skipped: "not voted, it has no picture",
};

export function stylistOf(me: Me) {
	const { db } = me;

	async function conversation(id: string): Promise<Conversation | null> {
		const [c] = await db
			.select()
			.from(stylistConversations)
			.where(
				and(
					eq(stylistConversations.id, id),
					eq(stylistConversations.owner, me.owner),
					isNull(stylistConversations.removedAt),
				),
			);
		return c ?? null;
	}
	const view = (
		c: Conversation,
		preview: string | null,
	): StylistConversation => ({
		id: c.id,
		title: c.title,
		preview,
		running: isWriting(me.owner, c.id),
		full: isFull(c),
		createdAt: c.createdAt.toISOString(),
		updatedAt: c.updatedAt.toISOString(),
	});

	async function thread(id: string): Promise<StylistThread | null> {
		const c = await conversation(id);
		if (!c) return null;
		const [last] = await db
			.select()
			.from(stylistRuns)
			.where(eq(stylistRuns.conversationId, id))
			.orderBy(desc(stylistRuns.startedAt))
			.limit(1);
		const run = last ? await settle(me, last) : null;
		const messages = (
			await db
				.select()
				.from(stylistMessages)
				.where(eq(stylistMessages.conversationId, id))
				.orderBy(asc(stylistMessages.position))
		).map(messageView);
		const looks = await db
			.select()
			.from(stylistLooks)
			.where(eq(stylistLooks.conversationId, id))
			.orderBy(asc(stylistLooks.createdAt), stylistLooks.id);
		const series = await db
			.select()
			.from(stylistSeries)
			.where(eq(stylistSeries.conversationId, id))
			.orderBy(asc(stylistSeries.createdAt), stylistSeries.id);
		return {
			conversation: view(
				c,
				[...messages].reverse().flatMap((m) => previewOf(m.blocks) ?? [])[0] ??
					null,
			),
			messages,
			looks: looks.map(lookView),
			series: series.map(seriesView),
			run: run?.status === "running" ? runView(run) : null,
		};
	}

	/** The conversation, once an answer that a restart cut is said to be cut: it holds the next message no more. */
	const reopened = async (id: string) =>
		(await thread(id)) && (await conversation(id));

	/** What the conversation was opened from, for the model. */
	async function openedFrom(
		context: StylistContext | undefined,
	): Promise<Words[]> {
		if (context?.outfitId) {
			const o = await outfitsOf(me).one(context.outfitId);
			if (!o) throw new UserError("not_found", "This outfit is gone.");
			return [
				{
					type: "text",
					text: `<opened_from>From their outfit ${o.id}, to rework it:\n${o.pieces
						.map((p) =>
							JSON.stringify({
								slot: p.slot,
								id: p.pieceId,
								colour: p.colour.code,
								...untrusted({
									piece: `${p.brand} ${p.name}`,
									colour_name: p.colour.name,
								}),
							}),
						)
						.join("\n")}</opened_from>`,
				},
			];
		}
		return context?.pieceId
			? [
					{
						type: "text",
						text: `<opened_from>From a piece of their rack, to match it: ${JSON.stringify({ id: context.pieceId, colour: context.colour })}. get_pieces says what it is.</opened_from>`,
					},
				]
			: [];
	}

	/**
	 * Writes a message and the empty answer to it, once, and starts the answer. `inside`: what else is written in the
	 * same transaction, which may still refuse.
	 */
	async function begin(o: {
		conversation: Conversation | null;
		blocks: StylistBlock[];
		transcript: Words[];
		context?: StylistContext;
		answers?: string[];
		inside?: (on: Me) => Promise<void>;
	}): Promise<string> {
		if (!stylistIsOn())
			throw new UserError(
				"conflict",
				"The stylist of the app needs an Anthropic key. Settings says how to add one; until then, ask your assistant.",
			);
		if (o.conversation && isFull(o.conversation))
			throw new UserError(
				"conflict",
				"This conversation is long: start another one, what was noted stays.",
			);
		const start = limits.start(me.owner, await spentToday(db));
		if (!("meter" in start)) throw new UserError("rate_limited", start.message);
		const id = o.conversation?.id ?? randomUUID();
		try {
			const { row, answered } = await db.transaction(async (tx) => {
				if (!o.conversation)
					await tx.insert(stylistConversations).values({ id, owner: me.owner });
				// two sends of one person take turns: the second sees the answer the first one started
				await tx
					.select({ id: stylistConversations.id })
					.from(stylistConversations)
					.where(eq(stylistConversations.id, id))
					.for("update");
				const [busy] = await tx
					.select({ id: stylistRuns.id })
					.from(stylistRuns)
					.where(
						and(
							eq(stylistRuns.conversationId, id),
							eq(stylistRuns.status, "running"),
						),
					);
				if (busy)
					throw new UserError(
						"conflict",
						"The stylist is still answering. Wait, or stop it first.",
					);
				await o.inside?.(me.within(tx));
				const [last] = await tx
					.select()
					.from(stylistMessages)
					.where(eq(stylistMessages.conversationId, id))
					.orderBy(desc(stylistMessages.position))
					.limit(1);
				// the question it answers, with chips or with words
				const asked = last?.blocks.findIndex(
					(b) => b.type === "ask" && b.answer === null,
				);
				const ask = last?.blocks[asked ?? -1];
				let answered: Parameters<typeof startRun>[3];
				if (last && asked !== undefined && ask?.type === "ask") {
					const said = o.blocks[0];
					const block: StylistBlock = {
						...ask,
						answer: o.answers?.length
							? o.answers
							: said?.type === "text"
								? [said.text]
								: [],
					};
					await tx
						.update(stylistMessages)
						.set({
							blocks: last.blocks.map((b, i) => (i === asked ? block : b)),
						})
						.where(eq(stylistMessages.id, last.id));
					answered = { messageId: last.id, index: asked, block };
				}
				const position = (last?.position ?? 0) + 1;
				const common = { owner: me.owner, conversationId: id };
				const messageId = randomUUID();
				await tx.insert(stylistMessages).values([
					{
						...common,
						id: randomUUID(),
						position,
						role: "user",
						blocks: o.blocks,
						transcript: [
							{ role: "user", content: o.transcript },
						] satisfies Anthropic.MessageParam[],
						context: o.context ?? null,
					},
					{
						...common,
						id: messageId,
						position: position + 1,
						role: "assistant",
						blocks: [],
						transcript: [],
					},
				]);
				const [row] = await tx
					.insert(stylistRuns)
					.values({
						...common,
						id: randomUUID(),
						messageId,
						status: "running",
					})
					.returning();
				await tx
					.update(stylistConversations)
					.set({ updatedAt: new Date() })
					.where(eq(stylistConversations.id, id));
				return { row: row as typeof stylistRuns.$inferSelect, answered };
			});
			startRun(me, row, start.meter, answered);
		} catch (err) {
			start.meter.end();
			throw err;
		}
		return id;
	}

	async function look(id: string): Promise<LookRow> {
		const [r] = await db
			.select()
			.from(stylistLooks)
			.where(and(eq(stylistLooks.id, id), eq(stylistLooks.owner, me.owner)));
		if (!r)
			throw new UserError("not_found", "This look is not there any more.");
		return r;
	}
	async function tried(r: LookRow, outfit: Outfit): Promise<Outfit> {
		if (r.outfitId === outfit.id) return outfit;
		const [now] = await db
			.update(stylistLooks)
			.set({ outfitId: outfit.id })
			.where(eq(stylistLooks.id, r.id))
			.returning();
		tellThread(me.owner, r.conversationId, {
			type: "look",
			look: lookView(now as LookRow),
		});
		return outfit;
	}
	/** The outfit of a look, when there is one still. */
	const outfitOfLook = async (r: LookRow) =>
		r.outfitId ? outfitsOf(me).one(r.outfitId) : null;

	async function series(id: string): Promise<SeriesRow> {
		const [r] = await db
			.select()
			.from(stylistSeries)
			.where(and(eq(stylistSeries.id, id), eq(stylistSeries.owner, me.owner)));
		if (!r)
			throw new UserError("not_found", "This board is not there any more.");
		return r;
	}
	/** The outfit of each tile, by tile; none for a look not tried or an outfit that was removed. */
	async function outfitsOfTiles(r: SeriesRow): Promise<Map<string, Outfit>> {
		const looks = await looksOf(r);
		const ids = r.tiles.map(
			(t) => t.outfitId ?? looks.get(t.lookId ?? "")?.outfitId ?? null,
		);
		const some = ids.filter((id) => id !== null);
		const rows = some.length
			? await db
					.select()
					.from(outfits)
					.where(
						and(
							inArray(outfits.id, some),
							eq(outfits.owner, me.owner),
							isNull(outfits.removedAt),
						),
					)
			: [];
		const views = await outfitsOf(me).views(rows);
		return new Map(
			r.tiles.flatMap((t, i) => {
				const o = views.find((v) => v.id === ids[i]);
				return o ? [[t.id, o] as const] : [];
			}),
		);
	}
	async function looksOf(r: SeriesRow): Promise<Map<string, LookRow>> {
		const ids = r.tiles.flatMap((t) => t.lookId ?? []);
		if (!ids.length) return new Map();
		const rows = await db
			.select()
			.from(stylistLooks)
			.where(
				and(inArray(stylistLooks.id, ids), eq(stylistLooks.owner, me.owner)),
			);
		return new Map(rows.map((l) => [l.id, l]));
	}

	async function setNote(id: string, removedAt: Date | null): Promise<void> {
		const [n] = await db
			.update(tasteNotes)
			.set({ removedAt })
			.where(and(eq(tasteNotes.id, id), eq(tasteNotes.owner, me.owner)))
			.returning({ id: tasteNotes.id });
		if (!n)
			throw new UserError("not_found", "This note is not there any more.");
	}

	return {
		async home(): Promise<StylistHome> {
			const rows = await db
				.select()
				.from(stylistConversations)
				.where(
					and(
						eq(stylistConversations.owner, me.owner),
						isNull(stylistConversations.removedAt),
					),
				)
				.orderBy(desc(stylistConversations.updatedAt))
				.limit(100);
			const last = rows.length
				? await db
						.selectDistinctOn([stylistMessages.conversationId], {
							conversationId: stylistMessages.conversationId,
							blocks: stylistMessages.blocks,
						})
						.from(stylistMessages)
						.where(
							and(
								inArray(
									stylistMessages.conversationId,
									rows.map((r) => r.id),
								),
								sql`jsonb_array_length(${stylistMessages.blocks}) > 0`,
							),
						)
						.orderBy(
							stylistMessages.conversationId,
							desc(stylistMessages.position),
						)
				: [];
			return {
				on: stylistIsOn(),
				fake: appEnv.get("FAKE_LLM") === "1",
				turnUsd: appEnv.get("MAX_TURN_USD"),
				conversations: rows.map((c) =>
					view(
						c,
						previewOf(
							last.find((m) => m.conversationId === c.id)?.blocks ?? [],
						),
					),
				),
				voices: (await me.knowledge.held()).flatMap((h) =>
					h.about.voices.map((v) => nameLine(v.name)),
				),
			};
		},
		thread,

		async send(m: z.output<typeof SendMessage>): Promise<StylistThread> {
			const c = m.conversationId ? await reopened(m.conversationId) : null;
			if (m.conversationId && !c) throw new UserError("not_found", GONE);
			const id = await begin({
				conversation: c,
				blocks: [{ type: "text", text: m.text }],
				transcript: [
					...(await openedFrom(m.context)),
					{ type: "text", text: m.text },
				],
				context: m.context,
				answers: m.answers,
			});
			return (await thread(id)) as StylistThread;
		},

		stop: (runId: string) => stopRun(me, runId),

		async remove(id: string): Promise<void> {
			if (!(await conversation(id))) throw new UserError("not_found", GONE);
			const [run] = await db
				.select({ id: stylistRuns.id })
				.from(stylistRuns)
				.where(
					and(
						eq(stylistRuns.conversationId, id),
						eq(stylistRuns.status, "running"),
					),
				);
			if (run) await stopRun(me, run.id);
			await db
				.update(stylistConversations)
				.set({ removedAt: new Date() })
				.where(eq(stylistConversations.id, id));
		},

		async restore(id: string): Promise<void> {
			const [c] = await db
				.update(stylistConversations)
				.set({ removedAt: null })
				.where(
					and(
						eq(stylistConversations.id, id),
						eq(stylistConversations.owner, me.owner),
					),
				)
				.returning({ id: stylistConversations.id });
			if (!c) throw new UserError("not_found", GONE);
		},

		/** Tapped twice, it is one picture: the queue knows the same request, and the look remembers its outfit. */
		async tryLook(l: z.output<typeof TryLook>): Promise<Outfit> {
			const r = await look(l.id);
			const there = await outfitOfLook(r);
			if (there)
				return there.picture || isBeingMade(there)
					? there
					: outfitsOf(me).makePicture({
							id: there.id,
							quality: l.quality,
							agreedUsd: l.agreedUsd,
						});
			return tried(
				r,
				await outfitsOf(me).create(
					{
						slots: slotsOf(r),
						note: "",
						setting: "studio",
						quality: l.quality,
						agreedUsd: l.agreedUsd,
					},
					r.conversationId,
				),
			);
		},

		async keepLook(id: string): Promise<Outfit> {
			const r = await look(id);
			return (
				(await outfitOfLook(r)) ??
				tried(
					r,
					await outfitsOf(me).keep(
						{ slots: slotsOf(r), note: "", setting: "studio" },
						r.conversationId,
					),
				)
			);
		},

		/** Every picture of the board that is not there, in one go: all of them, or none when the month has no room. */
		async trySeries(s: z.output<typeof TrySeries>): Promise<StylistSeries> {
			const r = await series(s.id);
			if (r.status === "voted")
				throw new UserError("conflict", "You have voted on this board.");
			const done = await outfitsOfTiles(r);
			const looks = await looksOf(r);
			const missing = r.tiles.flatMap((t) => {
				const l = looks.get(t.lookId ?? "");
				const o = done.get(t.id);
				return l && !(o?.picture || isBeingMade(o)) ? [l] : [];
			});
			if (!missing.length) return seriesView(r);
			// a look whose piece left the rack is passed: the others are made
			const here = new Set(
				(
					await rackOf(me).rows(
						me.owner,
						missing.flatMap((l) => l.items.map((c) => c.pieceId)),
					)
				).flatMap((p) => (p.removedAt ? [] : [p.id])),
			);
			const todo = missing.filter((l) =>
				l.items.every((c) => here.has(c.pieceId)),
			);
			if (!todo.length)
				throw new UserError(
					"not_found",
					"The pieces of these looks are not on the rack any more.",
				);
			const price = priceOf(s.quality);
			const total = Math.round(price * todo.length * 1e6) / 1e6;
			if (isMore(total, s.agreedUsd))
				throw new UserError(
					"conflict",
					`This board costs about ${usd(total)}, more than the ${usd(s.agreedUsd)} that was agreed.`,
				);
			const next = await db.transaction(async (tx) => {
				const on = me.within(tx);
				await moneyOf(on).lock();
				await moneyOf(on).hasRoom(total);
				for (const l of todo)
					await stylistOf(on).tryLook({
						id: l.id,
						quality: s.quality,
						agreedUsd: price,
					});
				const [now] = await tx
					.update(stylistSeries)
					.set({ status: "generating" })
					.where(eq(stylistSeries.id, r.id))
					.returning();
				return seriesView(now as SeriesRow);
			});
			// the queue could not see them before the end of the transaction
			void startWaiting();
			tellThread(me.owner, r.conversationId, { type: "series", series: next });
			return next;
		},

		/** The vote becomes their message, and the stylist answers it. */
		async voteSeries(v: z.output<typeof VoteSeries>): Promise<StylistThread> {
			const r = await series(v.id);
			const c = await reopened(r.conversationId);
			if (!c) throw new UserError("not_found", GONE);
			const made = await outfitsOfTiles(r);
			const ready = r.tiles.filter((t) => made.get(t.id)?.picture);
			const marked = [...v.liked, ...v.disliked];
			if (r.tiles.some((t) => isBeingMade(made.get(t.id))))
				throw new UserError(
					"conflict",
					"Wait until every picture of the board is there.",
				);
			if (
				new Set(marked).size !== marked.length ||
				marked.length !== ready.length ||
				ready.some((t) => !marked.includes(t.id)) ||
				!ready.length
			)
				throw new UserError(
					"invalid",
					"Give each picture of the board a heart or a cross, one of the two.",
				);
			if (
				new Set(v.podium).size !== v.podium.length ||
				v.podium.length > SERIES_PODIUM ||
				v.podium.some((id) => !v.liked.includes(id))
			)
				throw new UserError("invalid", "The podium is made of what you liked.");
			const results = r.tiles.map((tile) => {
				const at = v.podium.indexOf(tile.id);
				const result: SeriesResult =
					(["gold", "silver", "bronze"] as const)[at] ??
					(v.liked.includes(tile.id)
						? "liked"
						: v.disliked.includes(tile.id)
							? "disliked"
							: "skipped");
				return { tile, result, outfitId: made.get(tile.id)?.id ?? null };
			});
			await begin({
				conversation: c,
				blocks: [
					{
						type: "vote",
						seriesId: r.id,
						title: r.title,
						tiles: results.map((x) => ({
							tileId: x.tile.id,
							label: x.tile.label,
							outfitId: x.outfitId,
							result: x.result,
						})),
					},
				],
				transcript: [
					{
						type: "text",
						text: `<series_vote>\nTheir vote on the board "${r.title}" (${r.axis}):\n${results
							.map(
								(x) =>
									`- ${x.tile.label}${x.tile.reference ? " (the reference)" : ""}${x.outfitId ? ` [outfit=${x.outfitId}]` : ""}: ${RESULT[x.result]}`,
							)
							.join("\n")}\n</series_vote>`,
					},
					{ type: "text", text: `I voted on "${r.title}".` },
				],
				async inside(on) {
					const voted = await on.db
						.update(stylistSeries)
						.set({
							status: "voted",
							vote: { liked: v.liked, disliked: v.disliked, podium: v.podium },
						})
						.where(
							and(
								eq(stylistSeries.id, r.id),
								sql`${stylistSeries.status} <> 'voted'`,
							),
						)
						.returning({ id: stylistSeries.id });
					if (!voted.length)
						throw new UserError("conflict", "You have voted on this board.");
				},
			});
			return (await thread(r.conversationId)) as StylistThread;
		},

		async rate(id: string, rating: "up" | "down" | null): Promise<void> {
			const done = await db
				.update(stylistMessages)
				.set({ feedback: rating })
				.where(
					and(
						eq(stylistMessages.id, id),
						eq(stylistMessages.owner, me.owner),
						eq(stylistMessages.role, "assistant"),
					),
				)
				.returning({ id: stylistMessages.id });
			if (!done.length)
				throw new UserError("not_found", "This answer is not there any more.");
		},

		notes: () => notesOf(me),

		async addNote(words: string): Promise<StylistNote> {
			const text = oneLine(words, 300);
			const why = noteRefusal(
				text,
				(await notesOf(me)).map((n) => n.text),
			);
			if (why) throw new UserError("invalid", why);
			const [r] = await db
				.insert(tasteNotes)
				.values({ id: randomUUID(), owner: me.owner, body: text })
				.returning();
			const { id, body, createdAt } = r as typeof tasteNotes.$inferSelect;
			return { id, text: body, createdAt: createdAt.toISOString() };
		},

		removeNote: (id: string) => setNote(id, new Date()),
		restoreNote: (id: string) => setNote(id, null),
		findRun: (id: string) => findRun(me, id),
	};
}

export async function purgeStylist(db: Me["db"], now = new Date()) {
	const before = new Date(now.getTime() - 30 * 86_400_000);
	await db
		.delete(stylistConversations)
		.where(lt(stylistConversations.removedAt, before));
	await db.delete(tasteNotes).where(lt(tasteNotes.removedAt, before));
}
