import type {
	StylistBlock,
	StylistContext,
	StylistEvent,
	StylistLook,
	StylistMessage,
	StylistRun,
	StylistThread,
} from "#/lib/contract";
import { upsertSeries } from "#/lib/stylist-series";

/*
 * The stylist thread as the browser holds it: the saved thread, then every live event of the run applied on top. Pure
 * functions over StylistThread, for ./conversation.ts and the tests.
 */

/** A run is over: the stream closes and the thread is read again from the server. */
export const isFinal = (run: Pick<StylistRun, "status">) =>
	run.status !== "running";

/** Places a block at `index`: replaces the one there (a replayed event lands on itself), pads a gap with nothing. */
function put(blocks: StylistBlock[], index: number, block: StylistBlock) {
	const next = blocks.slice();
	next[index] = block;
	// A gap (an event lost before a reconnect) would leave a hole the renderer cannot read: drop it.
	return next.filter(Boolean);
}

/** Changes the blocks of one message; the assistant message a run writes into is created by its first event. */
function withMessage(
	thread: StylistThread,
	messageId: string,
	change: (blocks: StylistBlock[]) => StylistBlock[],
): StylistThread {
	let found = false;
	const messages = thread.messages.map((m) => {
		if (m.id !== messageId) return m;
		found = true;
		return { ...m, blocks: change(m.blocks) };
	});
	if (!found)
		messages.push({
			id: messageId,
			conversationId: thread.conversation.id,
			role: "assistant",
			blocks: change([]),
			context: null,
			feedback: null,
			createdAt: new Date().toISOString(),
		});
	return { ...thread, messages };
}

/** Adds a look or replaces it by id. */
export function upsertLook(
	thread: StylistThread,
	look: StylistLook,
): StylistThread {
	const looks = thread.looks.some((l) => l.id === look.id)
		? thread.looks.map((l) => (l.id === look.id ? look : l))
		: [...thread.looks, look];
	return { ...thread, looks };
}

/** One live event onto the thread. */
export function applyEvent(
	thread: StylistThread,
	event: StylistEvent,
): StylistThread {
	switch (event.type) {
		case "run": {
			const running = !isFinal(event.run);
			return {
				...thread,
				run: running ? event.run : null,
				conversation: { ...thread.conversation, running },
			};
		}
		case "block":
		case "update":
			return withMessage(thread, event.messageId, (blocks) =>
				put(blocks, event.index, event.block),
			);
		case "delta":
			return withMessage(thread, event.messageId, (blocks) => {
				const block = blocks[event.index];
				if (!block)
					return put(blocks, event.index, { type: "text", text: event.text });
				if (block.type !== "text") return blocks;
				return put(blocks, event.index, {
					...block,
					text: block.text + event.text,
				});
			});
		case "look":
			return upsertLook(thread, event.look);
		case "series":
			return upsertSeries(thread, event.series);
	}
}

/**
 * The person's message right after Send, before the server has answered (its id starts with "local-"): their words,
 * or the receipt of a series vote.
 */
export function localMessage(
	thread: StylistThread,
	text: string | Extract<StylistBlock, { type: "vote" }>,
	context: StylistContext | null = null,
): StylistMessage {
	return {
		id: `local-${Date.now()}`,
		conversationId: thread.conversation.id,
		role: "user",
		blocks: [typeof text === "string" ? { type: "text", text } : text],
		context,
		feedback: null,
		createdAt: new Date().toISOString(),
	};
}

/** Fills the last ask block with the chips picked (the server writes the same when it receives `answers`). */
export function answerLastAsk(
	thread: StylistThread,
	answers: string[],
): StylistThread {
	const at = lastAsk(thread);
	if (!at) return thread;
	return withMessage(thread, at.messageId, (blocks) =>
		put(blocks, at.index, {
			...(blocks[at.index] as Extract<StylistBlock, { type: "ask" }>),
			answer: answers,
		}),
	);
}

/** Where the last ask block of the thread is, if any. Only that one takes chips (the contract's `answers`). */
export function lastAsk(
	thread: StylistThread,
): { messageId: string; index: number } | null {
	for (let m = thread.messages.length - 1; m >= 0; m--) {
		const message = thread.messages[m]!;
		for (let i = message.blocks.length - 1; i >= 0; i--)
			if (message.blocks[i]!.type === "ask")
				return { messageId: message.id, index: i };
	}
	return null;
}

/**
 * The ask the chips answer now: the last ask of the thread, still open, in the last message, and no run going. An
 * ask the person went past (they typed something else) stays closed.
 */
export function openAsk(
	thread: StylistThread,
): { messageId: string; index: number } | null {
	const at = lastAsk(thread);
	if (!at || thread.run) return null;
	const last = thread.messages[thread.messages.length - 1];
	const block = last?.id === at.messageId ? last.blocks[at.index] : undefined;
	return block?.type === "ask" && block.answer === null ? at : null;
}

/**
 * The thread read again while the screen follows an answer. Its blocks may be a little behind what the stream already
 * brought: the messages here stay until the run is over, the looks and the boards are taken.
 */
export function merged(
	now: StylistThread,
	saved: StylistThread,
): StylistThread {
	if (!now.run || now.run.id !== saved.run?.id) return saved;
	const looks = saved.looks.reduce(upsertLook, now).looks;
	const series = saved.series.reduce(upsertSeries, now).series;
	return { ...now, conversation: saved.conversation, looks, series };
}

/** The person's last message of a thread. */
export const lastMine = (thread: StylistThread) =>
	thread.messages.filter((m) => m.role === "user").at(-1);
