// A conversation on screen: the thread the server gave, then every live event of the answer being written on top of it.
// The answer goes on when the browser leaves: whoever opens the thread again, or on another device, follows it from
// where it is.

import { useWrite } from "@lifewright/app/screen";
import { useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";

import {
	type SeriesVote,
	type StylistBlock,
	type StylistContext,
	type StylistEvent,
	stylistEventsPath,
	type StylistThread,
} from "#/lib/contract";
import {
	answerLastAsk,
	applyEvent,
	isFinal,
	lastMine,
	localMessage,
	merged,
} from "#/lib/stylist-events";
import {
	sendToStylist,
	stopStylist,
	voteSeries,
} from "#/stylist/stylist.functions";

/** The stream is opened again after a cut: how many times in a row, how far apart. */
const RETRIES = 8;
const RETRY_MS = 2500;

/** Reads what happens in a run, from `after` on. Resolves true once the run is over. */
async function follow(
	runId: string,
	after: number,
	signal: AbortSignal,
	onEvent: (event: StylistEvent) => void,
): Promise<boolean> {
	const res = await fetch(stylistEventsPath(runId, after), { signal });
	// the run is not there any more, or the session ended: the thread, read again, says what is true
	if (res.status === 401 || res.status === 404 || res.status === 410)
		return true;
	if (!res.ok || !res.body) return false;
	const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
	let rest = "";
	for (;;) {
		const { value, done } = await reader.read();
		if (done) return false;
		const lines = (rest + value).split("\n");
		rest = lines.pop() ?? "";
		for (const line of lines) {
			// an empty line keeps the connection open
			if (!line.trim()) continue;
			const event = JSON.parse(line) as StylistEvent;
			onEvent(event);
			if (event.type === "run" && isFinal(event.run)) return true;
		}
	}
}

const wait = (ms: number, signal: AbortSignal) =>
	new Promise<void>((resolve) => {
		const t = setTimeout(resolve, ms);
		signal.addEventListener(
			"abort",
			() => {
				clearTimeout(t);
				resolve();
			},
			{ once: true },
		);
	});

export function useConversation(saved: StylistThread) {
	const [thread, setThread] = useState(saved);
	const now = useRef(thread);
	now.current = thread;
	const { run: write } = useWrite();
	const router = useRouter();
	const [sending, setSending] = useState(false);
	const [stopping, setStopping] = useState(false);
	/**
	 * The person's message keeps the key of its local copy once the server gives it its id, so the thread's scroller
	 * sees the same element.
	 */
	const keys = useRef(new Map<string, string>());

	// read again (a write, another tab, the end of an answer)
	useEffect(() => setThread((t) => merged(t, saved)), [saved]);

	const runId = thread.run?.id ?? null;
	useEffect(() => {
		if (!runId) return;
		const stop = new AbortController();
		const { signal } = stop;
		void (async () => {
			let last = 0;
			let over = false;
			for (let left = RETRIES; left > 0 && !over && !signal.aborted; left--) {
				try {
					over = await follow(runId, last, signal, (event) => {
						if (event.seq <= last) return;
						last = event.seq;
						left = RETRIES;
						setThread((t) => applyEvent(t, event));
					});
				} catch {
					// the connection went, or the page went to the background
				}
				if (!over) await wait(RETRY_MS, signal);
			}
			if (signal.aborted) return;
			setThread((t) => (t.run?.id === runId ? { ...t, run: null } : t));
			setStopping(false);
			void router.invalidate();
		})();
		return () => stop.abort();
	}, [runId, router]);

	/** Shows the message at once, then what the server made of it; refused, everything is as it was. */
	const say = useCallback(
		async (
			what: string | Extract<StylistBlock, { type: "vote" }>,
			ask: () => Promise<StylistThread>,
			o: { context?: StylistContext; answers?: string[] } = {},
		) => {
			const before = now.current;
			const local = localMessage(before, what, o.context ?? null);
			const answered = o.answers ? answerLastAsk(before, o.answers) : before;
			setSending(true);
			setThread({ ...answered, messages: [...answered.messages, local] });
			const next = await write(ask);
			if (next) {
				const mine = lastMine(next);
				if (mine) keys.current.set(mine.id, local.id);
				setThread(next);
			} else setThread(before);
			setSending(false);
			return next !== undefined;
		},
		[write],
	);
	const id = thread.conversation.id;
	return {
		thread,
		sending,
		stopping,
		keyOf: (messageId: string) => keys.current.get(messageId) ?? messageId,
		send: (text: string, answers?: string[], context?: StylistContext) =>
			void say(
				text,
				() =>
					sendToStylist({
						data: { conversationId: id, text, answers, context },
					}),
				{ context, answers },
			),
		/** The vote on a series is a message too: its receipt. */
		vote: (
			seriesId: string,
			vote: SeriesVote,
			receipt: Extract<StylistBlock, { type: "vote" }>,
		) => say(receipt, () => voteSeries({ data: { id: seriesId, ...vote } })),
		stop: () => {
			if (!thread.run) return;
			const { id } = thread.run;
			setStopping(true);
			void write(() =>
				stopStylist({ data: { runId: id } }).then(() => true),
			).then((done) => !done && setStopping(false));
		},
	};
}
