import assert from "node:assert/strict";
import { test } from "node:test";

import {
	appendEvent,
	applyEvent,
	foldRun,
	type RunEvent,
} from "./chat-fold.ts";
import type { ChatEvent } from "./protocol.ts";
import type { AssistantMsg } from "./store.ts";

const empty = (): AssistantMsg => ({
	id: "m1",
	role: "assistant",
	text: "",
	steps: [],
	sources: {},
	citations: {},
	status: "streaming",
	startedAt: 0,
});

const script: ChatEvent[] = [
	{ type: "session", sessionId: "s" },
	{ type: "text_delta", text: "Let me " },
	{ type: "text_delta", text: "check." },
	{ type: "tool_start", id: "t1", name: "query_log", input: {} },
	{ type: "tool_end", id: "t1", summary: "3 sessions", sources: [], ms: 40 },
	{ type: "text_delta", text: "You did " },
	{ type: "text_delta", text: "12 sets." },
	{
		type: "done",
		citations: {},
		stats: { ms: 900, costUsd: 0, turns: 2, tools: 1 },
	},
] as ChatEvent[];

test("stored text runs are merged", () => {
	const list: RunEvent[] = [];
	script.forEach((e, i) => {
		appendEvent(list, i, e);
	});
	assert.equal(list.length, 6);
	assert.deepEqual(list[1].e, { type: "text_delta", text: "Let me check." });
});

test("a stored run folds into the answer the stream made", () => {
	let live = empty();
	script.forEach((e, i) => {
		live = applyEvent(live, e, i);
	});
	const list: RunEvent[] = [];
	script.forEach((e, i) => {
		appendEvent(list, i, e);
	});
	const resumed = foldRun(empty(), list, true);
	assert.equal(resumed.text, "You did 12 sets.");
	assert.equal(resumed.text, live.text);
	assert.deepEqual(
		resumed.steps.map((s) => s.kind),
		["note", "tool"],
	);
	assert.equal(resumed.stats?.turns, 2);
});

test("a partial answer is replaced, not added to", () => {
	const partial = { ...empty(), text: "You did 1" };
	const list: RunEvent[] = [];
	script.forEach((e, i) => {
		appendEvent(list, i, e);
	});
	assert.equal(foldRun(partial, list, true).text, "You did 12 sets.");
});

test("a running step ends with a finished run only", () => {
	const list: RunEvent[] = [];
	appendEvent(list, 10, { type: "thinking_start", index: 0 });
	appendEvent(list, 50, { type: "thinking_delta", index: 0, text: "hm" });
	const s1 = foldRun(empty(), list, false).steps[0];
	assert.equal(s1.kind === "thinking" && s1.status, "running");
	const s2 = foldRun(empty(), list, true).steps[0];
	assert.equal(s2.kind === "thinking" && s2.status, "done");
});
