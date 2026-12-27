import assert from "node:assert/strict";
import { test } from "node:test";

import { z } from "zod";

import {
	answerLoop,
	createLimits,
	createModel,
	createRuns,
	fakeAnthropic,
	type FakeStep,
	fakeTurn,
	type LoopEvent,
	streamLines,
} from "./index.ts";

/** An answer whose model does `next`, on two tools: one that works and one that breaks. */
async function answer(
	next: (calls: ReturnType<typeof fakeTurn>["calls"]) => FakeStep,
	{
		maxUsd = 1,
		maxTurns = 10,
		over,
	}: { maxUsd?: number; maxTurns?: number; over?: () => boolean } = {},
) {
	const model = createModel({
		key: () => undefined,
		small: () => "claude-haiku-5-5",
		fake: () =>
			fakeAnthropic({
				delayMs: () => 0,
				answer: (r) => next(fakeTurn(r.messages ?? []).calls),
			}),
	});
	let usd = 0;
	const messages = [{ role: "user" as const, content: "How much is left?" }];
	const loop = answerLoop({
		client: model.client({ maxRetries: 0 }),
		model: "claude-sonnet-5-6",
		system: "Rules.",
		tools: [
			{
				name: "add",
				description: "Adds two numbers.",
				inputSchema: { a: z.number(), b: z.number() },
				run: ({ a, b }: { a: number; b: number }) => ({ text: `${a + b}` }),
			},
			{
				name: "broken",
				description: "Never works.",
				inputSchema: {},
				run: () => {
					throw new Error("a secret of the server");
				},
			},
		],
		messages,
		signal: new AbortController().signal,
		pay: (_, used) => void (usd += used.input_tokens),
		maxUsd,
		maxTurns,
		over,
	});
	const events: LoopEvent<{ text: string }>[] = [];
	for (;;) {
		const step = await loop.next();
		if (step.done) return { end: step.value, events, messages, usd };
		events.push(step.value);
	}
}

test("a tool's answer reaches the model, a broken one says nothing of the server", async () => {
	const { end, messages, events } = await answer((calls) =>
		calls.length === 0
			? { tool: "add", input: { a: 2, b: 3 } }
			: calls.length === 1
				? { tool: "broken", input: {} }
				: calls.length === 2
					? { tool: "add", input: { a: "two" } }
					: { text: calls.map((c) => c.result).join(" | ") },
	);
	assert.deepEqual(end, { cut: null, turns: 4 });
	const last = JSON.stringify(messages.at(-1));
	assert.match(last, /5 \| The tool failed\. \| The input does not fit/);
	assert.doesNotMatch(JSON.stringify(messages), /secret/);
	assert.equal(events.filter((e) => e.type === "tool_end").length, 3);
});

test("an answer stops at its cost, and at its number of steps", async () => {
	const again = () => ({ tool: "add", input: { a: 1, b: 1 } });
	assert.equal((await answer(again, { maxUsd: 0.001 })).end.cut, "cost");
	assert.deepEqual((await answer(again, { maxTurns: 3 })).end, {
		cut: "steps",
		turns: 3,
	});
});

test("an answer ends once a tool gave the word back, with the tool's answer kept", async () => {
	const add = () => ({ tool: "add", input: { a: 1, b: 1 } });
	const { end, messages } = await answer(add, { over: () => true });
	assert.deepEqual(end, { cut: null, turns: 1 });
	assert.equal(messages.at(-1)?.role, "user");
});

test("a newer message takes the place of a run, and the rows are written in order", async () => {
	const rows: string[] = [];
	const runs = createRuns<{ n: number }>({
		name: "test",
		async save(run) {
			const said = `${run.n} ${run.status}`;
			await new Promise((r) =>
				setTimeout(r, run.status === "running" ? 10 : 0),
			);
			rows.push(said);
		},
	});
	const first = runs.begin("robin", "a", { n: 1 });
	const second = runs.begin("robin", "a", { n: 2 });
	assert.ok(first.controller.signal.aborted);
	assert.equal(runs.live("robin", "a"), second);
	assert.equal(runs.live("noor", "a"), null);
	assert.equal(runs.end(first, "done"), false);
	assert.equal(runs.end(second, "done"), true);
	await runs.settled("robin", "a");
	assert.deepEqual(
		rows.map((r) => r[0]),
		["1", "2", "2"],
	);
	assert.equal(rows.at(-1), "2 done");
	assert.equal(runs.live("robin", "a"), null);
});

test("a day that was spent before a restart is still spent", () => {
	const limits = createLimits({
		name: "The helper",
		dailyUsd: () => 3,
		turnUsd: () => 0.5,
		perHour: () => 40,
	});
	const message = (kept?: number) => {
		const s = limits.start("robin", kept);
		if (!("meter" in s)) return s.message;
		s.meter.end();
		return null;
	};
	assert.equal(message(2.4), null);
	// what was read stays counted, and what is spent now comes on top
	const s = limits.start("robin");
	assert.ok("meter" in s);
	s.meter.add(0.2);
	s.meter.end();
	assert.match(message() ?? "", /spending limit for today/);
	assert.match(message(0) ?? "", /spending limit for today/);
});

test("a stream says once that the browser left, and the work goes on", async () => {
	const stop = new AbortController();
	let gone = 0;
	let finished = false;
	const res = streamLines<{ n: number }>(
		new Request("http://localhost/", { signal: stop.signal }),
		{
			gone: () => {
				gone++;
			},
			async work(send) {
				send({ n: 1 });
				await new Promise((r) => setTimeout(r, 20));
				send({ n: 2 });
				finished = true;
			},
		},
	);
	const reader = (res.body as ReadableStream<Uint8Array>).getReader();
	const { value } = await reader.read();
	assert.equal(new TextDecoder().decode(value), '{"n":1}\n');
	stop.abort();
	await reader.cancel();
	await new Promise((r) => setTimeout(r, 40));
	assert.equal(gone, 1);
	assert.ok(finished);
});
