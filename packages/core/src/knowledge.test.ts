import assert from "node:assert/strict";
import { test } from "node:test";

import {
	holdsQuote,
	joinWords,
	makeSearch,
	standing,
} from "./knowledge-search.ts";
import {
	isBefore,
	type KnowledgePack,
	knowledgePackSchema,
	linkAt,
	type Statement,
	textHeadSchema,
} from "./knowledge.ts";

const statement = (id: string, more: Partial<Statement> = {}): Statement => ({
	id,
	topic: "watering",
	says: "Pots are watered when the soil is dry.",
	place: "00:00",
	quote: "water it when it is dry",
	kind: "advice",
	question: "When do I water?",
	words: ["schedule"],
	...more,
});

const pack = (
	statements: Statement[],
	dates: Record<string, string> = {},
): KnowledgePack =>
	knowledgePackSchema.parse({
		version: 1,
		subject: {
			version: 1,
			name: "Plants",
			why: "a gardener they trust",
			language: "en",
			topics: { watering: "how much and when" },
			voices: [{ name: "Ana Verde", who: "gardener" }],
			notCovered: [],
		},
		texts: [...new Set(statements.map((s) => s.id.split("#")[0]))].map(
			(id) => ({
				id,
				title: "Balcony",
				author: "Ana Verde",
				date: dates[id] ?? "2026",
				link: "",
				kind: "video",
				obtained: "a test",
				summary: "about pots",
			}),
		),
		statements,
		synthesis: "",
	});

const first = (statements: Statement[], query: string) =>
	makeSearch(pack(statements))(query).found[0]?.statement.id;

test("a quote is the same words, whatever the typography, and never other words", () => {
	const text =
		"It’s NOT legal to do\nthat before 5 % of the co\u00adurse, she said.";
	assert.ok(holdsQuote(text, "it's not legal to do that"));
	assert.ok(holdsQuote(text, "before 5% of the course"));
	assert.ok(holdsQuote(text, "of the course, she said"));
	assert.ok(!holdsQuote(text, "it is legal to do that"));
	assert.ok(!holdsQuote("this is illegal to do here", "legal to do here"));
	assert.ok(!holdsQuote("it costs 200 a month", "it costs 20"));
	assert.ok(!holdsQuote(text, "..."));
});

test("a quote in a script without spaces, with vowel signs, or cut by a line end", () => {
	assert.ok(
		holdsQuote("土が乾いたら、水を やります。", "乾いたら、水をやります"),
	);
	assert.ok(!holdsQuote("土が乾いたら水をやります", "土が乾く前に水を"));
	assert.ok(holdsQuote("รดน้ำเมื่อดินแห้ง ทุกครั้ง", "เมื่อดินแห้ง"));
	assert.ok(!holdsQuote("ดินแห้ง", "ดินแหง"), "a mark changes the word");
	assert.equal(joinWords("水を", "やる"), "水をやる");
	assert.equal(joinWords("water", "it"), "water it");
});

test("the search finds a word in its other forms, in any script", () => {
	const all = [
		statement("a#1", { says: "Change the pot every spring.", words: ["x"] }),
		statement("a#2", { says: "L’été, on arrose le soir.", words: ["y"] }),
		statement("a#3", { says: "النوم مفيد للنباتات", words: ["z"] }),
		statement("a#4", { says: "肥料は春だけ与えます。", words: ["w"] }),
		statement("a#5", { says: "ใส่ปุ๋ยเดือนละครั้ง", words: ["v"] }),
		statement("a#6", { says: "It needs 20 litres.", words: ["u"] }),
	];
	assert.equal(first(all, "changing pots"), "a#1");
	assert.equal(first(all, "ete"), "a#2");
	assert.equal(first(all, "نَوم"), "a#3");
	assert.equal(first(all, "春 肥料"), "a#4");
	assert.equal(first(all, "ปุ๋ย"), "a#5");
	assert.equal(first(all, "200"), undefined);
	assert.deepEqual(makeSearch(pack(all))("cactus").unknown, ["cactus"]);
	assert.deepEqual(makeSearch(pack([]))("anything").found, []);
});

test("what was replaced, and what a guest said, comes after and says so", () => {
	const old = statement("old#1", { replacedBy: "new#1" });
	const guest = statement("new#2", { voice: "A Guest" });
	const all = pack([old, guest, statement("new#1")], { old: "2020" });
	assert.deepEqual(
		makeSearch(all)("water dry soil").found.map((f) => f.statement.id),
		["new#1", "new#2", "old#1"],
	);
	const text = all.texts[0];
	assert.equal(standing(old, text, all).latest?.id, "new#1");
	assert.equal(standing(old, text, all).guest, false);
	assert.equal(standing(guest, text, all).guest, true);
	// two that replace each other must not turn forever
	const round = pack([
		statement("a#1", { replacedBy: "a#2" }),
		statement("a#2", { replacedBy: "a#1" }),
	]);
	assert.equal(
		standing(round.statements[0], round.texts[0], round).latest?.id,
		"a#2",
	);
});

test("dates are compared as far as they are known, and only real ones are taken", () => {
	assert.ok(isBefore("2023", "2024-05"));
	assert.ok(!isBefore("2024", "2024-05"));
	assert.ok(!isBefore("unknown", "2024"));
	const { date } = textHeadSchema.shape;
	for (const good of ["0175", "2026-02", "2026-02-28", "unknown"])
		assert.ok(date.safeParse(good).success, good);
	for (const bad of ["", "2026-02-30", "2026-13", "28/02/2026"])
		assert.ok(!date.safeParse(bad).success, bad);
});

test("a link opens at the second or at the page", () => {
	const video = "https://www.youtube.com/watch?v=abcdefghijk";
	assert.equal(linkAt(video, "1:02:30"), `${video}&t=3750s`);
	assert.equal(
		linkAt("https://example.com/guide.pdf", "p. 41"),
		"https://example.com/guide.pdf#page=41",
	);
	assert.equal(linkAt("", "p. 41"), "");
});
