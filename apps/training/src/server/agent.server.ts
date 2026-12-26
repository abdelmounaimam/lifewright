// The coach in the app: a loop on the Messages API with the app's own tools and nothing else (no file,
// no shell, no web). It runs on the key of the person (ANTHROPIC_API_KEY), one message at a time, under
// a cap in dollars. What it streams is the ChatEvent of src/lib/protocol.ts.

import { randomUUID } from "node:crypto";

import Anthropic from "@anthropic-ai/sdk";
import { loggable } from "@lifewright/platform/http";
import { z } from "zod";

import { appEnv } from "#/env.server";
import { withBodyWeights } from "#/gym/body-weight";
import { emptyLogbook, type Logbook, mergeLogbooks } from "#/gym/types";
import { cleanTitle, dropUncitedHistory } from "#/lib/answer-text";
import {
	type ChatEvent,
	CITATION_RE,
	type SourceMeta,
	type ToolName,
} from "#/lib/protocol";
import { sanitizeWatch, watchTokens } from "#/lib/watch";

import { appTools, readBook } from "./app-tools.server";
import { bodyWeightSource } from "./body-weight.server";
import { type CoachOutcome, coachTools } from "./coach-tools.server";
import { coachOf } from "./coach.server";
import { fakeEnabled, fakeFetch } from "./fake-llm.server";
import { readLogbook } from "./logbook.server";
import { type Me, measureFor } from "./person.server";
import { systemPrompt } from "./prompt.server";
import { loadSession, saveSession } from "./sessions.server";

// A text block shorter than this, followed by a tool call, is a progress note, not the answer.
const HOLD_CHARS = 160;
// building a plan reads several exercises before proposing it
const MAX_TURNS = 30;
const MAX_TOKENS = 16_000;
const EFFORTS = ["low", "medium", "high"] as const;

const model = () => appEnv.get("AGENT_MODEL") ?? "claude-sonnet-5-6";
const smallModel = () => appEnv.get("TITLE_MODEL") ?? "claude-haiku-5-5";
const effort = () =>
	EFFORTS.find((e) => e === appEnv.get("AGENT_EFFORT")) ?? "medium";

/** Dollars per million tokens: read, written, read from the cache (December 2026). An unknown model counts
 * as the dearest. */
const PRICES: [string, number, number, number][] = [
	["claude-haiku-5", 0.1, 0.5, 0.01],
	["claude-haiku-", 1, 5, 0.1],
	["claude-sonnet-5", 2, 10, 0.1],
	["claude-sonnet-", 3, 15, 0.3],
	["claude-opus-", 5, 25, 0.5],
	["", 10, 50, 1],
];
const CACHE_WRITE = 1.25;

type Used = Pick<Anthropic.Usage, "input_tokens" | "output_tokens"> &
	Partial<Anthropic.Usage>;

/** What one reply cost: the caps protect the person's money. */
export function costOf(name: string, u: Used) {
	const [, input, output, cached] = PRICES.find(([start]) =>
		name.startsWith(start),
	) as (typeof PRICES)[number];
	return (
		(u.input_tokens * input +
			(u.cache_creation_input_tokens ?? 0) * input * CACHE_WRITE +
			(u.cache_read_input_tokens ?? 0) * cached +
			u.output_tokens * output) /
		1e6
	);
}

/** Tokens of a text, on the high side: for a reply cut short, whose own count never came. */
const tokensOf = (chars: number) => Math.ceil(chars / 3);

const newClient = (options: { maxRetries: number; timeout?: number }) =>
	fakeEnabled()
		? new Anthropic({ ...options, apiKey: "none", fetch: fakeFetch })
		: new Anthropic({ ...options, apiKey: appEnv.get("ANTHROPIC_API_KEY") });

type ChatTool = {
	name: string;
	description: string;
	inputSchema: z.ZodRawShape;
	run: (args: never) => Promise<CoachOutcome> | CoachOutcome;
};

const schemaOf = (shape: z.ZodRawShape) => {
	const { $schema: _, ...schema } = z.toJSONSchema(z.object(shape), {
		io: "input",
	});
	return schema as Anthropic.Tool.InputSchema;
};

async function runTool(
	tools: ChatTool[],
	call: Anthropic.ToolUseBlock,
): Promise<CoachOutcome> {
	const failed = (text: string): CoachOutcome => ({
		text,
		summary: "The tool failed",
		sources: [],
		error: true,
	});
	const tool = tools.find((t) => t.name === call.name);
	if (!tool) return failed(`There is no tool ${call.name}.`);
	const args = z.object(tool.inputSchema).safeParse(call.input ?? {});
	if (!args.success)
		return failed(`The input does not fit: ${z.prettifyError(args.error)}`);
	try {
		return await tool.run(args.data as never);
	} catch (err) {
		console.error(`[agent] ${call.name}`, loggable(err));
		return failed("The tool failed.");
	}
}

/**
 * The server copy of the owner's logbook for the coach. When it cannot be read, the coach works on the
 * phone's copy alone.
 */
async function serverCopy(me: Me): Promise<Logbook> {
	try {
		return await readLogbook(me.db, me.owner);
	} catch (err) {
		console.error("[agent] logbook not read", loggable(err));
		return emptyLogbook();
	}
}

/**
 * The messages as they are kept for the next question: without the reasoning, which is only valid in
 * the very requests that made it.
 */
function forLater(messages: Anthropic.MessageParam[]) {
	return messages.flatMap((m): Anthropic.MessageParam[] => {
		if (typeof m.content === "string") return [m];
		const content = m.content.filter(
			(b) => b.type !== "thinking" && b.type !== "redacted_thinking",
		);
		return content.length ? [{ role: m.role, content } as typeof m] : [];
	});
}

export async function* runAgent(req: {
	message: string;
	/** the person asking: a session goes on for its owner only */
	me: Me;
	sessionId?: string | null;
	history?: { role: "user" | "assistant"; text: string }[];
	context?: string;
	/** the logbook the browser sent (checked by the app tools) */
	book?: unknown;
	lastPlan?: unknown;
	choices?: unknown;
	today?: string;
	signal: AbortSignal;
	/** told of each cost as it is made: a stopped or failed answer has a cost and no end */
	spent?: (usd: number) => void;
}): AsyncGenerator<ChatEvent> {
	const started = Date.now();
	const { me, signal } = req;
	let costUsd = 0;
	const pay = (name: string, used: Used) => {
		const usd = costOf(name, used);
		costUsd += usd;
		req.spent?.(usd);
	};

	// The session id comes from the browser. It goes on only when this person started it: otherwise a
	// fresh session starts from the history the browser sent.
	const past =
		req.sessionId && /^[0-9a-f-]{36}$/.test(req.sessionId)
			? await loadSession(req.sessionId, me.owner)
			: null;
	const sessionId = past && req.sessionId ? req.sessionId : randomUUID();
	yield { type: "session", sessionId, resumed: Boolean(past) };

	let prompt = req.message;
	if (!past && req.history?.length) {
		const earlier = req.history
			.slice(-8)
			.map(
				(m) =>
					`${m.role === "user" ? "User" : "Assistant"}: ${String(m.text).slice(0, 1500)}`,
			)
			.join("\n\n");
		prompt = `Earlier in this conversation:\n\n${earlier}\n\nNew message:\n${req.message}`;
	}
	// the person's program and training log, fresh with every message (it changes between messages)
	if (req.context)
		prompt = `<training_log>\n${req.context}\n</training_log>\n\n${prompt}`;

	// the copy on the phone (with sets not synced yet) merged with the server copy (sets from another
	// device); the body weight is the food app's when the database holds it (src/gym/body-weight.ts)
	const measure = measureFor(me);
	const coach = await coachOf(me);
	const book = withBodyWeights(
		mergeLogbooks(await serverCopy(me), readBook(req.book)),
		await bodyWeightSource(me.owner),
	);
	const today =
		req.today && /^\d{4}-\d{2}-\d{2}$/.test(req.today) ? req.today : me.today;

	const tools: ChatTool[] = [
		...(coach ? coachTools(coach) : []),
		...appTools({
			book,
			today,
			lastPlan: req.lastPlan,
			choices: req.choices,
			coach,
			measure,
		}).map((t) => ({
			...t,
			run: async (args: never): Promise<CoachOutcome> => ({
				...(await t.run(args)),
				sources: [],
			}),
		})),
	];
	const system = systemPrompt({
		coach,
		measure,
		answers: me.answers,
		language: me.subject.language,
		principles: me.subject.principles,
	});

	const kept: Anthropic.MessageParam[] = [
		...(past ?? []),
		{ role: "user", content: prompt },
	];
	const messages = [...kept];
	const client = newClient({ maxRetries: 2 });

	// A new conversation gets a short title from a small model, in parallel with the answer.
	let title: string | null = null;
	let titleSent = false;
	const titling =
		!req.sessionId && !req.history?.length
			? makeTitle(req.message, pay, coach?.names.join(" ")).then(
					(t) => (title = t),
				)
			: null;
	// reasoning summaries, rewritten for the reader by a small model as each block ends (n: its rank)
	const thinking = new Map<number, { n: number; text: string }>();
	let thoughtCount = 0;
	const thoughts: Promise<void>[] = [];
	const readyThoughts: { n: number; text: string }[] = [];
	let lastThought: Promise<string | null> = Promise.resolve(null);
	let finalText = "";
	// the start of a text block, held back until it is known to be the answer (see text_delta)
	let held = "";
	let holding = false;
	const release = () => {
		const text = held;
		held = "";
		holding = false;
		return { type: "text_delta" as const, text };
	};
	let toolCount = 0;
	let turns = 0;
	let failure: string | null = null;
	let saved = false;

	// a call that was cut short is paid for too: by what the service counted, else by its size
	let cut: (() => void) | null = null;
	let begun: Used | null = null;

	try {
		for (;;) {
			turns++;
			begun = null;
			let written = 0;
			cut = () =>
				pay(model(), {
					...(begun ?? {
						input_tokens: tokensOf(
							system.length + JSON.stringify(messages).length,
						),
					}),
					output_tokens: tokensOf(written),
				});
			const stream = client.messages.stream(
				{
					model: model(),
					max_tokens: MAX_TOKENS,
					thinking: { type: "adaptive", display: "summarized" },
					output_config: { effort: effort() },
					// the tools and the rules are the same for every message: read from the cache
					system: [
						{
							type: "text",
							text: system,
							cache_control: { type: "ephemeral" },
						},
					],
					// and so is the conversation up to here
					cache_control: { type: "ephemeral" },
					tools: tools.map((t) => ({
						name: t.name,
						description: t.description,
						input_schema: schemaOf(t.inputSchema),
					})),
					messages,
				},
				{ signal },
			);
			for await (const e of stream) {
				while (readyThoughts.length)
					yield {
						type: "thought",
						...(readyThoughts.shift() as { n: number; text: string }),
					};
				if (title && !titleSent) {
					titleSent = true;
					yield { type: "title", title };
				}
				if (e.type === "message_start") begun = e.message.usage;
				if (e.type === "content_block_delta")
					written +=
						e.delta.type === "text_delta"
							? e.delta.text.length
							: e.delta.type === "thinking_delta"
								? e.delta.thinking.length
								: e.delta.type === "input_json_delta"
									? e.delta.partial_json.length
									: 0;
				if (e.type === "content_block_start") {
					if (e.content_block.type === "thinking") {
						// a thinking block after a short text: that text was a note before more work, not the
						// answer (it is released now; the next tool_start moves it out of the answer slot)
						if (held) yield release();
						thinking.set(e.index, { n: thoughtCount++, text: "" });
						yield { type: "thinking_start", index: e.index };
					}
					if (e.content_block.type === "text") finalText = "";
				} else if (e.type === "message_delta") {
					// the turn ends without a tool call: whatever was held is the answer
					if (e.delta.stop_reason && e.delta.stop_reason !== "tool_use" && held)
						yield release();
				} else if (e.type === "content_block_delta") {
					if (e.delta.type === "text_delta") {
						const opening = !finalText;
						finalText += e.delta.text;
						// The opening words of a text block are held until it is clearly the answer (long enough)
						// or the turn ends without a tool call: a short progress note written before a tool call
						// never flashes in the answer slot before moving into the steps.
						if (holding || opening) {
							holding = true;
							held += e.delta.text;
							if (held.length >= HOLD_CHARS) yield release();
						} else yield { type: "text_delta", text: e.delta.text };
					} else if (e.delta.type === "thinking_delta" && e.delta.thinking) {
						const th = thinking.get(e.index);
						if (th) th.text += e.delta.thinking;
						yield {
							type: "thinking_delta",
							index: e.index,
							text: e.delta.thinking,
						};
					}
				} else if (e.type === "content_block_stop") {
					const th = thinking.get(e.index);
					if (th) {
						thinking.delete(e.index);
						const { n, text } = th;
						if (text.trim())
							thoughts.push(
								// in order: each rewrite sees the one before it, so two never open the same way
								(lastThought = lastThought.then((prev) =>
									rewriteThought(req.message, text, prev, pay).then((t) => {
										if (t != null) readyThoughts.push({ n, text: t });
										return t || prev;
									}),
								)).then(() => {}),
							);
						yield { type: "thinking_end", index: e.index };
					}
				}
			}
			const message = await stream.finalMessage();
			cut = null;
			pay(message.model, message.usage);
			if (message.stop_reason === "refusal") {
				failure =
					"Claude declined to answer this one. Try to ask it another way.";
				break;
			}
			messages.push({ role: "assistant", content: message.content });
			const calls = message.content.filter((b) => b.type === "tool_use");
			if (message.stop_reason !== "tool_use" || !calls.length) {
				if (message.stop_reason === "max_tokens")
					failure = "This answer was too long. Try a narrower question.";
				break;
			}

			// the held note goes out right before its tool call, in the same tick: the client moves it into
			// the steps at once
			if (held) yield release();
			const results: Anthropic.ToolResultBlockParam[] = [];
			for (const call of calls) {
				toolCount++;
				const from = Date.now();
				yield {
					type: "tool_start",
					id: call.id,
					name: call.name as ToolName,
					input: (call.input ?? {}) as Record<string, unknown>,
				};
				const o = await runTool(tools, call);
				yield {
					type: "tool_end",
					id: call.id,
					summary: o.summary,
					sources: o.sources,
					ms: Date.now() - from,
					error: o.error || undefined,
					place: o.place,
				};
				if (o.ui && !o.error) yield { type: "ui", id: call.id, block: o.ui };
				results.push({
					type: "tool_result",
					tool_use_id: call.id,
					content: o.text,
					...(o.error ? { is_error: true } : {}),
				});
			}
			messages.push({ role: "user", content: results });
			if (costUsd >= appEnv.get("MAX_TURN_USD"))
				failure =
					"This answer hit the cost limit for one message. Try a narrower question.";
			else if (turns >= MAX_TURNS)
				failure = "The coach needed too many steps. Try a narrower question.";
			if (failure) break;
		}

		if (held) yield release();
		if (failure) yield { type: "error", message: failure, retryable: true };
		// A dated claim about how a view changed, with no source, is the sentence a reader would check
		// first: it is cut before the answer is final. An embedded player ([[watch:ID@mm:ss|caption]])
		// stays only for a video the app holds: an unknown id or an article is removed, and so is a third.
		const answer = sanitizeWatch(
			coach ? dropUncitedHistory(finalText) : finalText,
			(id) => coach?.text(id)?.kind === "video",
		);
		// a finished exchange is kept whole, its tools included; one cut short by what was said
		saved = true;
		await saveSession(
			sessionId,
			me.owner,
			failure
				? [...forLater(kept), { role: "assistant", content: answer || "…" }]
				: forLater(messages),
		).catch((err: unknown) =>
			console.error("[agent] conversation not kept", loggable(err)),
		);
		// the last reasoning summaries (bounded wait: the answer is already on screen)
		await Promise.race([
			Promise.all(thoughts),
			new Promise((r) => setTimeout(r, 2500)),
		]);
		while (readyThoughts.length)
			yield {
				type: "thought",
				...(readyThoughts.shift() as { n: number; text: string }),
			};
		if (titling && !titleSent) {
			await Promise.race([titling, new Promise((r) => setTimeout(r, 1500))]);
			if (title) {
				titleSent = true;
				yield { type: "title", title };
			}
		}
		const citations: Record<string, SourceMeta> = {};
		// an embedded video is a source of the answer too: the client needs its title and date
		for (const id of [
			...[...answer.matchAll(CITATION_RE)].map((c) => c[1]),
			...watchTokens(answer).map((w) => w.id),
		]) {
			const text = coach?.text(id);
			if (text) citations[id] = text;
		}
		yield {
			type: "done",
			citations,
			...(answer !== finalText ? { text: answer } : {}),
			stats: { ms: Date.now() - started, costUsd, turns, tools: toolCount },
			...(fakeEnabled() ? { fake: true } : {}),
		};
	} catch (err) {
		// refused by the service before a word: nothing to pay
		if (!begun && err instanceof Anthropic.APIError && err.status) cut = null;
		// stopped by the person: what was said so far is what the next message goes on from
		if (!saved && finalText)
			await saveSession(sessionId, me.owner, [
				...forLater(kept),
				{ role: "assistant", content: finalText },
			]).catch(() => {});
		if (signal.aborted) return;
		console.error("[agent]", loggable(err));
		const busy =
			err instanceof Anthropic.RateLimitError ||
			(err instanceof Anthropic.APIError && err.status === 529);
		const refused =
			err instanceof Anthropic.AuthenticationError ||
			err instanceof Anthropic.PermissionDeniedError;
		yield {
			type: "error",
			message: refused
				? "The Anthropic key of this app was refused. It is set where the app is hosted."
				: busy
					? "The service is busy right now. Try again in a moment."
					: "Something went wrong on our side.",
			retryable: !refused,
		};
	} finally {
		cut?.();
	}
}

type Pay = (name: string, used: Used) => void;

const ask = (system: string, content: string, max_tokens: number, pay: Pay) =>
	newClient({ maxRetries: 0, timeout: 8000 })
		.messages.create({
			model: smallModel(),
			max_tokens,
			thinking: { type: "disabled" },
			output_config: { effort: "low" },
			system,
			messages: [{ role: "user", content }],
		})
		.then((r) => {
			pay(r.model, r.usage);
			return (r.content.find((b) => b.type === "text")?.text ?? "").trim();
		});

/** "How much protein do I need when cutting at 80 kg?" -> "Protein on a cut". Null on any failure. */
async function makeTitle(
	question: string,
	pay: Pay,
	coachName = "",
): Promise<string | null> {
	try {
		return cleanTitle(
			await ask(
				'Write a title of 2 to 5 words for a chat that starts with the user message below, in the language of the message. Sentence case, no quotes, no final period, no emoji, no label such as "Title:". Reply with the title words only.',
				question.slice(0, 1000),
				40,
				pay,
			),
			`by ${coachName}. ${question}`,
		);
	} catch (err) {
		console.error("[title]", loggable(err));
		return null;
	}
}

/**
 * The model's reasoning summary, rewritten for the reader: what is being looked up, never the
 * bookkeeping. Null on any failure (the client then keeps its own cleaned text); "" when nothing in it is
 * worth showing.
 */
async function rewriteThought(
	question: string,
	thought: string,
	previous: string | null,
	pay: Pay,
): Promise<string | null> {
	try {
		const text = await ask(
			[
				"You rewrite the private reasoning of an assistant that answers questions about training, from a person's own log and from what their coach said in public. Readers see your rewrite live under 'Thinking'.",
				"Write one or two short, plain sentences about what is being looked up and why. Always start with a present participle and no subject ('Looking at how many sets are advised per muscle each week.', 'Comparing the two rankings.'), never with 'I' or 'I'm'. Keep the figures and titles that matter, in full, in quotes.",
				"Use plain words, never the assistant's internal vocabulary: no 'overview', no 'knowledge base', no 'statement'. Describe what is being checked about the subject, never how the answer will be formatted, dated or worded.",
				"If a previous rewrite is given, do not repeat its opening words or its content: say what is new in this step.",
				'Never mention verifying, checking or confirming, sources, timestamps, quotes, citations, tools, ids, what will be dropped or left out, doubts about what can be confirmed, or writing the answer. Never include a time such as 07:06, and never write "RIR" (write "reps in reserve"). Refer to the coach in the third person.',
				"If the reasoning is only about that bookkeeping, reply with NONE. Reply with the rewrite only, in the language of the question.",
			].join("\n"),
			`Question: ${question.slice(0, 500)}\n\n${previous ? `Previous rewrite: ${previous}\n\n` : ""}Reasoning:\n${thought.slice(0, 3000)}`,
			160,
			pay,
		);
		if (!text || /^NONE\.?$/i.test(text)) return "";
		return text.replace(/^["“]|["”]$/g, "").trim();
	} catch (err) {
		console.error("[thought]", loggable(err));
		return null;
	}
}
