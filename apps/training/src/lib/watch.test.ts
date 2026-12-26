import assert from "node:assert/strict";
import { test } from "node:test";

import { prepare } from "./cite-text.ts";
import {
	embedWatch,
	normalizeWatch,
	parseWatchHref,
	sanitizeWatch,
	sourceTokens,
	watchAsText,
	watchTokens,
} from "./watch.ts";

const link = (id: string, t: string | null, c = "") =>
	`[Watch](https://watch.invalid/${id}/${t ?? "-"}${c ? `?c=${c}` : ""})`;
const isVideo = (id: string) =>
	id === "abcdefghijk" || id === "bcdefghijkl" || id === "cdefghijklm";

test("a watch token is read with its id, time and caption", () => {
	assert.deepEqual(
		watchTokens(
			"Intro.\n\n[[watch:abc_def-hij@12:34|How she places the foot]]",
		),
		[
			{
				id: "abc_def-hij",
				t: "12:34",
				caption: "How she places the foot",
			},
		],
	);
});

test("the caption and the time are optional, hours are accepted", () => {
	assert.deepEqual(
		watchTokens(
			"[[watch:abcdefghijk@1:02:03]] [[watch:abcdefghijk]] [[watch:abcdefghijk@04:05|]]",
		),
		[
			{ id: "abcdefghijk", t: "1:02:03", caption: "" },
			{ id: "abcdefghijk", t: null, caption: "" },
			{ id: "abcdefghijk", t: "04:05", caption: "" },
		],
	);
});

test("a caption loses its Markdown marks and extra spaces", () => {
	assert.equal(
		watchTokens(
			"[[watch:abcdefghijk@01:00|  The **knee**  stays `back` and _low_, not_up ]]",
		)[0].caption,
		"The knee stays back and low, not_up",
	);
});

test("a citation is not a watch token, and a malformed watch token is not read", () => {
	assert.deepEqual(
		watchTokens(
			"Said here [[abcdefghijk@12:13]]. [[watch:a b@1:00]] [[watch:abcdefghijk@1h]]",
		),
		[],
	);
});

test("a token on its own line becomes a block link between blank lines", () => {
	assert.equal(
		embedWatch(
			"She keeps the knee over the foot.\n[[watch:abcdefghijk@02:15|Knee position]]\nThen the next point.",
		),
		`She keeps the knee over the foot.\n\n${link("abcdefghijk", "02:15", "Knee%20position")}\n\nThen the next point.`,
	);
});

test("blank lines already around the token are not doubled", () => {
	assert.equal(
		embedWatch("One.\n\n[[watch:abcdefghijk@02:15]]\n\nTwo."),
		`One.\n\n${link("abcdefghijk", "02:15")}\n\nTwo.`,
	);
});

test("a token at the end of a paragraph moves under it", () => {
	assert.equal(
		embedWatch(
			"She shows the setup [[abcdefghijk@02:15]]. [[watch:abcdefghijk@02:15|The setup]]",
		),
		`She shows the setup [[abcdefghijk@02:15]].\n\n${link("abcdefghijk", "02:15", "The%20setup")}`,
	);
});

test("a token inside a sentence, a bullet, a table row or a heading becomes a citation", () => {
	assert.equal(
		normalizeWatch("Watch [[watch:abcdefghijk@02:15|x]] for the setup."),
		"Watch [[abcdefghijk@02:15]] for the setup.",
	);
	assert.equal(
		normalizeWatch("- Keep the knee still [[watch:abcdefghijk@02:15|x]]"),
		"- Keep the knee still [[abcdefghijk@02:15]]",
	);
	assert.equal(
		normalizeWatch("| Curl | [[watch:abcdefghijk@02:15]] |"),
		"| Curl | [[abcdefghijk@02:15]] |",
	);
	assert.equal(
		normalizeWatch("### Setup [[watch:abcdefghijk]]"),
		"### Setup [[abcdefghijk]]",
	);
});

test("a bullet that holds only a token is a block, without the marker", () => {
	assert.equal(
		embedWatch("- One\n- [[watch:abcdefghijk@02:15]]"),
		`- One\n\n${link("abcdefghijk", "02:15")}`,
	);
});

test("an indented token under a bullet stays in that bullet; elsewhere the indent goes", () => {
	assert.equal(
		embedWatch("- One\n  [[watch:abcdefghijk@02:15]]\n- Two"),
		`- One\n\n  ${link("abcdefghijk", "02:15")}\n\n- Two`,
	);
	assert.equal(
		embedWatch("Text.\n\n    [[watch:abcdefghijk@02:15]]"),
		`Text.\n\n${link("abcdefghijk", "02:15")}`,
	);
});

test("a malformed watch token never shows as raw text", () => {
	assert.equal(
		embedWatch("Text.\n[[watch:no pe]]\nMore [[watch:@1:00|x]] text."),
		"Text.\nMore  text.",
	);
});

test("a caption with parentheses, quotes and underscores survives the link", () => {
	const caption = 'The "stretch" (bottom half), not_the_top!';
	const out = embedWatch(`[[watch:abcdefghijk@02:15|${caption}]]`);
	const href = /\((https:[^)\s]+)\)$/.exec(out)?.[1] ?? "";
	assert.ok(href, "the destination has no raw parenthesis or space");
	assert.ok(!/[_*!']/.test(href.split("?")[1]));
	assert.deepEqual(parseWatchHref(href), {
		id: "abcdefghijk",
		t: "02:15",
		caption,
	});
});

test("parseWatchHref reads an untimed link and ignores other links", () => {
	assert.deepEqual(parseWatchHref("https://watch.invalid/abc_defghij/-"), {
		id: "abc_defghij",
		t: null,
		caption: "",
	});
	assert.equal(parseWatchHref("https://cite.invalid/abc_defghij/04:36"), null);
});

test("the citation pass leaves a watch link alone and still renders the chips around it", () => {
	const out = prepare(
		embedWatch(
			"Train hard [[abcdefghijk@12:13]].\n\n[[watch:abcdefghijk@12:13|Her full explanation]]",
		),
		false,
	);
	assert.equal(
		out,
		`Train hard.⁠[12:13](https://cite.invalid/abcdefghijk/12:13)\n\n${link("abcdefghijk", "12:13", "Her%20full%20explanation")}`,
	);
});

test("a half-written watch token is hidden while streaming", () => {
	for (const cut of [
		"[[",
		"[[wat",
		"[[watch:abcdefghijk",
		"[[watch:abcdefghijk@02:15|How she places the foot and where the knee stays during",
		"[[watch:abcdefghijk@02:15|x]",
	])
		assert.equal(
			prepare(embedWatch(`Some text.\n\n${cut}`), true),
			"Some text.\n\n",
			cut,
		);
});

test("sanitizeWatch drops unknown ids and articles, with their line", () => {
	const text =
		"One.\n\n[[watch:zzzzzzzzzzz@01:00|x]]\n\nTwo.\n\n[[watch:a-week-on-stairs]]\n\n[[watch:abcdefghijk@02:15|ok]]";
	assert.equal(
		sanitizeWatch(text, isVideo),
		"One.\n\nTwo.\n\n[[watch:abcdefghijk@02:15|ok]]",
	);
});

test("sanitizeWatch keeps at most two embeds and each moment once", () => {
	const text =
		"[[watch:abcdefghijk@01:00]]\n[[watch:abcdefghijk@01:00]]\n[[watch:bcdefghijkl@02:00]]\n[[watch:cdefghijklm@03:00]]\nEnd.";
	assert.equal(
		sanitizeWatch(text, isVideo),
		"[[watch:abcdefghijk@01:00]]\n[[watch:bcdefghijkl@02:00]]\nEnd.",
	);
});

test("sanitizeWatch keeps the words of a line that lost its token, and drops an emptied bullet", () => {
	assert.equal(
		sanitizeWatch(
			"She shows it. [[watch:zzzzzzzzzzz@01:00]]\n- [[watch:zzzzzzzzzzz@02:00]]\n- Next",
			isVideo,
		),
		"She shows it.\n- Next",
	);
});

test("sanitizeWatch returns the same string when nothing changes", () => {
	const text =
		"One. [[abcdefghijk@01:00]]\n\n[[watch:abcdefghijk@02:15|ok]]\n\n\nTwo.";
	assert.equal(sanitizeWatch(text, isVideo), text);
	assert.equal(
		sanitizeWatch("No token.\n\n\nAt all.", isVideo),
		"No token.\n\n\nAt all.",
	);
});

test("an embedded video counts as a source, in the order the answer points at it", () => {
	assert.deepEqual(
		sourceTokens(
			"A [[bcdefghijkl@01:00]].\n\n[[watch:abcdefghijk@02:15|x]]\n\nB [[a-week-on-stairs]] [[abcdefghijk@03:00]]",
		),
		[
			{ id: "bcdefghijkl", t: "01:00", watch: false },
			{ id: "abcdefghijk", t: "02:15", watch: true },
			{ id: "a-week-on-stairs", t: null, watch: false },
			{ id: "abcdefghijk", t: "03:00", watch: false },
		],
	);
	assert.deepEqual(sourceTokens("[[abcdefghijk|not ours]]"), []);
});

test("Copy turns a watch block into a plain link line", () => {
	const videoOf = (id: string, t: string | undefined) =>
		id === "abcdefghijk"
			? { title: "A Month on the Stairs", link: `https://v.example/${id}#${t}` }
			: undefined;
	assert.equal(
		watchAsText(
			"Climb slowly [[abcdefghijk@01:00]].\n[[watch:abcdefghijk@02:15|Knee position]]\nNext.",
			videoOf,
		),
		"Climb slowly [[abcdefghijk@01:00]].\n\nWatch: A Month on the Stairs at 02:15 https://v.example/abcdefghijk#02:15\n\nNext.",
	);
	assert.equal(
		watchAsText("[[watch:abcdefghijk]]", videoOf),
		"Watch: A Month on the Stairs https://v.example/abcdefghijk#undefined",
	);
	// a video the answer knows nothing of: the line goes
	assert.equal(
		watchAsText("One.\n\n[[watch:zzzzzzzzzzz@02:15]]\n\nTwo.", videoOf),
		"One.\n\nTwo.",
	);
});
