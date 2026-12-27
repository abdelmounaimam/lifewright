// The rules that decide what the person reads: where an application stands, what the figures count, what a
// text must not leave with, which links name a board.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { addDays } from "@lifewright/app/dates";

import type { Application, Claim, StepKind } from "../contract";
import { amountOf } from "./amount";
import {
	boardOf,
	companyFrom,
	nameFromLink,
	readBoard,
	writeBoard,
} from "./boards";
import { wordDiff } from "./diff";
import { drawingProblems, flat, funnelOf, layout } from "./funnel";
import { insightsOf } from "./insights";
import { hasWords, maybeSame, nameKey, wanted } from "./names";
import { calledOff, inOrder, standingOf } from "./standing";
import {
	type CheckedText,
	checksOf,
	figuresOf,
	sentencesSent,
} from "./text-checks";

const TODAY = "2026-06-17";
const ago = (days: number) => addDays(TODAY, -days);
const steps = (...list: [StepKind, number][]) =>
	list.map(([kind, days]) => ({ kind, day: ago(days) }));
const standing = (...list: [StepKind, number][]) =>
	standingOf(steps(...list), TODAY, 28);

describe("where an application stands", () => {
	test("silence is an answer after the days they chose, not before", () => {
		assert.equal(standing(["sent", 28]).state, "waiting");
		assert.equal(standing(["sent", 29]).state, "silent");
		assert.equal(standing(["sent", 29]).open, false);
		assert.equal(standingOf(steps(["sent", 29]), TODAY, 60).state, "waiting");
	});
	test("an interview that ended in a refusal is still an interview", () => {
		const s = standing(["sent", 20], ["interview", 9], ["refused", 2]);
		assert.deepEqual(
			[s.state, s.interviewed, s.sent, s.open],
			["refused", true, true, false],
		);
	});
	test("nothing is sent by itself: a page that closed proves nothing", () => {
		const s = standing(["prepared", 9], ["closed", 2]);
		assert.deepEqual([s.state, s.sent], ["closed", false]);
		assert.equal(standing().state, "to_send");
		assert.equal(standing(["prepared", 90]).state, "to_send", "never silent");
	});
	test("a no wins over what was planned for later, and a new plan opens it again", () => {
		const planned = (kind: StepKind, day: number, writtenOn: number) => ({
			kind,
			day: ago(-day),
			writtenOn: ago(-writtenOn),
		});
		const list = [
			planned("sent", -20, -20),
			planned("interview", 8, 0),
			planned("refused", 0, 0),
		];
		const no = standingOf(list, TODAY, 28);
		assert.deepEqual(
			[no.state, no.open, no.interviewed, no.sent],
			["refused", false, false, true],
		);
		// its day has passed since: it took place no more than before
		const later = standingOf(list, addDays(TODAY, 20), 28);
		assert.deepEqual([later.state, later.interviewed], ["refused", false]);
		assert.deepEqual([...calledOff(list)], [list[1]]);

		const again = standingOf(
			[...list, planned("interview", 12, 1)],
			addDays(TODAY, 1),
			28,
		);
		assert.deepEqual([again.state, again.open], ["talking", true]);
		// one that took place, then a no
		const met = [planned("interview", 2, 0), planned("refused", 5, 5)];
		assert.equal(standingOf(met, addDays(TODAY, 9), 28).interviewed, true);
	});
	test("a company that comes back opens it again", () => {
		assert.equal(
			standing(["sent", 40], ["refused", 30], ["answered", 1]).state,
			"talking",
		);
	});
	test("two steps of one day keep the order they were written in", () => {
		assert.deepEqual(
			inOrder([
				{ day: "2026-06-02", n: 1 },
				{ day: "2026-06-01", n: 2 },
				{ day: "2026-06-01", n: 3 },
			]).map((s) => s.n),
			[2, 3, 1],
		);
	});
});

describe("the figures", () => {
	const all = [
		standing(["sent", 9]),
		standing(["sent", 90]),
		standing(["sent", 90]),
		standing(["sent", 40], ["interview", 30], ["refused", 20]),
		standing(["sent", 40], ["interview", 30], ["offer", 2]),
		standing(["sent", 40], ["interview", 39]),
		standing(["sent", 40], ["interview", 3]),
		standing(["sent", 9], ["refused", 1]),
		standing(["sent", 9], ["closed", 1]),
		standing(["sent", 9], ["answered", 1]),
		standing(["prepared", 2]),
		standing(["prepared", 9], ["withdrawn", 1]),
	];
	test("every level adds up to the one above it", () => {
		const tree = funnelOf(all, 28);
		const counts = Object.fromEntries(
			flat(tree).map(({ branch }) => [branch.id, branch.count]),
		);
		assert.deepEqual(counts, {
			all: 12,
			sent: 10,
			interview: 4,
			offer: 1,
			"interview-open": 1,
			"interview-refused": 1,
			"interview-silent": 1,
			talking: 1,
			quiet: 3,
			waiting: 1,
			silent: 2,
			refused: 1,
			over: 1,
			"to-send": 1,
			never: 1,
		});
		assert.deepEqual(drawingProblems(tree), []);
	});
	test("the drawing holds with one application, and with one branch that takes all", () => {
		for (const list of [
			all.slice(0, 1),
			all.slice(3, 4),
			[...all, ...Array.from({ length: 400 }, () => standing(["sent", 90]))],
			Array.from({ length: 60 }, () => standing(["sent", 9])),
		])
			assert.deepEqual(drawingProblems(funnelOf(list, 28)), []);
		assert.deepEqual(layout(funnelOf([], 28)).ribbons, []);
	});

	const application = (
		source: string | null,
		pay: Application["pay"],
		...list: [StepKind, number][]
	): Application => ({
		id: String(Math.random()),
		companyId: "c",
		company: "Northwind",
		offerId: null,
		title: "Designer",
		url: null,
		place: null,
		source,
		pay,
		note: null,
		waitingFor: null,
		waitingUntil: null,
		day: ago(list[0]?.[1] ?? 0),
		steps: steps(...list).map((s, i) => ({
			...s,
			id: String(i),
			proof: null,
			note: null,
			calledOff: false,
		})),
		standing: standing(...list),
	});
	const pay = (max: number, currency = "EUR") => ({ min: null, max, currency });

	test("a pay by the hour is drawn for a year only with the hours that the offer writes", () => {
		const hour = { ...pay(20), min: 18, per: "hour" as const };
		const { pay: drawn } = insightsOf(
			[
				application("Job site", hour, ["sent", 1]),
				application("Job site", { ...hour, hours: 40 }, ["sent", 1]),
				application("Job site", { ...pay(4000), per: "month" }, ["sent", 1]),
			],
			[],
			{
				today: TODAY,
				weekStartsOn: 1,
				currency: "EUR",
				search: { silenceDays: 28, payFloor: 45_000 },
			},
		);
		assert.deepEqual(
			drawn.known.map((p) => [p.pay.max, p.year.max, p.under]),
			[
				[4000, 48_000, false],
				[20, 41_600, true],
			],
		);
		assert.deepEqual([drawn.noYear, drawn.unknown], [1, 0]);
	});

	test("sources, weeks and pay count what was sent, against their own floor", () => {
		const i = insightsOf(
			[
				application("Job site", pay(40_000), ["sent", 1]),
				application("Job site", pay(50_000), ["sent", 8]),
				application(
					"Someone I know",
					pay(60_000, "USD"),
					["sent", 16],
					["interview", 9],
					["refused", 2],
				),
				application("Job site", null, ["prepared", 1]),
			],
			["Too far", "Pays too little", "Too far"],
			{
				today: TODAY,
				weekStartsOn: 1,
				currency: "EUR",
				search: { silenceDays: 28, payFloor: 45_000 },
			},
		);
		assert.deepEqual(i.sources, [
			{ source: "Job site", sent: 2, interviews: 0, offers: 0 },
			{ source: "Someone I know", sent: 1, interviews: 1, offers: 0 },
		]);
		assert.equal(i.weeks.length, 12);
		assert.deepEqual(
			i.weeks.slice(-3).map((w) => [w.start, w.sent, w.interviews]),
			[
				["2026-06-01", 1, 0],
				["2026-06-08", 1, 1],
				["2026-06-15", 1, 0],
			],
		);
		assert.deepEqual(
			i.months.map((m) => m.start.slice(0, 7)),
			["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"],
		);
		assert.deepEqual(
			i.pay.known.map((p) => [p.pay.max, p.under]),
			[
				[50_000, false],
				[40_000, true],
			],
		);
		assert.deepEqual([i.pay.unknown, i.pay.otherCurrency], [0, 1]);
		assert.equal(i.answersIn, null, "one answer is no median");
		assert.equal(i.lastInterviews[0]?.source, "Someone I know");
		assert.deepEqual(i.refusals[0], { why: "Too far", count: 2 });
	});
	test("an interview written twice counts once, and one that was called off does not count", () => {
		const met = application(
			"Job site",
			null,
			["sent", 30],
			["interview", 9],
			["interview", 9],
			["interview", 2],
		);
		const off = met.steps.map((s, i) => ({ ...s, calledOff: i === 3 }));
		const count = (a: Application) =>
			insightsOf([a], [], {
				today: TODAY,
				weekStartsOn: 1,
				currency: "EUR",
				search: { silenceDays: 28, payFloor: null },
			}).weeks.reduce((sum, w) => sum + w.interviews, 0);
		assert.equal(count(met), 2);
		assert.equal(count({ ...met, steps: off }), 1);
	});
});

describe("what a text must not leave with", () => {
	const rests = (says: string, confirmed = true): Claim => ({
		id: says,
		says,
		fact: { id: "f", title: says, confirmed },
	});
	const text = (
		words: string,
		more: Partial<CheckedText> = {},
	): CheckedText => ({
		words,
		question: null,
		maxChars: null,
		company: "Northwind",
		writtenBy: "person",
		claims: [],
		...more,
	});
	const around = {
		companies: ["Northwind Ltd", "Blue Harbour", "Linear", "Oakline"].map(
			wanted,
		),
		sent: sentencesSent([
			{
				company: "Oakline",
				words:
					"Hello. I would like to work where people say what went wrong and why.",
			},
			{
				company: "Northwind Ltd",
				words: "I read what you wrote about the winter of the big storm.",
			},
		]),
		never: ["passionate", "!"],
	};
	const kinds = (t: CheckedText) => checksOf(t, around).map((c) => c.kind);

	test("nothing to say of a text that holds", () => {
		assert.deepEqual(
			checksOf(
				text("In 2 years I took nine shops from 6 screens to 2.", {
					claims: [rests("2 years, nine shops, from 6 screens to 2")],
				}),
				around,
			),
			[],
		);
	});
	test("a fact on nothing, a fact they did not confirm, a figure nobody stated", () => {
		assert.deepEqual(
			kinds(
				text("I led 3 people and saved 1,200 hours.", {
					claims: [
						{ id: "1", says: "Led 3 people", fact: null },
						rests("Saved hours", false),
					],
				}),
			),
			["fact", "fact", "number"],
		);
		assert.deepEqual(figuresOf("1,200 or 1.200 or 1 200, 3.5 and 3,5"), [
			"1200",
			"3.5",
		]);
	});
	test("a line that says more than its fact, and a text that lists none", () => {
		const claim = (says: string, title: string, more?: string) => [
			{ says, fact: { title, confirmed: true, more } },
		];
		const [check, ...rest] = checksOf(
			text("Raised sales by 400%.", {
				claims: claim("Raised sales by 400%", "Raised sales by 40%"),
			}),
			around,
		);
		assert.deepEqual([check?.kind, rest], ["fact", []]);
		assert.match(check?.says ?? "", /does not say 400/);
		assert.deepEqual(
			kinds(
				text("Raised sales by 40%.", {
					claims: claim("Raised sales by 40%", "Sales", "They rose by 40%."),
				}),
			),
			[],
			"the story says it",
		);
		const fluent = "I speak fluent Japanese.";
		assert.deepEqual(kinds(text(fluent, { writtenBy: "assistant" })), ["fact"]);
		assert.deepEqual(kinds(text(fluent)), [], "they know what they wrote");
	});
	test("over the limit, and something still to fill in", () => {
		assert.deepEqual(kinds(text("abcdef", { maxChars: 5 })), ["limit"]);
		for (const hole of [
			"I can start on [date].",
			"Dear {{name}},",
			"Dear <name>,",
			"I have XX years",
			"TODO",
		])
			assert.ok(kinds(text(hole)).includes("placeholder"), hole);
	});
	test("a word of another language is no hole", () => {
		assert.deepEqual(kinds(text("Me gusta todo lo que hacen.")), []);
	});
	test("another company by its name, not a word that looks like one", () => {
		assert.deepEqual(
			kinds(text("I want to join Northwind.", { company: "Oakline" })),
			["company"],
			"without the Ltd they are followed under",
		);
		assert.deepEqual(kinds(text("I admire Blue Harbour.")), ["company"]);
		assert.deepEqual(kinds(text("The path was not linear.")), []);
		assert.deepEqual(kinds(text("I admire Northwind.")), []);
		assert.deepEqual(
			kinds(
				text("At Oakline I drew forms.", {
					claims: [rests("Drew forms at Oakline")],
				}),
			),
			[],
			"where they worked",
		);
	});
	test("a sentence another company received, not one this company did", () => {
		const [check] = checksOf(
			text(
				"I would like to work where people say what went wrong, and why. Bye.",
			),
			around,
		);
		assert.equal(check?.kind, "reused");
		assert.match(check?.says ?? "", /^Oakline /);
		assert.deepEqual(
			kinds(text("I read what you wrote about the winter of the big storm.")),
			[],
		);
	});
	test("the words and the signs they never want", () => {
		assert.deepEqual(kinds(text("Passionate about forms!")), [
			"never",
			"never",
		]);
		assert.deepEqual(kinds(text("My passion is forms.")), []);
	});
});

test("the difference keeps every word, and says which moved", () => {
	const before = "I am very happy to write to you today.";
	const after = "I write to you today, briefly.";
	const runs = wordDiff(before, after);
	const side = (not: string) =>
		runs
			.filter((r) => r.op !== not)
			.map((r) => r.text)
			.join("");
	assert.equal(side("new"), before);
	assert.equal(side("gone"), after);
	assert.ok(runs.some((r) => r.op === "gone" && r.text.includes("happy")));
	assert.deepEqual(wordDiff("same", "same"), [{ op: "same", text: "same" }]);
	const long = "A sentence that is long enough. ".repeat(1200);
	assert.ok(wordDiff(long, `${long}End.`).some((r) => r.op === "new"));
});

test("names are compared without what does not change them", () => {
	assert.equal(nameKey("Northwind Ltd."), nameKey("NORTHWIND"));
	assert.equal(nameKey("Harrow & Finch"), nameKey("Harrow and Finch"));
	assert.equal(nameKey("Café Méo"), "cafe meo");
	assert.equal(nameKey("Nestlé S.A."), nameKey("Nestle"));
	assert.notEqual(nameKey("Blue Harbour"), nameKey("Blue Haven"));
	assert.equal(nameKey("The Company"), "the");
	assert.ok(hasWords("We are at Port Calder, by the sea", "port calder"));
	assert.ok(!hasWords("Reports", "port"));
});

test("a company that may be one of theirs, for a question and never for a decision", () => {
	for (const [a, b] of [
		["Nestle", "Nestlé S.A."],
		["Northwind", "Northwind France"],
		["Northwind Group Ltd", "NORTHWIND UK"],
		["North Wind", "Northwind"],
		["Northwind", "Northwind Studio"],
	])
		assert.ok(maybeSame(a, b), `${a}, ${b}`);
	for (const [a, b] of [
		["Air France", "Air Canada"],
		["Bank of France", "France Travel"],
		["Blue Harbour", "Blue Haven"],
		["Oak", "Oakline"],
	])
		assert.ok(!maybeSame(a, b), `${a}, ${b}`);
});

test("an amount is what was typed, whatever its marks", () => {
	const read: [string, number | null][] = [
		["45000", 45_000],
		["45000.00", 45_000],
		["45 000", 45_000],
		["45\u202f000,00 €", 45_000],
		["£45,000.50", 45_001],
		["45.000,50", 45_001],
		["45'000", 45_000],
		["1 200,5", 1201],
		["12,00,000", 1_200_000],
		["45k", 45_000],
		["45.5k", 45_500],
		["45,5 k", 45_500],
		["90,000,000", 90_000_000],
		["", null],
	];
	for (const [typed, amount] of read)
		assert.equal(amountOf(typed), amount, typed);
	for (const typed of [
		"45.000.50",
		"4,5000",
		"about 45",
		"45-50",
		"-3",
		"1e9k",
	])
		assert.ok(Number.isNaN(amountOf(typed)), typed);
});

describe("careers links", () => {
	const link = (url: string) => {
		const board = boardOf(url);
		return board && writeBoard(board);
	};
	test("the boards that programs may read", () => {
		const known: Record<string, string> = {
			"https://boards.greenhouse.io/northwind": "greenhouse:northwind",
			"https://job-boards.greenhouse.io/northwind/jobs/12":
				"greenhouse:northwind",
			"https://boards.greenhouse.io/embed/job_board?for=northwind":
				"greenhouse:northwind",
			"https://jobs.lever.co/northwind/1b2c": "lever:northwind",
			"https://jobs.eu.lever.co/northwind": "lever-eu:northwind",
			"https://jobs.ashbyhq.com/North%20wind.co": "null",
			"https://jobs.ashbyhq.com/northwind.co": "ashby:northwind.co",
			"https://apply.workable.com/northwind/j/12": "workable:northwind",
			"https://northwind.workable.com": "workable:northwind",
			"https://northwind.teamtailor.com/jobs":
				"teamtailor:northwind.teamtailor.com",
			"https://careers.northwind.example/jobs.rss":
				"teamtailor:careers.northwind.example",
		};
		for (const [url, board] of Object.entries(known))
			assert.equal(String(link(url)), board, url);
	});
	test("nothing else, and nothing that could lead elsewhere", () => {
		for (const url of [
			"https://careers.smartrecruiters.com/northwind",
			"https://northwind.recruitee.com",
			"https://careers.northwind.example/jobs",
			"https://help.workable.com/x",
			"https://support.teamtailor.com/en",
			"https://localhost/jobs.rss",
			"https://127.0.0.1/jobs.rss",
			"https://boards.greenhouse.io/",
			"https://jobs.lever.co/..%2F..%2Fadmin",
			"javascript:alert(1)",
			"nothing",
		])
			assert.equal(link(url), null, url);
		assert.equal(readBoard("greenhouse:a/b"), null);
		assert.equal(readBoard("elsewhere:a"), null);
		assert.equal(readBoard("teamtailor:127.0.0.1"), null);
		assert.deepEqual(readBoard("lever:northwind"), {
			kind: "lever",
			name: "northwind",
		});
	});
	test("a company from an answer of setup", () => {
		assert.deepEqual(companyFrom("Blue Harbour: https://jobs.lever.co/blue"), {
			name: "Blue Harbour",
			careersUrl: "https://jobs.lever.co/blue",
		});
		assert.deepEqual(companyFrom("https://jobs.lever.co/blue-harbour"), {
			name: "Blue Harbour",
			careersUrl: "https://jobs.lever.co/blue-harbour",
		});
		assert.deepEqual(companyFrom("Blue Harbour"), {
			name: "Blue Harbour",
			careersUrl: null,
		});
		assert.equal(companyFrom("  "), null);
		assert.equal(
			nameFromLink("https://careers.oakline.example/jobs"),
			"Oakline",
		);
	});
});
