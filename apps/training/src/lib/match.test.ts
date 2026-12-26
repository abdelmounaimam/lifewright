import assert from "node:assert/strict";
import { test } from "node:test";

import {
	asQuote,
	bestMatch,
	blockSentences,
	evidenceText,
	pickEvidence,
	sentences,
} from "./match.ts";

test("a spelled range matches the digits of the claim, not a generic sentence", () => {
	const block =
		"My month on the stairs lasted 30 mornings, longer than most people keep a plan. Was I climbing all this because a neighbour told me to? In just four to five floors per trip, with nearly every trip carrying a bag. And my knees were fine.";
	const claim =
		"She climbed only 4 to 5 floors per trip and carried a bag on nearly every trip.";
	const parts = sentences(block);
	assert.equal(
		parts[bestMatch(parts, claim)],
		"In just four to five floors per trip, with nearly every trip carrying a bag.",
	);
});

test("a figure and rare words match the claim about them", () => {
	const parts = sentences(
		"Pleasant enough, though you want to keep in mind that any hill will do. The latest walking survey asked 37 clubs and saw that shorter slopes kept more members.",
	);
	assert.equal(
		bestMatch(
			parts,
			"A 2014 walking survey of 37 clubs saw more members kept by shorter slopes.",
		),
		1,
	);
});

test("nothing above the threshold: no match", () => {
	assert.equal(
		bestMatch(
			[
				"I suppose I will carry on until June as long as we both keep it 90% fun.",
			],
			"Leave about 1 floor for tomorrow on long climbs.",
		),
		-1,
	);
});

test("quotes keep their case after the ellipsis and close with one when cut mid-phrase", () => {
	assert.equal(
		asQuote("your ankles so I would rather go slowly"),
		"…your ankles so I would rather go slowly…",
	);
	assert.equal(asQuote("the 30°ree ramp."), "…the 30-degree ramp.");
	assert.equal(
		asQuote("I'd put about 90 Mig of salt in the water [Music]"),
		"I’d put about 90 mg of salt in the water…",
	);
});

test("a passage is quoted by the sentence the whole citing paragraph relies on, as the pane does", () => {
	const block =
		"My month on the stairs lasted 30 mornings, longer than most of the plans I showed you. Was I climbing all this because a neighbour told me to? In just four to five floors per trip, with nearly every trip carrying a bag. And my knees were fine.";
	const paragraph =
		"Short climbs can work when each one is loaded: 4 to 5 floors per trip, nearly every trip carrying a bag. In her 30 mornings on the stairs, she did exactly that.";
	const parts = blockSentences(block);
	assert.equal(
		evidenceText(parts, pickEvidence(parts, paragraph)),
		"In just four to five floors per trip, with nearly every trip carrying a bag.",
	);
});

test("8 and 1/2 matches 8.5", () => {
	const parts = sentences(
		"So I was walking about 8 and 1/2 miles per dog per week. And during the month on the stairs, I shared those miles out like this.",
	);
	assert.equal(
		bestMatch(parts, "She averaged about 8.5 miles per dog per week."),
		0,
	);
});

test("an unpunctuated caption is extended to the figure it introduces", () => {
	const parts = sentences(
		"so I would drink about 700 grams of water per climb at 140 floors every week so thats about 5.2 grams per step and I really feel that is the right amount for most walkers who want to climb far while carrying",
	);
	const pick = pickEvidence(
		parts,
		"She drank about 700 g of water a climb at 140 floors, about 5.2 g per step.",
	);
	assert.match(evidenceText(parts, pick), /5\.2 grams/);
});
