// The thread and its boards as the browser holds them: live events, the vote being drafted, what goes to the server.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { StylistSeries, StylistThread } from "#/lib/contract";

import { answerLastAsk, applyEvent, merged, openAsk } from "./stylist-events";
import {
	cleanVote,
	emptyVote,
	parseVote,
	receiptOf,
	tapPodium,
	toggleDislike,
	toggleLike,
	voteComplete,
	winnerOf,
} from "./stylist-series";

const run = {
	id: "run",
	messageId: "answer",
	status: "running",
} as unknown as NonNullable<StylistThread["run"]>;
const thread = (over: Partial<StylistThread> = {}) =>
	({
		conversation: { id: "talk", running: true },
		messages: [],
		looks: [],
		series: [],
		run,
		...over,
	}) as unknown as StylistThread;
const board = (over: Partial<StylistSeries> = {}) =>
	({
		id: "board",
		title: "One change",
		status: "ready",
		vote: null,
		tiles: ["a", "b", "c"].map((id) => ({
			id,
			label: id.toUpperCase(),
			lookId: null,
			outfitId: `outfit-${id}`,
		})),
		...over,
	}) as unknown as StylistSeries;

test("an answer is written word by word, and an event heard twice changes nothing", () => {
	const start = {
		type: "block",
		seq: 1,
		messageId: "answer",
		index: 0,
		block: { type: "text", text: "Here" },
	} as const;
	let t = applyEvent(thread(), start);
	t = applyEvent(t, start);
	t = applyEvent(t, {
		type: "delta",
		seq: 1,
		messageId: "answer",
		index: 0,
		text: " is a look",
	});
	assert.equal(t.messages.length, 1);
	assert.deepEqual(t.messages[0]?.blocks, [
		{ type: "text", text: "Here is a look" },
	]);
	const over = applyEvent(t, {
		type: "run",
		seq: 1,
		run: { ...run, status: "done" },
	});
	assert.equal(over.run, null);
	assert.equal(over.conversation.running, false);
});

test("the thread read again never takes back words already on screen", () => {
	const now = applyEvent(thread(), {
		type: "delta",
		seq: 1,
		messageId: "answer",
		index: 0,
		text: "Further along",
	});
	const saved = thread({ series: [board()] });
	const both = merged(now, saved);
	assert.equal(both.messages.length, 1);
	assert.equal(both.series.length, 1);
	const after = thread({ run: null });
	assert.equal(merged(now, after), after);
});

test("chips answer the last question only while nothing came after it", () => {
	const asked = applyEvent(thread(), {
		type: "block",
		seq: 1,
		messageId: "answer",
		index: 0,
		block: {
			type: "ask",
			question: "What is it for?",
			choices: ["Work", "Weekend"],
			multiple: false,
			answer: null,
		},
	} as Parameters<typeof applyEvent>[1]);
	assert.equal(openAsk(asked), null, "not while the answer is being written");
	const idle = { ...asked, run: null };
	assert.deepEqual(openAsk(idle), { messageId: "answer", index: 0 });
	assert.equal(openAsk(answerLastAsk(idle, ["Work"])), null);
});

test("a heart and a cross exclude each other, and the podium holds liked ones only", () => {
	let v = toggleLike(toggleLike(emptyVote(), "a"), "b");
	v = tapPodium(tapPodium(v, "b"), "a");
	assert.deepEqual(v.podium, ["b", "a"]);
	assert.deepEqual(tapPodium(v, "c"), v, "c has no heart");
	assert.deepEqual(tapPodium(v, "b").podium, ["a"], "the next one moves up");
	const crossed = toggleDislike(v, "b");
	assert.deepEqual(crossed, { liked: ["a"], disliked: ["b"], podium: [] });
	assert.equal(voteComplete(crossed, ["a", "b", "c"]), false);
	assert.equal(
		voteComplete(toggleDislike(crossed, "c"), ["a", "b", "c"]),
		true,
	);
});

test("a draft kept by the browser is read with care, and only what can be voted on is sent", () => {
	assert.deepEqual(parseVote("not json"), emptyVote());
	assert.deepEqual(parseVote('{"liked":["a",3],"podium":"a"}'), {
		liked: ["a"],
		disliked: [],
		podium: [],
	});
	assert.deepEqual(
		cleanVote(
			{ liked: ["a", "gone"], disliked: ["b"], podium: ["gone", "a"] },
			["a", "b"],
		),
		{ liked: ["a"], disliked: ["b"], podium: [] },
	);
});

test("the receipt says how each one came out, and the winner is gold or the only heart", () => {
	const vote = { liked: ["b", "a"], disliked: ["c"], podium: ["b"] };
	assert.deepEqual(
		receiptOf(board(), vote, new Map()).tiles.map((t) => t.result),
		["liked", "gold", "disliked"],
	);
	assert.equal(winnerOf(board({ vote }))?.id, "b");
	assert.equal(winnerOf(board({ vote: { ...vote, podium: [] } })), null);
	assert.equal(
		winnerOf(board({ vote: { liked: ["c"], disliked: [], podium: [] } }))?.id,
		"c",
	);
});
