import assert from "node:assert/strict";
import { test } from "node:test";

import { cleanThinking, topicWords } from "./thinking.ts";

test('"Title"@mm:ss becomes a quoted title at a time', () => {
	assert.equal(
		cleanThinking(
			'I have the "4 to 5 floors per trip" claim at "The Stairs I Climbed Before Breakfast For A Month"@06:04, and the rest.',
		),
		"I have the “4 to 5 floors per trip” claim at “The Stairs I Climbed Before Breakfast For A Month” at 06:04, and the rest.",
	);
	assert.equal(
		cleanThinking(
			"and the every morning claim at How To Climb Far Without Sore Knees@03:01.",
		),
		"and the every morning claim at “How To Climb Far Without Sore Knees” at 03:01.",
	);
});

test("a range of RIR is spelled out", () => {
	assert.equal(
		cleanThinking("the last trip ends at 12:13 with 1 to 2 RIR"),
		"the last trip ends at 12:13 with 1 to 2 reps in reserve",
	);
});

test("process talk and tool names are dropped", () => {
	const out = cleanThinking(
		"A trip is 5 floors. The source for that timestamp is unverified, so I'll either leave out the specific reference or drop the claim entirely. I'll treat knowledge_quote as a video-only tool and move on. I've got enough to go on, so I'll stop deliberating and start writing the answer.",
	);
	assert.equal(out, "A trip is 5 floors.");
});

test("ID vocabulary is removed, N-RIR is spelled out", () => {
	assert.equal(
		cleanThinking(
			"She walks each hill every morning. I need the figures I've been given for the video ID.",
		),
		"She walks each hill every morning. I need the figures for the video.",
	);
	assert.equal(
		cleanThinking("She keeps 2-RIR on most sets."),
		"She keeps 2 reps in reserve on most sets.",
	);
});

test("verification bookkeeping and nicknames are dropped", () => {
	const out = cleanThinking(
		"She says a bag matters most on the last trip. I'm checking the key figures against their sources. I'll pull the quotes for each at the same time. I'm settling on writing the answer now, since I can't confirm the Steep Hills timestamp, so I'm weighing whether to drop that one entirely. I'm going to skip the history of her views beyond a brief line, since I can't attach a timestamp to the earlier claims. I'll confirm a few of these before relying on them. That's settled, so I'll write the answer next. I still need to check the article. I'll quickly double-check that at 02:03. The 5 floors figure is in the Cold Start passage.",
	);
	assert.equal(out, "She says a bag matters most on the last trip.");
});

test("a topic is read as words", () => {
	assert.equal(topicWords("rest-between_sets"), "rest between sets");
});

test('the "overview" of a tool reads as what they recommend today', () => {
	assert.equal(
		cleanThinking(
			"Looking at the overview section of her content to find a walk for each day.",
		),
		"Looking at their current recommendations to find a walk for each day.",
	);
	assert.equal(
		cleanThinking("Reading the overview first."),
		"Reading their current recommendations first.",
	);
});
