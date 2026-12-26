import assert from "node:assert/strict";
import { test } from "node:test";

import { cleanTitle, dropUncitedHistory, sentenceCase } from "./answer-text.ts";

test("a label the title model adds is removed", () => {
	assert.equal(
		cleanTitle("Chat title: compare rows and pulldowns"),
		"Compare rows and pulldowns",
	);
	assert.equal(cleanTitle("Title: Squats after a run"), "Squats after a run");
	assert.equal(
		cleanTitle("**Title:** Warming Up Shoulders"),
		"Warming up shoulders",
	);
	assert.equal(cleanTitle('"Short Leg Sessions."'), "Short leg sessions");
});

test("a reply that still reads like a label is rejected", () => {
	assert.equal(cleanTitle("Topic: back exercises"), null);
	assert.equal(cleanTitle(""), null);
});

test("sentence case keeps names and acronyms", () => {
	assert.equal(sentenceCase("Smith RDL Guide"), "Smith RDL guide");
	assert.equal(
		sentenceCase("What Ada's Plan Changes", "Plan by Ada Fields. Changes?"),
		"What Ada's plan changes",
	);
});

test("an uncited dated sentence is dropped, the cited one in the same line stays", () => {
	const src =
		"From 2011 to 2014, Ada Fields skipped every warm up. In May 2015 she went back on it [[abcdefghijk@03:08]].";
	assert.equal(
		dropUncitedHistory(src),
		"In May 2015 she went back on it [[abcdefghijk@03:08]].",
	);
});

test("a cited line with a token after the period keeps every sentence that is cited", () => {
	const src =
		"- In 2012 she said X. [[abcdefghijk@01:00]] In 2016 she said Y [[bcdefghijkl@02:00]].";
	assert.equal(dropUncitedHistory(src), src);
});

test("undated sentences and the applying section stay", () => {
	const src =
		"Train hard. Rest well.\n\n### Applying this to you\n\nIn 2027, aim for three walks.";
	assert.equal(dropUncitedHistory(src), src);
});

test("an embedded video with a year in its caption is kept", () => {
	const text =
		"She kneels to row [[abcdefghijk@02:15]].\n\n[[watch:abcdefghijk@02:15|The stance she used to teach in 2012]]";
	assert.equal(dropUncitedHistory(text), text);
});

test("a list item that ends on a citation keeps its opening sentence", () => {
	const src =
		'- In 2013 a survey found morning lifters more regular. That led her to train "before breakfast." She kept one evening [[abcdefghijk@12:34]].';
	assert.equal(dropUncitedHistory(src), src);
	// a list item with no citation at its end is still filtered
	assert.equal(
		dropUncitedHistory("- In 2013 she called mornings useless. Sleep well."),
		"- Sleep well.",
	);
});
