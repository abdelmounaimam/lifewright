// A search that nobody made: an invented designer, invented companies and towns, invented figures. The
// tests of whole screens and the pictures use it (fill.ts), the app never does.

import { addDays } from "@lifewright/app/dates";
import type { Run } from "@lifewright/app/worker";

import type { Back, FoundOffer, NewStep, StepKind } from "#/jobs/contract";
import { computer } from "#/server/computer.server";
import { jobsOf, type Me } from "#/server/jobs.server";

type Past = {
	company: string;
	title: string;
	source: string | null;
	/** the top of its pay, in thousands */
	pay?: number;
	place?: string;
	/** each step, so many days ago */
	steps: [StepKind, number, string?][];
};

const PAST: Past[] = [
	{
		company: "Northwind Studio",
		title: "Senior Product Designer",
		source: "Someone I know",
		pay: 58,
		place: "Eastmere",
		steps: [
			["sent", 19],
			["answered", 15],
			["interview", 8, "Forty minutes with the head of design."],
		],
	},
	{
		company: "Blue Harbour",
		title: "Product Designer, Payments",
		source: "Company page",
		pay: 54,
		place: "From home",
		steps: [
			["sent", 31],
			["interview", 24],
			["interview", 17, "The exercise, shown to three people."],
			["offer", 4, "Written, open for ten days."],
		],
	},
	{
		company: "Quillstone",
		title: "Product Designer",
		source: "Company page",
		pay: 47,
		steps: [
			["sent", 44],
			["interview", 36],
			["refused", 30, "They took someone who knew their trade."],
		],
	},
	{
		company: "Fernway",
		title: "Design Lead",
		source: "Recruiter",
		pay: 62,
		steps: [
			["sent", 52],
			["interview", 45],
		],
	},
	{
		company: "Oakline",
		title: "Product Designer",
		source: "Job site",
		pay: 41,
		steps: [
			["sent", 60],
			["refused", 58],
		],
	},
	{
		company: "Tidewell",
		title: "UX Designer",
		source: "Job site",
		pay: 39,
		steps: [["sent", 57]],
	},
	{
		company: "Marrowby",
		title: "Product Designer",
		source: "Job site",
		steps: [["sent", 50]],
	},
	{
		company: "Halden and Pike",
		title: "Interaction Designer",
		source: "Job site",
		pay: 44,
		steps: [["sent", 41]],
	},
	{
		company: "Lumenfold",
		title: "Senior Designer",
		source: "Job site",
		steps: [
			["sent", 38],
			["refused", 33],
		],
	},
	{
		company: "Copperleaf",
		title: "Product Designer, Growth",
		source: "Company page",
		pay: 52,
		steps: [["sent", 12]],
	},
	{
		company: "Sablecross",
		title: "Product Designer",
		source: "Company page",
		pay: 49,
		steps: [["sent", 6]],
	},
	{
		company: "Brightwater Labs",
		title: "Service Designer",
		source: "Someone I know",
		pay: 50,
		steps: [
			["sent", 26],
			["closed", 20, "They stopped hiring for it."],
		],
	},
	{
		company: "Ashgrove Press",
		title: "Designer",
		source: "Job site",
		steps: [
			["prepared", 21],
			["withdrawn", 18, "Four days a week on site."],
		],
	},
	{
		company: "Pennant",
		title: "Senior Product Designer",
		source: "Company page",
		pay: 56,
		place: "Port Calder",
		steps: [["prepared", 1]],
	},
];

const OFFER_TEXT = (company: string, what: string) => `About ${company}

${what} We are forty people, half of us work from home, and we meet twice a month.

What you will do

You take a problem from the first conversation with the people who have it to the screen they use. You work with two engineers and a researcher. You decide what is worth building, and you say so in writing.

What we look for

Someone who has shipped a product that people use every day, who can show one decision that went wrong and what came of it, and who writes clearly.

How it goes

One conversation, one piece of paid work of half a day, one meeting with the team. You have an answer within a week of each.`;

type Found = Pick<
	FoundOffer,
	"company" | "title" | "place" | "remote" | "pay"
> & { ago: number; why: string; what: string };

const FOUND: readonly Found[] = [
	{
		company: "Willowmark",
		title: "Senior Product Designer",
		place: "Eastmere, or from home",
		remote: "hybrid",
		pay: { min: 52_000, max: 60_000, currency: "GBP" },
		ago: 1,
		why: "A product role with research and writing, from home three days a week, and its pay is above the floor.",
		what: "We make the software that small libraries run on.",
	},
	{
		company: "Willowmark",
		title: "Product Designer, Mobile",
		place: "Eastmere",
		remote: null,
		pay: null,
		ago: 1,
		why: "The work is the one they describe. No pay is written.",
		what: "We make the software that small libraries run on.",
	},
	{
		company: "Kestrel Works",
		title: "Product Designer",
		place: "From home",
		remote: "remote",
		pay: { min: 48_000, max: 55_000, currency: "GBP" },
		ago: 2,
		why: "From home, a small team, and the first months are about one product.",
		what: "We help repair shops know what they have in stock.",
	},
	{
		company: "Copperleaf",
		title: "Product Designer, Accounts",
		place: "Port Calder",
		remote: "on_site",
		pay: { min: 46_000, max: null, currency: "GBP" },
		ago: 4,
		why: "Close to the work they look for, in one of their places.",
		what: "We keep the books of people who would rather not.",
	},
	{
		company: "Kestrel Works",
		title: "Design Systems Designer",
		place: "From home",
		remote: "remote",
		pay: null,
		ago: 6,
		why: "Part of the work is the one they describe. No pay is written.",
		what: "We help repair shops know what they have in stock.",
	},
];

const LEFT_OUT = {
	"another kind of work": 17,
	"too far": 6,
	"pays too little": 3,
	"something you refuse": 1,
};

/** Titles that no word they look for is in, or that are too far for a rule. */
const UNREAD: readonly [string, string, string][] = [
	["Willowmark", "Research Librarian", "another kind of work"],
	["Willowmark", "Head of Content", "another kind of work"],
	["Kestrel Works", "Warehouse Planner", "another kind of work"],
	["Kestrel Works", "Prototyper, Tools Team", "another kind of work"],
	["Copperleaf", "Payroll Accountant", "another kind of work"],
	["Copperleaf", "Junior Product Designer", "pays too little"],
	["Sablecross", "Product Designer, Six Months", "pays too little"],
];

/** Fills the search of someone who has none. `keepRun`: what the door of the app does with a look. */
export async function fillSearch(
	me: Me,
	keepRun: (run: Run) => Promise<unknown> = async () => {},
): Promise<void> {
	const jobs = jobsOf(me);
	const ago = (days: number) => addDays(me.today, -days);
	if ((await jobs.applications()).length || (await jobs.companies()).length)
		throw new Error("This person has a search already: it is left as it is.");

	await jobs.setSearch({
		work: ["product designer", "service designer"],
		places: ["Eastmere", "Port Calder"],
		payFloor: 45_000,
		refuse: ["gambling", "more than three days a week on site"],
		quiet: ["Tallow and Reed"],
		neverWords: ["passionate", "synergy", "!"],
	});
	for (const [name, careersUrl] of [
		["Willowmark", "https://boards.greenhouse.io/willowmark"],
		["Kestrel Works", "https://jobs.lever.co/kestrel-works"],
		["Copperleaf", "https://jobs.ashbyhq.com/copperleaf"],
		["Sablecross", "https://apply.workable.com/sablecross"],
		["Oakline", "https://careers.oakline.example/jobs"],
	])
		await jobs.follow({ name, careersUrl });

	const fact = async (
		title: string,
		o: { body?: string; proof?: string; confirmed?: boolean } = {},
	) =>
		(
			await jobs.saveFact({
				kind: o.body ? "story" : "fact",
				title,
				confirmed: true,
				...o,
			})
		).id;
	const orders = await fact(
		"Redrew the ordering of a chain of nine bakeries: an order went from six screens to two",
		{ proof: "The case study, page 4" },
	);
	const calls = await fact(
		"Calls to the shops fell by a third in four months",
		{
			proof: "The report of the support team, March",
		},
	);
	const wrong = await fact("The reminder that nobody wanted", {
		body: "I added a reminder every evening because two shops asked for it. The other seven turned it off in a week. I went to see them, and they had a sheet on the wall that did the job. We took the reminder out and printed a better sheet.",
		proof: "The notes of the visits",
	});
	await fact("Led a team of three designers", { confirmed: false });

	const ids = new Map<string, string>();
	for (const p of PAST) {
		const steps: NewStep[] = p.steps.map(([kind, days, note]) => ({
			kind,
			day: ago(days),
			note,
			...(kind === "sent" ? { proof: "Confirmation by mail" } : {}),
		}));
		const { id } = await jobs.addApplication({
			company: p.company,
			title: p.title,
			source: p.source,
			place: p.place,
			pay: p.pay
				? { min: (p.pay - 6) * 1000, max: p.pay * 1000, currency: "GBP" }
				: null,
			steps,
		});
		ids.set(p.company, id);
	}
	const at = (company: string) => ids.get(company) ?? "";
	await jobs.setWaiting({
		id: at("Northwind Studio"),
		what: "Two dates for the second conversation",
		until: addDays(me.today, 1),
	});
	await jobs.setWaiting({
		id: at("Blue Harbour"),
		what: "An answer to their offer",
		until: addDays(me.today, 6),
	});

	// what was sent, with what they changed in it and what they thought of it
	const sent = await jobs.saveText(
		{
			applicationId: at("Copperleaf"),
			channel: "form",
			question: "Tell us about a product you changed for the better.",
			maxChars: 600,
			draft:
				"I am passionate about simple tools. For a chain of nine bakeries I redrew the way a shop orders its flour: an order went from six screens to two. I spent two mornings behind the counter first. Calls to the shops fell by a third in the four months after.",
			facts: [
				{
					says: "Nine bakeries, an order from six screens to two",
					factId: orders,
				},
				{ says: "Calls fell by a third in four months", factId: calls },
			],
		},
		"assistant",
	);
	await jobs.setWords(
		{
			id: sent.id,
			words:
				"For a chain of nine bakeries I redrew the way a shop orders its flour: an order went from six screens to two. I spent two mornings behind the counter first, and that is where the idea came from. Calls to the shops fell by a third in the four months after.",
		},
		"person",
	);
	await jobs.addStep(
		at("Copperleaf"),
		{ kind: "sent", day: ago(12), proof: "Confirmation page" },
		[sent.id],
	);
	await jobs.markText({
		textId: sent.id,
		truth: 5,
		relevance: 5,
		story: 4,
		honesty: 5,
		specificity: 3,
		tone: 4,
		comment: "The first sentence was not mine. Start with the shop, always.",
	});
	const letter = await jobs.saveText(
		{
			applicationId: at("Sablecross"),
			channel: "letter",
			question: null,
			draft:
				"You write that your forms are filled on a phone, standing up, with gloves on. I would start there. I once added a reminder that two shops had asked for and seven turned off within a week: I went to see them, and they had a sheet on the wall that did the job.",
			facts: [{ says: "Two shops asked, seven turned it off", factId: wrong }],
		},
		"assistant",
	);
	await jobs.addStep(
		at("Sablecross"),
		{ kind: "sent", day: ago(6), proof: "Confirmation by mail" },
		[letter.id],
	);

	// what waits to be read, with what code found in it
	await jobs.saveText(
		{
			applicationId: at("Pennant"),
			channel: "form",
			question: "Why do you want to work here?",
			maxChars: 320,
			draft:
				"Pennant publishes its mistakes, and I would like to work where that is normal. For a chain of nine bakeries I took an order from six screens to two, and I led a team of three designers while doing it. I once added a reminder that two shops had asked for and seven turned off within a week: I went to see them, and they had a sheet on the wall that did the job. I could start on [date].",
			facts: [
				{
					says: "Nine bakeries, an order from six screens to two",
					factId: orders,
				},
				{ says: "Led a team of three designers" },
				{ says: "Two shops asked, seven turned it off", factId: wrong },
			],
		},
		"assistant",
	);

	// what a look of their computer brings
	const known = await jobs.companies();
	const idOf = (name: string) => known.find((c) => c.name === name)?.id ?? "";
	const byDay = [...new Set(FOUND.map((f) => f.ago))].sort((a, b) => b - a);
	const sources = (silent: boolean) => [
		{ name: "Willowmark", ok: true, found: 24, problem: null },
		{ name: "Kestrel Works", ok: true, found: 9, problem: null },
		{ name: "Copperleaf", ok: true, found: 31, problem: null },
		silent
			? {
					name: "Sablecross",
					ok: false,
					found: 0,
					problem: "It answered 503.",
				}
			: { name: "Sablecross", ok: true, found: 6, problem: null },
	];
	for (const [i, days] of byDay.entries()) {
		const last = i === byDay.length - 1;
		const items = FOUND.flatMap((f, n): FoundOffer[] =>
			f.ago === days
				? [
						{
							id: `demo:${n}`,
							companyId: idOf(f.company),
							company: f.company,
							title: f.title,
							url: `https://jobs.example/${n}`,
							place: f.place,
							remote: f.remote,
							pay: f.pay,
							postedOn: ago(f.ago + 2),
							text: OFFER_TEXT(f.company, f.what),
							verdict: { why: f.why },
						},
					]
				: [],
		);
		const lookedAt = new Date(
			Date.now() - (last ? 2 * 3_600_000 : days * 86_400_000),
		).toISOString();
		const run: Run = {
			id: crypto.randomUUID(),
			lookedAt,
			endedAt: lookedAt,
			ok: true,
			problem: null,
			sources: sources(last),
			counts: {
				seen: 70,
				before: 41,
				kept: items.length,
				waiting: 0,
				leftOut: LEFT_OUT,
			},
			dropped: [],
			back: {
				gone: [],
				out: [],
				titles: UNREAD.map(([company, title, why], n) => ({
					companyId: idOf(company),
					title,
					url: `https://jobs.example/unread/${n}`,
					why,
				})),
			} satisfies Back,
		};
		await computer.take({ ...me, today: ago(days) }, items, run);
		await keepRun(run);
	}

	// what they already said of two of them
	const offered = await jobs.offers("new");
	const on = (title: string) =>
		offered.find((o) => o.title === title)?.id ?? "";
	await jobs.decide(
		{ id: on("Design Systems Designer"), decision: "keep" },
		"person",
	);
	await jobs.decide(
		{
			id: on("Product Designer, Accounts"),
			decision: "refuse",
			why: "Too far",
		},
		"person",
	);
}
