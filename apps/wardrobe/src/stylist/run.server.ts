// One answer of the stylist, from the message to its last word. It goes on when the browser leaves; what it shows is
// written as it comes, and streamed to whoever follows. An answer that a restart cut is said to be cut.

import { nameLine } from "@lifewright/app/server";
import {
	type Anthropic,
	answerLoop,
	callFailure,
	costOf,
	createLimits,
	createModel,
	createRuns,
	type Meter,
	streamLines,
	withoutThinking,
} from "@lifewright/chat";
import { loggable } from "@lifewright/platform/http";
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";

import {
	stylistConversations,
	stylistMessages,
	stylistRuns,
} from "#/db/schema";
import { appEnv } from "#/env.server";
import { profileOf } from "#/profile/profile.server";
import { server } from "#/server/app.server";
import type { Me } from "#/server/me";

import {
	type RunStatus,
	STYLIST_LIMITS,
	type StylistBlock,
	type StylistEvent,
} from "./contract";
import { fakeStylist } from "./fake.server";
import { person, rules } from "./rules";
import { notesOf, runView } from "./store.server";
import { toolsOf, type Turn, type Unnumbered } from "./tools.server";

export type RunRow = typeof stylistRuns.$inferSelect;

const model = createModel({
	key: () => appEnv.get("ANTHROPIC_API_KEY"),
	fake: fakeStylist,
	small: () => appEnv.get("TITLE_MODEL") ?? "claude-haiku-5-5",
});
const answering = () => appEnv.get("AGENT_MODEL") ?? "claude-sonnet-5-6";

export const limits = createLimits({
	name: "The stylist",
	dailyUsd: () => appEnv.get("DAILY_USD_CAP"),
	turnUsd: () => appEnv.get("MAX_TURN_USD"),
	perHour: () => appEnv.get("MESSAGES_PER_HOUR"),
});

/** Words are streamed as they come, and written this often. */
const WRITE_MS = 1500;

type Data = {
	row: RunRow;
	blocks: StylistBlock[];
	/** what the next question goes on from, in the format of the model; written once the answer is over */
	transcript: Anthropic.MessageParam[];
	events: StylistEvent[];
	followers: Set<(event: StylistEvent) => void>;
	tokens: number;
	usd: number;
};

const STATUS = {
	running: "running",
	done: "done",
	error: "failed",
	stopped: "stopped",
	lost: "interrupted",
} as const satisfies Record<string, RunStatus>;

const runs = createRuns<Data>({
	name: "stylist",
	async save(run) {
		const status = STATUS[run.status];
		const db = await server.getDb();
		await db.transaction(async (tx) => {
			await tx
				.update(stylistMessages)
				.set({ blocks: run.blocks, transcript: run.transcript })
				.where(eq(stylistMessages.id, run.row.messageId));
			await tx
				.update(stylistRuns)
				.set({
					status,
					costUsd: run.usd,
					finishedAt: status === "running" ? null : new Date(),
				})
				.where(eq(stylistRuns.id, run.row.id));
			await tx
				.update(stylistConversations)
				.set({
					updatedAt: new Date(),
					...(run.tokens ? { inputTokens: run.tokens } : {}),
				})
				.where(eq(stylistConversations.id, run.row.conversationId));
		});
	},
});
type Live = ReturnType<typeof runs.begin>;

export const isWriting = (owner: string, conversationId: string) =>
	runs.live(owner, conversationId) !== null;

function send(run: Live, event: Unnumbered) {
	// what is remembered is what was sent: a block goes on growing after it
	const numbered = structuredClone({
		...event,
		seq: run.events.length + 1,
	}) as StylistEvent;
	run.events.push(numbered);
	for (const f of run.followers) f(numbered);
}

/** Something of a conversation changed from elsewhere (a tap on a card): whoever follows the answer sees it. */
export function tellThread(
	owner: string,
	conversationId: string,
	event: Unnumbered,
) {
	const run = runs.live(owner, conversationId);
	if (run) send(run, event);
}

/** The addresses that may be shown: pasted by the person, or given by a search. */
function linksOf(
	messages: readonly { blocks: StylistBlock[]; role: string }[],
) {
	const links = new Map<string, string>();
	for (const m of messages)
		for (const b of m.blocks) {
			if (b.type === "links")
				for (const l of b.links) links.set(l.url, l.title);
			if (m.role === "user" && b.type === "text")
				for (const url of b.text.match(/https?:\/\/[^\s<>"')]+/g) ?? [])
					links.set(url, url);
		}
	return links;
}

/**
 * What is kept for the next question: the words, the calls and what they gave. Not the reasoning, nor the pages of a
 * search (long, and the ones that were shown are named in the call), nor a call that never got its answer.
 */
export function toKeep(messages: readonly Anthropic.MessageParam[]) {
	const kept = withoutThinking(messages).flatMap((m) => {
		if (typeof m.content === "string") return [m];
		const content = m.content.flatMap((b): Anthropic.ContentBlockParam[] =>
			b.type === "server_tool_use" || b.type.endsWith("_tool_result")
				? []
				: b.type === "text"
					? [{ type: "text" as const, text: b.text }]
					: [b],
		);
		return content.length ? [{ ...m, content } as typeof m] : [];
	});
	const last = kept.at(-1);
	const open =
		last?.role === "assistant" &&
		typeof last.content !== "string" &&
		last.content.some((b) => b.type === "tool_use");
	return open ? kept.slice(0, -1) : kept;
}

/** Starts the answer whose rows were just written. `meter`: what it spends, on the count of the day. */
export function startRun(
	me: Me,
	row: RunRow,
	meter: Meter,
	answered?: { messageId: string; index: number; block: StylistBlock },
) {
	const run = runs.begin(me.owner, row.conversationId, {
		row,
		blocks: [],
		transcript: [],
		events: [],
		followers: new Set(),
		tokens: 0,
		usd: 0,
	});
	send(run, { type: "run", run: runView(row) });
	if (answered) send(run, { type: "update", ...answered });
	void answer(me, run, meter)
		.then(
			() => "done" as const,
			(err: unknown) => {
				if (!run.controller.signal.aborted) {
					console.error("[stylist]", loggable(err));
					add(run, {
						type: "notice",
						kind: "error",
						text: callFailure(err).message,
					});
				}
				return "error" as const;
			},
		)
		.then(async (status) => {
			meter.end();
			for (const [i, b] of run.blocks.entries())
				if (b.type === "step" && b.status === "running")
					change(run, i, { ...b, status: "failed" });
			if (run.controller.signal.aborted)
				add(run, { type: "notice", kind: "stopped", text: "Stopped." });
			runs.end(run, status);
			// the thread is read again on this event: it finds everything
			await runs.settled(me.owner, row.conversationId);
			send(run, {
				type: "run",
				run: {
					...runView(row),
					status: STATUS[run.status],
					finishedAt: new Date().toISOString(),
				},
			});
			run.followers.clear();
		})
		.catch((err: unknown) => console.error("[stylist]", loggable(err)));
	void title(me, run, meter);
}

const place = (run: Live) => ({
	messageId: run.row.messageId,
	index: run.blocks.length - 1,
});
function add(run: Live, block: StylistBlock) {
	run.blocks.push(block);
	send(run, { type: "block", ...place(run), block });
	void runs.save(run);
}
function change(run: Live, index: number, block: StylistBlock) {
	run.blocks[index] = block;
	send(run, { type: "update", ...place(run), index, block });
}

const NOTICE = {
	refused: ["refused", "I cannot help with that one. Back to your outfit?"],
	too_long: ["too_long", "This answer was too long, and stops here."],
	cost: [
		"limit",
		"This answer reached what one may cost, and stops here. Send a message to go on.",
	],
	steps: ["limit", "This took too many steps, and stops here. Say it again."],
} as const;

/** Written at once, on the count of the day and in the row that it is read from after a restart. */
function paid(run: Live, meter: Meter, usd: number) {
	run.usd += usd;
	meter.add(usd);
	void runs.save(run);
}

/** What the answers of everyone cost since midnight UTC, as their rows say it: `limits.start` goes on from there. */
export async function spentToday(db: Me["db"]): Promise<number> {
	const [{ usd }] = await db
		.select({
			usd: sql<number>`coalesce(sum(${stylistRuns.costUsd}), 0)::float8`,
		})
		.from(stylistRuns)
		.where(
			sql`${stylistRuns.startedAt} >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'`,
		);
	return usd;
}

async function answer(me: Me, run: Live, meter: Meter) {
	const { conversationId, messageId } = run.row;
	const before = await me.db
		.select()
		.from(stylistMessages)
		.where(
			and(
				eq(stylistMessages.conversationId, conversationId),
				ne(stylistMessages.id, messageId),
			),
		)
		.orderBy(asc(stylistMessages.position));
	const history = before.flatMap(
		(m) => m.transcript as Anthropic.MessageParam[],
	);
	const messages = [...history];
	const web = appEnv.get("STYLIST_WEB_SEARCH") === "1";
	const voices = (await me.knowledge.held()).flatMap((h) =>
		h.about.voices.map((v) => nameLine(v.name)),
	);
	const turn: Turn = {
		me,
		conversationId,
		block: (b) => add(run, b),
		emit: (e) => send(run, e),
		links: linksOf(before),
		asked: false,
	};
	let calls = 0;
	const tools = toolsOf(turn, voices).map((t) => ({
		...t,
		run: (args: never) =>
			++calls > STYLIST_LIMITS.stepsPerTurn
				? {
						text: "No more tools in this answer: say what you have.",
						error: true,
					}
				: t.run(args),
	}));
	const search: Anthropic.Messages.WebSearchTool20260209 = {
		type: "web_search_20260209",
		name: "web_search",
		max_uses: STYLIST_LIMITS.searchesPerTurn,
	};
	let searches = 0;
	const profile = profileOf(me);
	const system = [
		rules({ web, voices }),
		person({
			name: me.subject.name,
			language: me.subject.language,
			currency: me.subject.currency,
			today: me.today,
			principles: me.subject.principles,
			profile: await profile.read(),
			choices: await profile.choices(),
			notes: (await notesOf(me)).map((n) => n.text),
		}),
	].join("\n\n");
	const loop = answerLoop({
		client: model.client({ maxRetries: 2 }),
		model: answering(),
		system,
		tools,
		hosted: web ? [search] : [],
		messages,
		signal: run.controller.signal,
		pay(name, used) {
			paid(run, meter, costOf(name, used));
			searches += used.server_tool_use?.web_search_requests ?? 0;
			// the service takes no zero; the rules say how many there are
			search.max_uses = Math.max(1, STYLIST_LIMITS.searchesPerTurn - searches);
		},
		maxUsd: appEnv.get("MAX_TURN_USD"),
		// the calls, and the words between them
		maxTurns: STYLIST_LIMITS.stepsPerTurn + 4,
		over: () => turn.asked,
	});
	let writing: number | null = null;
	let written = 0;
	const steps = new Map<string, number>();
	const step = (id: string, name: string, label: string) => {
		add(run, { type: "step", tool: name, label, status: "running" });
		steps.set(id, run.blocks.length - 1);
	};
	const over = (id: string, ok: boolean) => {
		const i = steps.get(id);
		const b = i === undefined ? undefined : run.blocks[i];
		if (i !== undefined && b?.type === "step")
			change(run, i, { ...b, status: ok ? "done" : "failed" });
	};
	try {
		for (;;) {
			const { value: e, done } = await loop.next();
			if (done) {
				if (e.cut) {
					const [kind, text] = NOTICE[e.cut];
					add(run, { type: "notice", kind, text });
				}
				return;
			}
			if (e.type === "tool_start") {
				const label = tools.find((t) => t.name === e.call.name)?.step;
				if (label) step(e.call.id, e.call.name, label);
			} else if (e.type === "tool_end")
				over(e.call.id, Boolean(e.answer && !e.answer.error));
			else {
				const { event } = e;
				if (event.type === "message_start") {
					const u = event.message.usage;
					run.tokens =
						u.input_tokens +
						(u.cache_creation_input_tokens ?? 0) +
						(u.cache_read_input_tokens ?? 0);
				} else if (event.type === "content_block_start") {
					const b = event.content_block;
					writing = null;
					if (b.type === "server_tool_use")
						step(b.id, b.name, "Searching the web");
					if (b.type === "web_search_tool_result") {
						const found = Array.isArray(b.content) ? b.content : null;
						for (const page of found ?? [])
							turn.links.set(page.url, page.title);
						over(b.tool_use_id, found !== null);
					}
				} else if (
					event.type === "content_block_delta" &&
					event.delta.type === "text_delta" &&
					event.delta.text
				) {
					const { text } = event.delta;
					const b = writing === null ? undefined : run.blocks[writing];
					if (b?.type === "text") {
						b.text += text;
						send(run, { type: "delta", messageId, index: writing ?? 0, text });
						if (Date.now() - written > WRITE_MS) {
							written = Date.now();
							void runs.save(run);
						}
					} else {
						add(run, { type: "text", text });
						writing = run.blocks.length - 1;
						written = Date.now();
					}
				}
			}
		}
	} finally {
		// left in the middle, the call that was cut has cost its share
		await loop.return({ cut: null, turns: 0 });
		run.transcript = toKeep(messages.slice(history.length));
	}
}

/** The title of a conversation that has none, from its first words. Without an answer, the first words stay. */
async function title(me: Me, run: Live, meter: Meter) {
	const { conversationId } = run.row;
	const untitled = and(
		eq(stylistConversations.id, conversationId),
		isNull(stylistConversations.title),
	);
	try {
		const [c] = await me.db
			.select({ id: stylistConversations.id })
			.from(stylistConversations)
			.where(untitled);
		if (!c) return;
		const [first] = await me.db
			.select({ blocks: stylistMessages.blocks })
			.from(stylistMessages)
			.where(eq(stylistMessages.conversationId, conversationId))
			.orderBy(asc(stylistMessages.position))
			.limit(1);
		const said = first?.blocks.find((b) => b.type === "text");
		if (said?.type !== "text") return;
		let words = "";
		try {
			words = await model.title(said.text, (name, used) =>
				paid(run, meter, costOf(name, used)),
			);
		} catch (err) {
			console.error("[stylist] title", loggable(err));
		}
		const clean = (s: string) =>
			s
				.replace(/^["'“”]+|["'“”.]+$/g, "")
				.replace(/\s+/g, " ")
				.trim();
		await me.db
			.update(stylistConversations)
			.set({ title: (clean(words) || clean(said.text)).slice(0, 60) })
			.where(untitled);
	} catch (err) {
		console.error("[stylist] title", loggable(err));
	}
}

const CUT = "This answer was cut by a restart. Send your message again.";

/** The run of a conversation as it is: one that says it is running and that nobody writes was cut. */
export async function settle(me: Me, row: RunRow): Promise<RunRow> {
	if (row.status !== "running" || isWriting(me.owner, row.conversationId))
		return row;
	// it may have ended since the row was read
	await runs.settled(me.owner, row.conversationId);
	return me.db.transaction(async (tx) => {
		const [now] = await tx
			.select()
			.from(stylistRuns)
			.where(eq(stylistRuns.id, row.id))
			.for("update");
		if (now?.status !== "running") return now ?? row;
		const [cut] = await tx
			.update(stylistRuns)
			.set({ status: "interrupted", finishedAt: new Date() })
			.where(eq(stylistRuns.id, row.id))
			.returning();
		const [m] = await tx
			.select({ blocks: stylistMessages.blocks })
			.from(stylistMessages)
			.where(eq(stylistMessages.id, row.messageId));
		await tx
			.update(stylistMessages)
			.set({
				blocks: [
					...(m?.blocks ?? []).map((b) =>
						b.type === "step" && b.status === "running"
							? { ...b, status: "failed" as const }
							: b,
					),
					{ type: "notice", kind: "interrupted", text: CUT },
				],
			})
			.where(eq(stylistMessages.id, row.messageId));
		return cut ?? row;
	});
}

export async function findRun(me: Me, id: string): Promise<RunRow | null> {
	const [row] = await me.db
		.select()
		.from(stylistRuns)
		.where(and(eq(stylistRuns.id, id), eq(stylistRuns.owner, me.owner)));
	return row ?? null;
}

/** What was written stays. */
export async function stopRun(me: Me, id: string): Promise<void> {
	const row = await findRun(me, id);
	if (!row) return;
	const run = runs.live(me.owner, row.conversationId);
	if (run?.row.id === id) run.controller.abort();
	else await settle(me, row);
}

/** The events of a run after `after`, then the next ones as they come, until it is over. */
export async function followRun(
	request: Request,
	me: Me,
	row: RunRow,
	after: number,
): Promise<Response> {
	const run = runs.live(me.owner, row.conversationId);
	if (run?.row.id !== row.id) {
		const now = await settle(me, row);
		return streamLines<StylistEvent>(request, {
			work: async (write) =>
				write({ type: "run", seq: after + 1, run: runView(now) }),
		});
	}
	let leave = () => {};
	const over = new Promise<void>((resolve) => (leave = resolve));
	return streamLines<StylistEvent>(request, {
		gone: () => leave(),
		async work(write) {
			const follow = (e: StylistEvent) => {
				if (e.seq > after) write(e);
				if (e.type === "run" && e.run.status !== "running") leave();
			};
			for (const e of run.events) follow(e);
			run.followers.add(follow);
			await over;
			run.followers.delete(follow);
		},
	});
}
