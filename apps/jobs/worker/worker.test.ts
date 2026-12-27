// The parsers on small invented answers in the shape that each documentation shows, the rules, and a whole
// look on a network that is not there. No test reads a real board.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import type { CollectContext } from "@lifewright/app/worker";

import { BOARD_KINDS } from "#/jobs/engine/boards";

import { type Posting, READERS, textOf, written } from "./boards";
import { collect } from "./collect";
import { inReach, mayBeTheWork, type Rules, whyNot } from "./rules";

const GREENHOUSE = JSON.stringify({
	jobs: [
		{
			id: 4821,
			title: "Product Designer",
			updated_at: "2026-11-20T10:00:00-05:00",
			location: { name: "Eastmere" },
			absolute_url: "https://boards.greenhouse.io/northwind/jobs/4821",
			content:
				"&lt;p&gt;Draw &amp;amp; test.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Listen&lt;/li&gt;&lt;li&gt;Write&lt;/li&gt;&lt;/ul&gt;",
			offices: [{ id: 1, name: "North", location: "Eastmere, Norland" }],
		},
		{
			id: 4822,
			title: "Accountant",
			updated_at: "2026-11-21T10:00:00-05:00",
			location: { name: "Eastmere" },
			absolute_url: "https://boards.greenhouse.io/northwind/jobs/4822",
			content: "",
		},
	],
	meta: { total: 2 },
});
const posting = (n: number) => ({
	id: `a-${n}`,
	text: "Service Designer",
	hostedUrl: `https://jobs.lever.co/harbour/a-${n}`,
	createdAt: 1_795_000_000_000,
	country: "GB",
	categories: {
		location: "Port Calder",
		allLocations: ["Port Calder", "Eastmere"],
	},
	workplaceType: "hybrid",
	descriptionPlain: "The work.",
	lists: [{ text: "You will", content: "<li>Listen</li><li>Draw</li>" }],
	additionalPlain: "And the rest.",
	salaryRange: {
		currency: "GBP",
		interval: "per-month-salary",
		min: 3000,
		max: 4000,
	},
});
const ASHBY = JSON.stringify({
	apiVersion: "1",
	jobs: [
		{
			title: "Product Designer",
			location: "Remote, Norland",
			secondaryLocations: [
				{ location: "Eastmere", address: { addressCountry: "Norland" } },
			],
			isListed: true,
			isRemote: true,
			workplaceType: "Remote",
			descriptionPlain: "Two engineers and you.",
			publishedAt: "2026-11-30T16:21:55.393+00:00",
			address: { postalAddress: { addressCountry: "Norland" } },
			jobUrl: "https://jobs.ashbyhq.com/kestrel/145ff46b?x=1",
			compensation: {
				summaryComponents: [
					{ compensationType: "EquityPercentage", interval: "NONE" },
					{
						compensationType: "Salary",
						interval: "1 YEAR",
						currencyCode: "GBP",
						minValue: 50_000,
						maxValue: 61_000,
					},
				],
			},
		},
		{
			title: "Not for the page",
			isListed: false,
			jobUrl: "https://jobs.ashbyhq.com/kestrel/hidden",
		},
	],
});
const WORKABLE = JSON.stringify({
	name: "Sablecross",
	description: null,
	jobs: [
		{
			title: "Designer",
			shortcode: "AB12CD",
			country: "Norland",
			state: "",
			city: "Eastmere",
			telecommuting: false,
			published_on: "2026-11-12",
			created_at: "2026-11-10",
			url: "https://apply.workable.com/j/AB12CD",
			workplace_type: "on_site",
			description: "<p>Draw.</p>",
		},
	],
});
const TEAMTAILOR = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:tt="https://teamtailor.com/locations"><channel><title>Jobs</title>
<item><title>Designer &amp; writer</title>
<description><![CDATA[<p>Draw.</p><p>Write.</p>]]></description>
<pubDate>Mon, 30 Nov 2026 09:00:00 +0100</pubDate>
<link>https://jobs.oakline.example/jobs/77-designer</link>
<remoteStatus>hybrid</remoteStatus>
<guid>77aa</guid>
<tt:locations><tt:location><tt:name>Main</tt:name><tt:city>Eastmere</tt:city><tt:country>Norland</tt:country></tt:location></tt:locations>
</item></channel></rss>`;

test("each board is read into one shape", () => {
	const [job] = READERS.greenhouse.read(GREENHOUSE);
	assert.deepEqual(job, {
		id: "4821",
		title: "Product Designer",
		url: "https://boards.greenhouse.io/northwind/jobs/4821",
		place: "Eastmere, Norland",
		remote: null,
		pay: null,
		postedOn: "2026-11-20",
		text: "Draw & test.\n\n- Listen\n- Write",
	});

	const [lever] = READERS.lever.read(JSON.stringify([posting(1)]));
	assert.equal(lever.place, "Port Calder, Eastmere, United Kingdom");
	assert.equal(lever.remote, "hybrid");
	assert.deepEqual(lever.pay, {
		min: 3000,
		max: 4000,
		currency: "GBP",
		per: "month",
	});
	assert.equal(
		lever.text,
		"The work.\n\nYou will\n- Listen\n- Draw\n\nAnd the rest.",
	);

	const ashby = READERS.ashby.read(ASHBY);
	assert.equal(ashby.length, 1, "what the page does not list is not read");
	assert.equal(ashby[0].id, "145ff46b");
	assert.equal(ashby[0].remote, "remote");
	assert.deepEqual(ashby[0].pay, { min: 50_000, max: 61_000, currency: "GBP" });

	const [workable] = READERS.workable.read(WORKABLE);
	assert.equal(workable.place, "Eastmere, Norland");
	assert.equal(workable.remote, "on_site");

	const [teamtailor] = READERS.teamtailor.read(TEAMTAILOR);
	assert.deepEqual(teamtailor, {
		id: "77aa",
		title: "Designer & writer",
		url: "https://jobs.oakline.example/jobs/77-designer",
		place: "Eastmere, Norland",
		remote: "hybrid",
		pay: null,
		postedOn: "2026-11-30",
		text: "Draw.\n\nWrite.",
	});
	assert.deepEqual(
		READERS.teamtailor.read("<rss><channel></channel></rss>"),
		[],
		"a company that hires nobody is not a broken board",
	);
});

/** A page as Greenhouse gives it, with its signs written as entities. */
const greenhousePage = (content: string, more: object = {}) =>
	READERS.greenhouse.read(
		JSON.stringify({
			jobs: [
				{
					...JSON.parse(GREENHOUSE).jobs[1],
					content: content
						.replaceAll("&", "&amp;")
						.replaceAll("<", "&lt;")
						.replaceAll(">", "&gt;")
						.replaceAll('"', "&quot;"),
					...more,
				},
			],
		}),
	)[0];

test("the pay of a Greenhouse page is read when it is for a year", () => {
	const range = (title: string, from: string, to: string) =>
		`<div class="pay-input"><div class="title">${title}</div><div class="pay-range"><span>$${from}</span><span class="divider">&mdash;</span><span>$${to} USD</span></div></div>`;
	const page = (...ranges: string[]) =>
		greenhousePage(
			`<p>The work.</p><div class="content-pay-transparency">${ranges.join("")}</div>`,
		);
	const { pay, text } = page(
		range("Annual Base Salary Range:", "81,000", "95,500"),
		range("North Salary Range", "70,000", "90,000"),
	);
	assert.deepEqual(pay, { min: 70_000, max: 95_500, currency: "USD" });
	assert.match(text, /\$81,000—\$95,500 USD/);
	assert.deepEqual(page(range("Hourly Base Pay Range:", "30", "40.50")).pay, {
		min: 30,
		max: 40.5,
		currency: "USD",
		per: "hour",
	});
	assert.equal(page(range("Internship", "70,500", "70,500")).pay, null);
});

test("a place is said once, and a country by its name", () => {
	const place = (name: string, ...offices: (string | null)[]) =>
		greenhousePage("", {
			location: { name },
			offices: offices.map((o) => ({ name: "Norland", location: o })),
		}).place;
	assert.equal(place("Remote, Norland", null), "Remote, Norland");
	assert.equal(
		place("Eastmere, North", "Eastmere, UK"),
		"Eastmere, North, United Kingdom",
	);
	assert.equal(place("Eastmere, Eastmere", "Eastmere"), "Eastmere");
	assert.equal(
		place("Eastmere, Norland", "Port Calder, Norland"),
		"Eastmere, Norland, Port Calder, Norland",
	);
	const [job] = JSON.parse(WORKABLE).jobs;
	const at = (city: string, hidden = false) => ({
		city,
		region: null,
		country: "Norland",
		countryCode: "NO",
		hidden,
	});
	job.locations = [at("Eastmere"), at("Port Calder"), at("Kept Quiet", true)];
	assert.equal(
		READERS.workable.read(JSON.stringify({ jobs: [job] }))[0].place,
		"Eastmere, Norland, Port Calder, Norland",
	);
});

test("an answer in another shape is a failure, never an empty list", () => {
	for (const kind of BOARD_KINDS)
		for (const answer of ["<html>Hello</html>", "{}", '{"jobs":[{"a":1}]}'])
			assert.throws(
				() => READERS[kind].read(answer),
				Error,
				`${kind} ${answer}`,
			);
});

test("words and pay out of a page", () => {
	assert.equal(
		textOf(
			"<h2>Work</h2><script>x()</script>one<br>two&nbsp;&#8217;&#x41;&#0;",
		),
		"Work\n\none\ntwo ’A",
	);
	assert.equal(
		textOf(
			"<p>You will</p><ul>\n<li>\n<p>Listen</p>\n</li><li><p>Draw:</p><ul><li><p>by hand</p></li></ul></li></ul><p>The end</p>",
		),
		"You will\n\n- Listen\n- Draw:\n- by hand\n\nThe end",
		"the dash of a point stays with its words",
	);
	// as it is written: the hour stays an hour, with its cents
	assert.deepEqual(written(20.5, 30, "GBP", "per-hour-wage"), {
		min: 20.5,
		max: 30,
		currency: "GBP",
		per: "hour",
	});
	assert.equal(written(20, 30, null, "1 YEAR"), null);
	assert.equal(written(20, 30, "GBP", "one-time"), null);
	assert.deepEqual(written(null, 1000, "EUR", "1 MONTH"), {
		min: null,
		max: 1000,
		currency: "EUR",
		per: "month",
	});
	assert.equal(written(500, 600, "EUR", "bi-week-salary")?.max, 15_600);
});

const RULES: Rules = {
	work: ["Senior product designer", "design manager"],
	places: ["Eastmere", "Norland"],
	remote: "possible",
	payFloor: 45_000,
	currency: "GBP",
};
const offer = (o: Partial<Posting> = {}): Posting => ({
	id: "1",
	title: "Designer",
	url: "https://jobs.example/1",
	place: "Eastmere",
	remote: null,
	pay: null,
	postedOn: null,
	text: "",
	...o,
});

test("the rules leave out only what is sure", () => {
	assert.ok(mayBeTheWork("Lead Designer, Payments", RULES.work));
	assert.ok(
		!mayBeTheWork("Senior Accountant", RULES.work),
		"senior is no work",
	);
	assert.ok(mayBeTheWork("Anything", []));
	assert.ok(mayBeTheWork("Office Manager", ["Manager"]), "all they said");

	assert.equal(whyNot(offer(), RULES), null);
	assert.equal(whyNot(offer({ title: "Cook" }), RULES), "another kind of work");
	assert.equal(
		whyNot(offer({ place: "Southport" }), RULES),
		null,
		"nothing here knows where it is: the judge does",
	);
	assert.equal(whyNot(offer({ place: null }), RULES), null, "not said");
	assert.equal(whyNot(offer({ place: "Remote" }), RULES), null);
	const pay = (max: number, currency = "GBP") => ({ min: null, max, currency });
	assert.equal(whyNot(offer({ pay: pay(44_000) }), RULES), "pays too little");
	assert.equal(whyNot(offer({ pay: pay(45_000) }), RULES), null);
	assert.equal(whyNot(offer({ pay: pay(44_000, "EUR") }), RULES), null);
	// 20 an hour is under the floor for 37.5 hours a week, and nobody can say it without them
	const hour = { ...pay(20), per: "hour" as const };
	assert.equal(whyNot(offer({ pay: hour }), RULES), null);
	assert.equal(
		whyNot(offer({ pay: { ...hour, hours: 37.5 } }), RULES),
		"pays too little",
	);
	assert.equal(
		whyNot(offer({ pay: { ...pay(200), per: "day" } }), RULES),
		null,
	);

	const only: Rules = { ...RULES, remote: "only" };
	assert.ok(!inReach(offer({ remote: "hybrid" }), only));
	assert.ok(!inReach(offer(), only));
	assert.ok(inReach(offer({ text: "You may work from home." }), only));
	const no: Rules = { ...RULES, remote: "no" };
	assert.ok(!inReach(offer({ remote: "remote", place: null }), no));
	assert.ok(inReach(offer({ remote: "remote" }), no), "in one of their places");
});

test("the words of one trade are the same work, two trades that begin alike are not", () => {
	const same: [string, string][] = [
		["Accountant", "Accounting Manager"],
		["nurse", "Nursing Lead"],
		["cook", "Line cooks"],
		["teacher", "Teaching Fellow"],
		["Data analyst", "Analytics Lead"],
		["développeur", "Software Developer"],
		["vet", "Vets wanted"],
		["planner", "Planning Officer"],
		["cuisinier", "Second de cuisine"],
		["librarian", "Library Assistant"],
		["accountant", "Accounts Assistant"],
	];
	for (const [work, title] of same)
		assert.ok(mayBeTheWork(title, [work]), title);
	const others: [string, string][] = [
		["support", "Supply Planner"],
		["content editor", "Contract Lawyer"],
		["cook", "Cookie Policy Lawyer"],
		["accountant", "Account Executive"],
	];
	for (const [work, title] of others)
		assert.ok(!mayBeTheWork(title, [work]), title);
});

// ---- a whole look, on a network that is not there ----

const real = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = real;
});

const look = (
	companies: { id: string; name: string; board: string; has?: string[] }[],
	answers: Record<string, unknown> = {},
	quiet: string[] = [],
) =>
	collect({
		answers: {
			work: ["product designer"],
			places: ["Eastmere"],
			remote: "possible",
			payFloor: null,
			...answers,
		} as CollectContext["answers"],
		given: { companies: companies.map((c) => ({ has: [], ...c })), quiet },
		subject: { currency: "GBP" } as CollectContext["subject"],
		requests: [],
		known: () => new Set(),
		log: () => {},
		signal: new AbortController().signal,
	});

test("a look reads each board once, slowly, and says what did not answer", async () => {
	const asked: { url: string; at: number }[] = [];
	globalThis.fetch = (async (url: string) => {
		asked.push({ url, at: Date.now() });
		if (url.includes("/northwind/")) return new Response(GREENHOUSE);
		if (url.includes("/closed/"))
			return new Response("secret", { status: 429 });
		if (url.includes("kestrel")) return new Response("{}");
		throw new TypeError("no network in a test");
	}) as typeof fetch;
	const given = await look([
		{ id: "c1", name: "Northwind", board: "greenhouse:northwind" },
		{ id: "c2", name: "Closed", board: "greenhouse:closed" },
		{ id: "c3", name: "Third", board: "greenhouse:third" },
		{ id: "c4", name: "Kestrel", board: "ashby:kestrel" },
	]);
	assert.deepEqual(
		given.sources.map((s) => [s.name, s.ok, s.found]),
		[
			["Northwind", true, 2],
			["Closed", false, 0],
			["Third", false, 0],
			["Kestrel", false, 0],
		],
	);
	assert.match(given.sources[1].problem ?? "", /429/);
	assert.ok(!given.sources[1].problem?.includes("secret"));
	assert.match(given.sources[2].problem ?? "", /Not asked: Greenhouse/);
	assert.match(given.sources[3].problem ?? "", /shape/);
	assert.equal(asked.length, 3, "a board that says stop is left alone");
	assert.ok(asked[1].at - asked[0].at >= 1400);
	assert.deepEqual(given.leftOut, { "another kind of work": 1 });
	assert.equal(given.items.length, 1);
	assert.equal(given.items[0].id, "greenhouse:northwind:4821");
	assert.equal(given.items[0].companyId, "c1");
});

test("what the app has comes again with its newer facts, and what is gone or does not fit is said", async () => {
	globalThis.fetch = (async () => new Response(GREENHOUSE)) as typeof fetch;
	const at = "greenhouse:northwind";
	const one = {
		id: "c1",
		name: "Northwind",
		board: at,
		has: [`${at}:4821`, `${at}:4822`, `${at}:99`],
	};
	const given = await look([one]);
	assert.deepEqual(
		given.items.map((i) => i.id),
		[`${at}:4821`],
	);
	assert.deepEqual(given.back, {
		gone: [`${at}:99`],
		out: [`${at}:4822`],
		titles: [
			{
				companyId: "c1",
				title: "Accountant",
				url: "https://boards.greenhouse.io/northwind/jobs/4822",
				why: "another kind of work",
			},
		],
	});
	const hidden = await look([one], {}, ["NORTHWIND Ltd"]);
	assert.equal(hidden.items.length, 0, "a company that must not know");
	assert.deepEqual(hidden.back, { gone: [], out: [], titles: [] });
});

test("their job title in a place of theirs is read first, and an offer shown twice once", async () => {
	const jobs = [
		["Paris", "Product Manager"],
		["Remote, Norland", "Product Manager"],
		["Lyon, France", "Product Manager"],
		["Paris", "Senior Product Designer"],
		["Lyon, France", "Product Designer "],
		["Lyon, France", "Product Designer "],
	].map(([name, title], i) => ({
		...JSON.parse(GREENHOUSE).jobs[0],
		id: Math.min(i, 4),
		offices: [],
		location: { name },
		title,
	}));
	globalThis.fetch = (async () =>
		new Response(JSON.stringify({ jobs }))) as typeof fetch;
	const given = await look(
		[{ id: "c", name: "Northwind", board: "greenhouse:northwind" }],
		{ places: ["France"] },
	);
	assert.deepEqual(
		given.items.map((i) => [i.title, i.place].join(", ")),
		[
			"Product Designer, Lyon, France",
			"Product Manager, Lyon, France",
			"Senior Product Designer, Paris",
			"Product Manager, Remote, Norland",
			"Product Manager, Paris",
		],
	);
});

test("a long offer keeps its end, and says what was cut", async () => {
	const job = { ...JSON.parse(GREENHOUSE).jobs[0] };
	job.content = `Start. ${"word ".repeat(6000)} The pay is 30,000.`;
	globalThis.fetch = (async () =>
		new Response(JSON.stringify({ jobs: [job] }))) as typeof fetch;
	const [item] = (
		await look([{ id: "c", name: "Northwind", board: "greenhouse:northwind" }])
	).items;
	const text = String(item.text);
	assert.ok(text.length <= 20_000);
	assert.match(text, /^Start\..*characters are cut here.*30,000\.$/s);
});

test("a full page has a next one", async () => {
	const asked: string[] = [];
	globalThis.fetch = (async (url: string) => {
		asked.push(url);
		const from = asked.length === 1 ? 100 : 3;
		return new Response(
			JSON.stringify(
				Array.from({ length: from }, (_, i) =>
					posting(asked.length * 1000 + i),
				),
			),
		);
	}) as typeof fetch;
	const given = await look([
		{ id: "c", name: "Harbour", board: "lever:harbour" },
	]);
	assert.equal(given.sources[0].found, 103);
	assert.equal(asked.length, 2);
	assert.match(asked[1], /skip=100&limit=100/);
});

test("a board that goes on after the last page read says nothing of what is gone", async () => {
	let page = 0;
	globalThis.fetch = (async () => {
		page++;
		return new Response(
			JSON.stringify(
				Array.from({ length: 100 }, (_, i) => posting(page * 1000 + i)),
			),
		);
	}) as typeof fetch;
	const given = await look([
		{
			id: "c",
			name: "Harbour",
			board: "lever:harbour",
			has: ["lever:harbour:a-9"],
		},
	]);
	assert.equal(given.sources[0].found, 500);
	assert.deepEqual((given.back as { gone: string[] }).gone, []);
});

test("without a company to follow it says so", async () => {
	await assert.rejects(look([]), /You follow no company/);
});
