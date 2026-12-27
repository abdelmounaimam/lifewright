// One answer: the model speaks, calls the tools of the app, reads what they give, and goes on until it has said what
// it had to say, under a limit in dollars. No file, no shell: the tools it is given are all it has.

import Anthropic from "@anthropic-ai/sdk";
import { loggable } from "@lifewright/platform/http";
import { z } from "zod";

import type { Pay } from "./model.ts";
import { costOf, tokensOf, type Used } from "./prices.ts";

/** What a tool gives: the text the model reads. The app adds what its screen shows. */
export type ToolAnswer = { text: string; error?: boolean };

export type LoopTool<A extends ToolAnswer> = {
	name: string;
	description: string;
	inputSchema: z.ZodRawShape;
	run: (args: never) => Promise<A> | A;
};

export type LoopEvent<A extends ToolAnswer> =
	/** what the API streams, as it comes */
	| { type: "stream"; event: Anthropic.RawMessageStreamEvent }
	| { type: "tool_start"; call: Anthropic.ToolUseBlock }
	/** answer: null when the call did not reach the tool (no such tool, an input that does not fit, an error in it) */
	| {
			type: "tool_end";
			call: Anthropic.ToolUseBlock;
			answer: A | null;
			ms: number;
	  };

/** Why an answer ended before its own end; null when it is whole. */
export type LoopEnd = {
	cut: null | "refused" | "too_long" | "cost" | "steps";
	turns: number;
};

const schemaOf = (shape: z.ZodRawShape) => {
	const { $schema: _, ...schema } = z.toJSONSchema(z.object(shape), {
		io: "input",
	});
	return schema as Anthropic.Tool.InputSchema;
};

async function runTool<A extends ToolAnswer>(
	tools: readonly LoopTool<A>[],
	call: Anthropic.ToolUseBlock,
): Promise<{ answer: A | null; text: string; error: boolean }> {
	const failed = (text: string) => ({ answer: null, text, error: true });
	const tool = tools.find((t) => t.name === call.name);
	if (!tool) return failed(`There is no tool ${call.name}.`);
	const args = z.object(tool.inputSchema).safeParse(call.input ?? {});
	if (!args.success)
		return failed(`The input does not fit: ${z.prettifyError(args.error)}`);
	try {
		const answer = await tool.run(args.data as never);
		return { answer, text: answer.text, error: Boolean(answer.error) };
	} catch (err) {
		console.error(`[chat] ${call.name}`, loggable(err));
		return failed("The tool failed.");
	}
}

/**
 * The messages as they are kept for the next question: without the reasoning, which is only valid in the very
 * requests that made it.
 */
export function withoutThinking(messages: readonly Anthropic.MessageParam[]) {
	return messages.flatMap((m): Anthropic.MessageParam[] => {
		if (typeof m.content === "string") return [m];
		const content = m.content.filter(
			(b) => b.type !== "thinking" && b.type !== "redacted_thinking",
		);
		return content.length ? [{ role: m.role, content } as typeof m] : [];
	});
}

/**
 * Runs one answer. `messages` grows with what the model said and what the tools gave: it is what the next question goes
 * on from. An error of the service is thrown (callFailure says it in words); what was used until then is paid.
 *
 * Whoever calls `next` by hand and leaves before the end calls `return`, in a finally: the call that was cut is counted
 * there, and nowhere else.
 */
export async function* answerLoop<A extends ToolAnswer>(o: {
	client: Anthropic;
	model: string;
	system: string;
	tools: readonly LoopTool<A>[];
	/** the tools the service runs itself: a search of the web */
	hosted?: Anthropic.Messages.ToolUnion[];
	messages: Anthropic.MessageParam[];
	signal: AbortSignal;
	pay: Pay;
	/** dollars this answer may cost: no other step once it has */
	maxUsd: number;
	maxTurns: number;
	maxTokens?: number;
	effort?: "low" | "medium" | "high";
	/** true once a tool gave the word back to the person (a question with its answers): no other step */
	over?: () => boolean;
}): AsyncGenerator<LoopEvent<A>, LoopEnd> {
	const { model, system, messages } = o;
	let usd = 0;
	const pay: Pay = (name, used) => {
		usd += costOf(name, used);
		o.pay(name, used);
	};
	// a call that was cut short is paid for too: by what the service counted, else by its size
	let cut: (() => void) | null = null;
	let begun: Used | null = null;
	let turns = 0;
	try {
		for (;;) {
			turns++;
			begun = null;
			let written = 0;
			cut = () =>
				pay(model, {
					...(begun ?? {
						input_tokens: tokensOf(
							system.length + JSON.stringify(messages).length,
						),
					}),
					output_tokens: tokensOf(written),
				});
			const stream = o.client.messages.stream(
				{
					model,
					max_tokens: o.maxTokens ?? 16_000,
					thinking: { type: "adaptive", display: "summarized" },
					output_config: { effort: o.effort ?? "medium" },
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
					tools: [
						...o.tools.map((t) => ({
							name: t.name,
							description: t.description,
							input_schema: schemaOf(t.inputSchema),
						})),
						...(o.hosted ?? []),
					],
					messages,
				},
				{ signal: o.signal },
			);
			for await (const event of stream) {
				if (event.type === "message_start") begun = event.message.usage;
				if (event.type === "content_block_delta")
					written +=
						event.delta.type === "text_delta"
							? event.delta.text.length
							: event.delta.type === "thinking_delta"
								? event.delta.thinking.length
								: event.delta.type === "input_json_delta"
									? event.delta.partial_json.length
									: 0;
				yield { type: "stream", event };
			}
			const message = await stream.finalMessage();
			cut = null;
			pay(message.model, message.usage);
			if (message.stop_reason === "refusal") return { cut: "refused", turns };
			messages.push({ role: "assistant", content: message.content });
			const calls = message.content.filter((b) => b.type === "tool_use");
			// the service paused in a tool of its own: it goes on from what it has
			const paused = message.stop_reason === "pause_turn";
			if (!paused && (message.stop_reason !== "tool_use" || !calls.length))
				return {
					cut: message.stop_reason === "max_tokens" ? "too_long" : null,
					turns,
				};

			const results: Anthropic.ToolResultBlockParam[] = [];
			for (const call of calls) {
				const from = Date.now();
				yield { type: "tool_start", call };
				const { answer, text, error } = await runTool(o.tools, call);
				yield { type: "tool_end", call, answer, ms: Date.now() - from };
				results.push({
					type: "tool_result",
					tool_use_id: call.id,
					content: text,
					...(error ? { is_error: true } : {}),
				});
			}
			if (results.length) messages.push({ role: "user", content: results });
			if (o.over?.()) return { cut: null, turns };
			if (usd >= o.maxUsd) return { cut: "cost", turns };
			if (turns >= o.maxTurns) return { cut: "steps", turns };
		}
	} catch (err) {
		// refused by the service before a word: nothing to pay
		if (!begun && err instanceof Anthropic.APIError && err.status) cut = null;
		throw err;
	} finally {
		cut?.();
	}
}
