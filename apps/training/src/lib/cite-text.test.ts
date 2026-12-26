import assert from "node:assert/strict";
import { test } from "node:test";

import { parseCiteHref, prepare } from "./cite-text.ts";

const link = (id: string, t: string | null, f = "") =>
	`[${t ?? "source"}](https://cite.invalid/${id}/${t ?? "-"}${f ? `?f=${f}` : ""})`;

test("a chip after a complete clause moves after the punctuation and is glued to it", () => {
	assert.equal(
		prepare("Train hard [[abcdefghijk@12:13]].", false),
		`Train hard.⁠${link("abcdefghijk", "12:13")}`,
	);
});

test('"see [[id@t]]." keeps the period after a titled chip', () => {
	assert.equal(
		prepare("For the full explanation, see [[abcdefghijk@06:03]].", false),
		`For the full explanation, see ${link("abcdefghijk", "06:03", "title")}.`,
	);
});

test('"starting at [[id@t]]." keeps the period after a titled chip', () => {
	assert.equal(
		prepare("Watch the section starting at [[abcdefghijk@12:13]].", false),
		`Watch the section starting at ${link("abcdefghijk", "12:13", "title")}.`,
	);
});

test('"watch [[x]] and the experiment [[y]]." titles the first chip only', () => {
	const out = prepare(
		"To go deeper, watch [[abcdefghijk@12:13]] and the week on stairs [[bcdefghijkl@07:07]].",
		false,
	);
	assert.equal(
		out,
		`To go deeper, watch ${link("abcdefghijk", "12:13", "title")} and the week on stairs.⁠${link("bcdefghijkl", "07:07")}`,
	);
});

test("repeated sources are flagged, list items keep their syntax", () => {
	const out = prepare(
		"- One [[a-week-on-stairs]]\n- Two [[a-week-on-stairs]]",
		false,
	);
	assert.equal(
		out,
		`- One⁠${link("a-week-on-stairs", null)}\n- Two⁠${link("a-week-on-stairs", null, "again")}`,
	);
});

test("a bare preposition at the end of a clause keeps a footnote chip, not a titled one", () => {
	assert.equal(
		prepare(
			"as long as that step is wide enough to stand on [[abcdefghijk@13:13]].",
			false,
		),
		`as long as that step is wide enough to stand on.⁠${link("abcdefghijk", "13:13")}`,
	);
	assert.equal(
		prepare("At [[abcdefghijk@13:13]] she explains it.", false),
		`At ${link("abcdefghijk", "13:13", "title")} she explains it.`,
	);
});

test("a half-written token is hidden while streaming", () => {
	assert.equal(prepare("Some text [[abcdefg", true), "Some text ");
});

test("parseCiteHref reads id, time and flags", () => {
	assert.deepEqual(
		parseCiteHref("https://cite.invalid/abc_defghij/04:36?f=title,again"),
		{
			id: "abc_defghij",
			t: "04:36",
			flags: { title: true, again: true },
		},
	);
	assert.deepEqual(parseCiteHref("https://cite.invalid/some-slug/-"), {
		id: "some-slug",
		t: null,
		flags: { title: false, again: false },
	});
});

test("the same moment cited twice in one block keeps only the last chip", () => {
	const out = prepare(
		"Do lunges and slow step-ups [[abcdefghijk@13:09]]. Avoid: high boxes and wet floors [[abcdefghijk@13:09]].",
		false,
	);
	assert.equal(
		out,
		`Do lunges and slow step-ups. Avoid: high boxes and wet floors.⁠${link("abcdefghijk", "13:09")}`,
	);
});

test("consecutive bullets on the same moment each keep their chip", () => {
	const out = prepare(
		"- One [[abcdefghijk@02:03]]\n- Two [[abcdefghijk@02:03]]\n\nThen [[abcdefghijk@02:03]].",
		false,
	);
	assert.equal(
		out,
		`- One⁠${link("abcdefghijk", "02:03")}\n- Two⁠${link("abcdefghijk", "02:03", "again")}\n\nThen.⁠${link("abcdefghijk", "02:03", "again")}`,
	);
});

test("table rows on the same moment still share one chip", () => {
	const out = prepare(
		"| A | x [[abcdefghijk@02:03]] |\n| B | y [[abcdefghijk@02:03]] |",
		false,
	);
	assert.equal(out, `| A | x |\n| B | y⁠${link("abcdefghijk", "02:03")} |`);
});

test("a list marker with no words yet is hidden while streaming", () => {
	assert.equal(prepare("- One\n- ", true), "- One\n");
	assert.equal(prepare("Intro\n\n1. ", true), "Intro\n\n");
});

test('a rank marker copied from a ranked video becomes "(#n)", never a bracket that reads as a footnote', () => {
	assert.equal(
		prepare("Squat [#1], then the pull-up [#12]", false),
		"Squat (#1), then the pull-up (#12)",
	);
});
