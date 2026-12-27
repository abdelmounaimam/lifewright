// The daily cap of the coach: every answer that started counts, stopped and failed ones too, and nothing
// starts that could go past it.

import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";

import { withPlan } from "#/gym/plan.test-util";
import type { ChatEvent } from "#/lib/protocol";

import { people } from "./people.test-util";

process.env.FAKE_LLM = "1";
process.env.MAX_TURN_USD = "0.5";
process.env.DAILY_USD_CAP = "2";

const { server, start, cookie, close } = await people("alice");
after(close);
const { runAgent } = await import("./agent.server");
const { startAnswer } = await import("./limits.server");
const { Route } = await import("#/routes/api/chat");
await start("alice", withPlan);

const network = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = network;
	process.env.FAKE_LLM = "1";
	delete process.env.ANTHROPIC_API_KEY;
});

/** Runs an answer until `until` says stop, and returns what it cost. */
async function costOfAnswer(until: (e: ChatEvent) => boolean = () => false) {
	const stop = new AbortController();
	const events: ChatEvent[] = [];
	let usd = 0;
	for await (const e of runAgent({
		message: "How many sets this week?",
		history: [{ role: "user", text: "Hello" }],
		me: await server.as("alice"),
		signal: stop.signal,
		spent: (x) => (usd += x),
	})) {
		events.push(e);
		if (until(e)) {
			stop.abort();
			break;
		}
	}
	return { usd, events };
}

test("an answer costs what it used, whether it ends, is stopped or fails", async () => {
	const whole = await costOfAnswer();
	const done = whole.events.find((e) => e.type === "done");
	assert.ok(whole.usd > 0);
	assert.equal(done?.type === "done" && done.stats.costUsd, whole.usd);

	const stopped = await costOfAnswer((e) => e.type === "text_delta");
	assert.ok(!stopped.events.some((e) => e.type === "done"));
	assert.ok(stopped.usd > 0 && stopped.usd < whole.usd, `${stopped.usd}`);

	// the line breaks after the service began to answer
	delete process.env.FAKE_LLM;
	process.env.ANTHROPIC_API_KEY = "a-key-made-for-this-test";
	const begun = {
		type: "message_start",
		message: {
			id: "msg",
			type: "message",
			role: "assistant",
			model: "claude-sonnet-5-6",
			content: [],
			usage: { input_tokens: 5000, output_tokens: 1 },
		},
	};
	globalThis.fetch = async () =>
		new Response(
			new ReadableStream({
				async start(c) {
					c.enqueue(
						new TextEncoder().encode(
							`event: message_start\ndata: ${JSON.stringify(begun)}\n\n`,
						),
					);
					await new Promise((r) => setTimeout(r, 20));
					c.error(new Error("the line broke"));
				},
			}),
			{ headers: { "content-type": "text/event-stream" } },
		);
	const failed = await costOfAnswer();
	assert.ok(failed.events.some((e) => e.type === "error"));
	assert.equal(failed.usd, (5000 * 2) / 1e6);

	// the reader leaves while the words are still coming: what came in, and what was written until then
	const event = (e: { type: string }) =>
		`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
	const words = "some words of an answer that is long enough to be shown. ";
	globalThis.fetch = async (_, init) =>
		new Response(
			new ReadableStream({
				start(c) {
					const text = { type: "text", text: "" };
					const say = (e: { type: string }) =>
						c.enqueue(new TextEncoder().encode(event(e)));
					say({
						...begun,
						message: {
							...begun.message,
							usage: { input_tokens: 100_000, output_tokens: 1 },
						},
					} as typeof begun);
					say({
						type: "content_block_start",
						index: 0,
						content_block: text,
					} as { type: string });
					for (let i = 0; i < 40; i++)
						say({
							type: "content_block_delta",
							index: 0,
							delta: { type: "text_delta", text: words },
						} as { type: string });
					init?.signal?.addEventListener("abort", () =>
						c.error(new DOMException("stopped", "AbortError")),
					);
				},
			}),
			{ headers: { "content-type": "text/event-stream" } },
		);
	let seen = 0;
	const left = await costOfAnswer(
		(e) => e.type === "text_delta" && ++seen === 3,
	);
	const shown = left.events
		.map((e) => (e.type === "text_delta" ? e.text : ""))
		.join("");
	assert.ok(shown.length >= words.length * 3);
	assert.equal(
		left.usd.toFixed(6),
		((100_000 * 2 + Math.ceil(shown.length / 3) * 10) / 1e6).toFixed(6),
	);

	// refused before a word: nothing was sold
	globalThis.fetch = async () =>
		Response.json({ type: "error", error: {} }, { status: 401 });
	const refused = await costOfAnswer();
	assert.ok(refused.events.some((e) => e.type === "error"));
	assert.equal(refused.usd, 0);
});

test("nothing starts that could go past the cap of the day, answers being written included", async () => {
	const go = () => {
		const s = startAnswer("alice");
		return "meter" in s ? s.meter : s.message;
	};
	const refusal = () => {
		const s = startAnswer("alice");
		return "message" in s ? s.message : "";
	};
	// four answers of 0.50 at most hold the 2 dollars
	const running = [go(), go(), go(), go()];
	const meters = running.filter((m) => typeof m !== "string");
	assert.equal(meters.length, 4);
	assert.match(refusal(), /Other answers are being written/);
	// one ends for less: its room is free again
	meters[0].add(0.1);
	meters[0].end();
	assert.match(refusal(), /Other answers are being written/, "0.40 is left");
	meters[1].add(0.2);
	meters[1].end();
	const next = go();
	assert.ok(typeof next !== "string");
	next.add(0.5);
	next.end();
	meters[2].add(0.5);
	meters[3].add(0.5);
	meters[2].end();
	meters[3].end();
	assert.match(refusal(), /spending limit for today/, "0.20 is left");

	// the route asks before anything runs
	const { POST } = Route.options.server!.handlers as Record<
		string,
		(c: { request: Request }) => Promise<Response>
	>;
	const res = await POST({
		request: new Request("http://localhost/api/chat", {
			method: "POST",
			headers: {
				cookie: cookie("alice"),
				"x-book-owner": "alice",
				"content-type": "application/json",
				origin: "http://localhost",
			},
			body: JSON.stringify({ message: "Hello" }),
		}),
	});
	assert.equal(res.status, 429, await res.clone().text());
	assert.match(await res.text(), /rate_limited/);
});
