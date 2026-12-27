// Answers written in the code, in place of the Anthropic API: work on the screens, and the tests of a conversation, need
// no key and cost nothing. The real loop, the real tools and the real cards run against them: the app only writes the
// choices of the model. This file reads what the model is sent and answers in the format of the API.

type Block =
	| { type: "text"; text: string }
	| {
			type: "tool_use";
			id: string;
			name: string;
			input: Record<string, unknown>;
	  }
	| {
			type: "tool_result";
			tool_use_id: string;
			content: unknown;
			is_error?: boolean;
	  }
	| { type: string; [k: string]: unknown };
export type FakeMessage = {
	role: "user" | "assistant";
	content: string | Block[];
};
export type FakeRequest = {
	model?: string;
	messages?: FakeMessage[];
	system?: unknown;
	stream?: boolean;
	tools?: { name: string }[];
};

/** What the model does next: a call of a tool, or its words. */
export type FakeStep =
	| { tool: string; input: Record<string, unknown> }
	| { text: string };

export const fakeBlocks = (m: FakeMessage): Block[] =>
	typeof m.content === "string"
		? [{ type: "text", text: m.content }]
		: m.content;
export const fakeText = (c: unknown): string =>
	typeof c === "string"
		? c
		: Array.isArray(c)
			? c
					.map((x) =>
						x && typeof x === "object" && "text" in x
							? String((x as { text: unknown }).text)
							: "",
					)
					.join("\n")
			: "";

/** The question being answered, and the tools called for it so far with what they gave. */
export type FakeTurn = {
	q: string;
	calls: {
		name: string;
		input: Record<string, unknown>;
		result: string;
		error: boolean;
	}[];
};
/** `words`: the words of the person, without what the app put around them. */
export function fakeTurn(
	messages: FakeMessage[],
	words = (raw: string) => raw.trim(),
): FakeTurn {
	let start = -1;
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i];
		if (
			m.role === "user" &&
			fakeBlocks(m).some(
				(b) => b.type === "text" && String((b as { text: string }).text).trim(),
			)
		) {
			start = i;
			break;
		}
	}
	const q =
		start >= 0
			? words(
					fakeBlocks(messages[start])
						.filter((b) => b.type === "text")
						.map((b) => String((b as { text: string }).text))
						.join("\n"),
				)
			: "";
	const calls: FakeTurn["calls"] = [];
	const results = new Map<string, { text: string; error: boolean }>();
	for (const m of messages.slice(start + 1))
		for (const b of fakeBlocks(m))
			if (b.type === "tool_result") {
				const r = b as {
					tool_use_id: string;
					content: unknown;
					is_error?: boolean;
				};
				results.set(r.tool_use_id, {
					text: fakeText(r.content),
					error: Boolean(r.is_error),
				});
			}
	for (const m of messages.slice(start + 1))
		if (m.role === "assistant")
			for (const b of fakeBlocks(m))
				if (b.type === "tool_use") {
					const u = b as {
						id: string;
						name: string;
						input: Record<string, unknown>;
					};
					const r = results.get(u.id);
					calls.push({
						name: u.name,
						input: u.input,
						result: r?.text ?? "",
						error: r?.error ?? false,
					});
				}
	return { q, calls };
}

let n = 0;
const id = (p: string) =>
	`${p}_fake${Date.now().toString(36)}${(n++).toString(36)}`;

function sse(model: string, step: FakeStep) {
	const out: string[] = [];
	const ev = (type: string, data: unknown) =>
		out.push(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
	ev("message_start", {
		type: "message_start",
		message: {
			id: id("msg"),
			type: "message",
			role: "assistant",
			model,
			content: [],
			stop_reason: null,
			stop_sequence: null,
			usage: {
				input_tokens: 1200,
				output_tokens: 1,
				cache_creation_input_tokens: 0,
				cache_read_input_tokens: 0,
			},
		},
	});
	if ("tool" in step) {
		ev("content_block_start", {
			type: "content_block_start",
			index: 0,
			content_block: {
				type: "tool_use",
				id: id("toolu"),
				name: step.tool,
				input: {},
			},
		});
		ev("content_block_delta", {
			type: "content_block_delta",
			index: 0,
			delta: {
				type: "input_json_delta",
				partial_json: JSON.stringify(step.input),
			},
		});
		ev("content_block_stop", { type: "content_block_stop", index: 0 });
		ev("message_delta", {
			type: "message_delta",
			delta: { stop_reason: "tool_use", stop_sequence: null },
			usage: { output_tokens: 80 },
		});
	} else {
		ev("content_block_start", {
			type: "content_block_start",
			index: 0,
			content_block: { type: "text", text: "" },
		});
		// a few chunks, like a real stream
		for (const part of step.text.match(/[\s\S]{1,40}/g) ?? [""])
			ev("content_block_delta", {
				type: "content_block_delta",
				index: 0,
				delta: { type: "text_delta", text: part },
			});
		ev("content_block_stop", { type: "content_block_stop", index: 0 });
		ev("message_delta", {
			type: "message_delta",
			delta: { stop_reason: "end_turn", stop_sequence: null },
			usage: { output_tokens: 120 },
		});
	}
	ev("message_stop", { type: "message_stop" });
	return out.join("");
}

/** What the client of the API calls instead of the network: the reply that `answer` writes, in the format of the API. */
export const fakeAnthropic =
	(o: {
		/** `system`: the rules, as one text */
		answer: (request: FakeRequest, system: string) => FakeStep;
		/** a pause between events, so that a test can cut the stream in the middle */
		delayMs: () => number;
	}): typeof fetch =>
	async (_url, init) => {
		const body = JSON.parse(
			typeof init?.body === "string" ? init.body : "{}",
		) as FakeRequest;
		const model = body.model ?? "claude-sonnet-5-6";
		const step = o.answer(
			body,
			typeof body.system === "string" ? body.system : fakeText(body.system),
		);
		if (!body.stream) {
			const content =
				"tool" in step
					? [
							{
								type: "tool_use",
								id: id("toolu"),
								name: step.tool,
								input: step.input,
							},
						]
					: [{ type: "text", text: step.text }];
			return Response.json({
				id: id("msg"),
				type: "message",
				role: "assistant",
				model,
				content,
				stop_reason: "tool" in step ? "tool_use" : "end_turn",
				stop_sequence: null,
				usage: {
					input_tokens: 200,
					output_tokens: 20,
					cache_creation_input_tokens: 0,
					cache_read_input_tokens: 0,
				},
			});
		}
		const delay = o.delayMs();
		const text = sse(model, step);
		const stream =
			delay > 0
				? new ReadableStream<Uint8Array>({
						async start(c) {
							const enc = new TextEncoder();
							for (const ev of text.split(/(?<=\n\n)/)) {
								c.enqueue(enc.encode(ev));
								await new Promise((r) => setTimeout(r, delay));
							}
							c.close();
						},
					})
				: text;
		return new Response(stream, {
			headers: {
				"content-type": "text/event-stream",
				"cache-control": "no-cache",
				"request-id": id("req"),
			},
		});
	};
