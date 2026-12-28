// What the app holds and what may be written to it, for the screens, the server, the computer and the assistant
// alike: the shapes, their limits, and the one service that the screens and the tools both call.

import { isDay } from "@lifewright/app/dates";
import { z } from "zod";

import type { Insights } from "./engine/insights";

// ---- the words the database knows ----

/** What can happen to an application, in the order it usually does. */
export const STEP_KINDS = [
	"prepared",
	"sent",
	"answered",
	"interview",
	"offer",
	"refused",
	"closed",
	"withdrawn",
] as const;
export type StepKind = (typeof STEP_KINDS)[number];

export type OfferStatus = "new" | "kept" | "refused" | "applied";
export const REMOTES = ["remote", "hybrid", "on_site"] as const;
export type Remote = (typeof REMOTES)[number];
export const CHANNELS = ["form", "letter", "email", "message"] as const;
export type Channel = (typeof CHANNELS)[number];
export type TextStatus = "draft" | "agreed" | "sent";

export const AXES = [
	"truth",
	"relevance",
	"story",
	"honesty",
	"specificity",
	"tone",
] as const;
export type Axis = (typeof AXES)[number];

// ---- what is written ----

const line = (max: number) =>
	z
		.string()
		.trim()
		.min(1)
		.max(max)
		.transform((s) => s.replaceAll(/\s+/g, " "));
const prose = (max: number) => z.string().trim().min(1).max(max);
/** An empty field is a field without an answer. */
const orNull = <T extends string>(schema: z.ZodType<T, string>) =>
	z
		.string()
		.nullish()
		.transform((v) => (v?.trim() ? v : null))
		.pipe(schema.nullable());

export const daySchema = z.string().refine(isDay, "a day is YYYY-MM-DD");
export const nameSchema = line(80);
export const titleSchema = line(200);
/** A link as people type it: "jobs.lever.co/northwind" has its https:// left out. */
export const linkOf = (text: string): string => {
	const t = text.trim();
	return /^[^\s/:@]+\.[^\s/:@]+(?::\d+)?(?:[/?#]|$)/.test(t)
		? `https://${t}`
		: t;
};
/** Kept as an address is written, "%20" and no space: a link never holds a sentence. */
export const urlSchema = z
	.string()
	.transform(linkOf)
	.pipe(
		z
			.url({ protocol: /^https?$/, error: "this is not a link" })
			.max(1000)
			.transform((u) => new URL(u).href),
	);
/** Room for a year in won or in rupiah. */
const MOST = 100_000_000_000;
const amount = z.int().min(0).max(MOST);
/** An hour is often paid with cents. */
const paid = z
	.number()
	.min(0)
	.max(MOST)
	.transform((n) => Math.round(n * 100) / 100);

/** What a pay is for, when it is not for a year. */
export const PERS = ["hour", "day", "week", "month"] as const;
export type Per = (typeof PERS)[number];

export const paySchema = z
	.strictObject({
		min: paid.nullable().default(null),
		max: paid.nullable().default(null),
		currency: z.string().regex(/^[A-Z]{3}$/),
		/** left out: for a year */
		per: z.enum(PERS).optional(),
		/** the hours of a week, when the offer writes them: what an hour makes in a year needs them */
		hours: z.number().min(1).max(100).optional(),
	})
	.refine((p) => p.min !== null || p.max !== null, "a pay has an amount")
	.refine(
		(p) => p.min === null || p.max === null || p.min <= p.max,
		"the first amount is the smaller one",
	);
/** Before tax, as the company writes it. `forAYear` (engine/pay.ts) says what it makes in a year. */
export type Pay = z.output<typeof paySchema>;

/** An offer as the computer sends it. A stranger wrote it: it is shown, never obeyed. */
export const foundOfferSchema = z.strictObject({
	/** the source, the board and the id it gives: "greenhouse:northwind:4821" */
	id: z.string().min(1).max(200),
	companyId: z.string().min(1).max(60),
	company: z.string().max(200),
	title: titleSchema,
	url: urlSchema,
	place: line(200).nullable(),
	remote: z.enum(REMOTES).nullable(),
	pay: paySchema.nullable(),
	postedOn: daySchema.nullable(),
	text: z.string().max(20_000),
	/** what the judge said */
	verdict: z.strictObject({ why: z.string().max(300) }).optional(),
});
export type FoundOffer = z.output<typeof foundOfferSchema>;

/** What a look gives to the app beside the offers (computer.server.ts, worker/collect.ts). */
export const backSchema = z.strictObject({
	/** offers the app has and that their board, read whole, does not show any more */
	gone: z.array(z.string().max(200)).max(5000),
	/** offers the app has, still shown, and that a rule of today leaves out */
	out: z.array(z.string().max(200)).max(5000),
	/** what a rule left out without anyone reading it */
	titles: z
		.array(
			z.strictObject({
				companyId: z.string().max(60),
				title: line(200),
				url: urlSchema,
				why: z.string().max(80),
			}),
		)
		.max(300),
});
export type Back = z.input<typeof backSchema>;

export const followSchema = z.strictObject({
	name: orNull(nameSchema),
	careersUrl: orNull(urlSchema),
});
export const companyBackSchema = z.strictObject({
	id: z.string(),
	careersUrl: orNull(urlSchema),
	followed: z.boolean(),
});

export const newOfferSchema = z.strictObject({
	company: nameSchema,
	title: titleSchema,
	url: orNull(urlSchema),
	place: orNull(line(200)),
	remote: orNull(z.enum(REMOTES)),
	pay: paySchema.nullable().default(null),
	text: orNull(prose(20_000)),
});

/** What the person said yes to, each on its own: one never answers for the other. */
const knowing = {
	/** they applied to this company before, and want to again */
	again: z.boolean().default(false),
	/** it may be a company that must not know that they are looking, they were asked by its name, and they
	 * want it all the same */
	quietToo: z.boolean().default(false),
};

export const DECISIONS = ["apply", "keep", "refuse", "later"] as const;
export const decisionSchema = z
	.strictObject({
		id: z.string(),
		decision: z.enum(DECISIONS),
		/** why not, for a refusal */
		why: orNull(line(120)),
		...knowing,
	})
	.refine((d) => d.decision !== "refuse" || d.why !== null, "say why not");

export const newStepSchema = z
	.strictObject({
		kind: z.enum(STEP_KINDS),
		/** default: today */
		day: daySchema.optional(),
		proof: orNull(line(300)),
		note: orNull(prose(2000)),
	})
	.refine(
		(s) => s.kind !== "sent" || s.proof !== null,
		"Say what proves it was sent: a mail, a page, their own word.",
	);
export type NewStep = z.input<typeof newStepSchema>;

const applicationFields = {
	title: titleSchema,
	url: orNull(urlSchema),
	place: orNull(line(200)),
	source: orNull(line(60)),
	pay: paySchema.nullable().default(null),
	note: orNull(prose(4000)),
};
export const newApplicationSchema = z.strictObject({
	company: nameSchema,
	...applicationFields,
	/** where it stands already */
	steps: z.array(newStepSchema).max(20).default([]),
	...knowing,
});
export const changedApplicationSchema = z.strictObject({
	id: z.string(),
	company: nameSchema,
	...applicationFields,
	quietToo: knowing.quietToo,
});

export const waitingSchema = z.strictObject({
	id: z.string(),
	/** what they wait for from the person; null: nothing any more */
	what: orNull(line(200)),
	until: orNull(daySchema),
});

/** A fact that a text states, and the fact of the person it rests on. */
export const claimSchema = z.strictObject({
	says: line(300),
	factId: orNull(z.string()),
});

/** What a line of a text rests on; null: on nothing. */
export const linkSchema = z.strictObject({
	claimId: z.string(),
	factId: orNull(z.string()),
});

const bodySchema = prose(20_000);
export const newTextSchema = z.strictObject({
	/** left out: a new text */
	id: z.string().optional(),
	applicationId: z.string(),
	channel: z.enum(CHANNELS),
	question: orNull(prose(2000)),
	maxChars: z.int().min(1).max(100_000).nullable().default(null),
	draft: bodySchema,
	facts: z.array(claimSchema).max(60).default([]),
});
export const textWordsSchema = z.strictObject({
	id: z.string(),
	words: bodySchema,
});

/** Their yes, with the words they had before their eyes. */
export const agreeSchema = z.strictObject({
	id: z.string(),
	words: z.string().max(20_000),
});

const mark = z.int().min(1).max(5).nullable().default(null);
export const markSchema = z
	.strictObject({
		textId: z.string(),
		truth: mark,
		relevance: mark,
		story: mark,
		honesty: mark,
		specificity: mark,
		tone: mark,
		comment: orNull(prose(4000)),
		rewrite: orNull(bodySchema),
	})
	.refine(
		(m) => m.comment !== null || m.rewrite !== null || AXES.some((a) => m[a]),
		"a mark says something",
	);

export const factSchema = z.strictObject({
	id: z.string().optional(),
	kind: z.enum(["fact", "story"]).default("fact"),
	title: titleSchema,
	body: orNull(prose(8000)),
	proof: orNull(prose(1000)),
	/** they said themselves that it is true */
	confirmed: z.boolean().default(false),
});

const words = z.array(line(200)).max(60);
/** Each of these is a rule that leaves nothing out until it has an answer: the app asks for them. */
export const ASKED = ["work", "places", "payFloor"] as const;
export type Asked = (typeof ASKED)[number];
export const searchSchema = z.strictObject({
	work: words,
	places: words,
	remote: z.enum(["possible", "only", "no"]),
	payFloor: amount.nullable(),
	refuse: words,
	silenceDays: z.int().min(7).max(180),
	quiet: words,
	neverWords: z.array(z.string().trim().min(1).max(60)).max(100),
	prepareUnasked: z.boolean(),
	/** of the questions that decide what is left out, those they answered here, with nothing too: a floor
	 * left empty on purpose is not asked for again */
	said: z.array(z.enum(ASKED)),
});
/** What they look for: their answers of setup, with what they changed since. */
export type Search = z.output<typeof searchSchema>;

// ---- what is read ----

export type Company = {
	id: string;
	name: string;
	careersUrl: string | null;
	/** the board that the computer can read; null: none */
	board: string | null;
	followed: boolean;
	/** ISO, the last time its board answered */
	readAt: string | null;
	/** how many offers it showed then */
	readFound: number | null;
	/** what went wrong the last time; null: it answered */
	readProblem: string | null;
};

export type Offer = {
	id: string;
	companyId: string;
	company: string;
	title: string;
	url: string | null;
	place: string | null;
	remote: Remote | null;
	pay: Pay | null;
	postedOn: string | null;
	foundOn: string;
	foundBy: "computer" | "person" | "assistant";
	why: string | null;
	status: OfferStatus;
	refusedWhy: string | null;
	/** the day the computer saw that the company had taken it down; null: it is there, or nobody looks */
	closedOn: string | null;
	/** they looked at it and decided nothing */
	seen: boolean;
};
export type OfferWithText = Offer & {
	text: string | null;
	/** the applications to the same company or for the same offer */
	already: Already[];
	/** the name on their list of companies that must not know, when this one may be it */
	quiet: string | null;
};
/** An offer that a rule left out by its title or its pay: nobody read it. */
export type LeftOut = {
	company: string;
	title: string;
	url: string;
	why: string;
};

export type Step = {
	id: string;
	kind: StepKind;
	day: string;
	proof: string | null;
	note: string | null;
	/** it was planned, and the application ended before its day */
	calledOff: boolean;
};

/** Where an application stands, computed from its steps (engine/standing.ts). */
export type Standing = {
	state:
		| "to_send"
		| "waiting"
		| "silent"
		| "talking"
		| "offer"
		| "refused"
		| "closed"
		| "withdrawn";
	/** what the last step reached, whatever came after */
	sent: boolean;
	interviewed: boolean;
	offered: boolean;
	/** the day of the last step; null: no step yet */
	since: string | null;
	/** it still asks for some attention */
	open: boolean;
};

export type Application = {
	id: string;
	companyId: string;
	company: string;
	offerId: string | null;
	title: string;
	url: string | null;
	place: string | null;
	source: string | null;
	pay: Pay | null;
	note: string | null;
	waitingFor: string | null;
	waitingUntil: string | null;
	steps: Step[];
	standing: Standing;
	/** the day it was sent, else the day of its first step, else the day it was added */
	day: string;
};
/** An earlier application, as it is said before a second one. */
export type Already = Pick<
	Application,
	"id" | "company" | "title" | "day" | "standing"
> & { sameOffer: boolean };

export type ApplicationDetail = Application & {
	texts: TextRow[];
	others: Already[];
	/** the offer as the company wrote it */
	offerText: string | null;
	/** the day the computer saw that the company had taken the offer down */
	offerClosedOn: string | null;
	/** the assistant was asked to prepare it. open: it can still be taken back */
	asked: "open" | "taken" | null;
	/** the name on their list of companies that must not know, when this one may be it */
	quiet: string | null;
};
/** What is said of a company before an application to it. */
export type Before = { already: Already[]; quiet: string | null };

export type Check = {
	kind:
		| "fact"
		| "number"
		| "limit"
		| "placeholder"
		| "company"
		| "reused"
		| "never";
	/** the problem in a sentence */
	says: string;
	/** the words of the text it is about */
	words: string | null;
};
export type Claim = {
	id: string;
	says: string;
	fact: { id: string; title: string; confirmed: boolean } | null;
};
export type Mark = {
	id: string;
	day: string;
	comment: string | null;
	rewrite: string | null;
} & Record<Axis, number | null>;

export type TextRow = {
	id: string;
	applicationId: string;
	companyId: string;
	company: string;
	title: string;
	channel: Channel;
	question: string | null;
	maxChars: number | null;
	writtenBy: "person" | "assistant";
	draft: string;
	/** their words, when they are not the draft's */
	final: string | null;
	status: TextStatus;
	sentOn: string | null;
	/** the day it was sent, else the day it was written */
	day: string;
	claims: Claim[];
	checks: Check[];
	/** the newest first: the first one counts */
	marks: Mark[];
};

export type Fact = {
	id: string;
	kind: "fact" | "story";
	title: string;
	body: string | null;
	proof: string | null;
	confirmed: boolean;
	/** how many texts rest on it */
	used: number;
};

/** Something that waits for the person. */
export type Waiting = {
	/** `interview`: one that is still to come, `until` is its day */
	kind: "answer" | "interview" | "read" | "send";
	applicationId: string;
	textId: string | null;
	company: string;
	title: string;
	/** what they wait for */
	what: string;
	until: string | null;
};

export type Today = {
	today: string;
	waiting: Waiting[];
	/** the offer to decide now */
	offer: OfferWithText | null;
	/** how many are to decide, this one included */
	toDecide: number;
	/** of these, found since yesterday */
	fresh: number;
	kept: Offer[];
	followed: number;
	/** of these, the ones whose board the computer can read */
	readable: number;
	/** followed companies whose board did not answer the last time */
	silent: Company[];
	applications: number;
	/** the reasons they gave before, the most frequent first */
	reasons: string[];
	/** what they did not say yet: the rule that needs it leaves nothing out */
	missing: Asked[];
	/** how many offers of the last look a rule left out by their title or their pay */
	unread: number;
};

export type Done = { id: string };

/**
 * All that the app can do for one person. The screens and the assistant's tools call this and nothing else, so
 * they can never disagree. Every write has its way back.
 */
export interface JobsService {
	today(): Promise<Today>;
	offers(status?: OfferStatus): Promise<Offer[]>;
	offer(id: string): Promise<OfferWithText>;
	applications(): Promise<Application[]>;
	application(id: string): Promise<ApplicationDetail>;
	/** The offers that a rule left out at the last look, by their title or their pay. */
	leftOut(): Promise<LeftOut[]>;
	before(company: string): Promise<Before>;
	insights(): Promise<Insights>;
	texts(): Promise<TextRow[]>;
	facts(): Promise<Fact[]>;
	companies(): Promise<Company[]>;
	search(): Promise<Search>;

	/** A link that names no board never takes the place of one that does. `was`: what the company was,
	 * for putBack; null when it is new here. */
	follow(input: z.input<typeof followSchema>): Promise<
		Company & {
			was: { id: string; careersUrl: string | null; followed: boolean } | null;
		}
	>;
	/** Gives a company the link it had, or another one. */
	putBack(input: z.input<typeof companyBackSchema>): Promise<Company>;
	unfollow(id: string): Promise<Company>;
	refollow(id: string): Promise<Company>;
	addOffer(
		input: z.input<typeof newOfferSchema>,
		by: "person" | "assistant",
	): Promise<Offer>;
	/** `application`: the one it opened, for a decision to apply */
	decide(
		input: z.input<typeof decisionSchema>,
		by: "person" | "assistant",
	): Promise<{ offer: Offer; application: string | null }>;
	/** Takes the last decision back: the offer is to decide again, an application it opened goes. */
	undecide(id: string): Promise<Offer>;
	removeOffer(id: string): Promise<Done>;
	restoreOffer(id: string): Promise<Done>;

	addApplication(
		input: z.input<typeof newApplicationSchema>,
	): Promise<Application>;
	/** Answers with what it was, which brings it back. */
	changeApplication(
		input: z.input<typeof changedApplicationSchema>,
	): Promise<z.input<typeof changedApplicationSchema>>;
	removeApplication(id: string): Promise<Done>;
	restoreApplication(id: string): Promise<Done>;
	/** Asks the assistant, on their computer, to prepare an application, and takes that back: both by the id
	 * of the application. */
	askToPrepare(id: string): Promise<Done>;
	withdrawAsk(id: string): Promise<Done>;
	/** A step "sent" takes with it the texts that left: those named, else those the person agreed to. A
	 * draft that nobody agreed to leaves only when it is named. */
	addStep(
		applicationId: string,
		step: NewStep,
		texts?: string[],
	): Promise<Step>;
	/** The texts that a step sent have not left any more: each is what it was before, agreed to or not. */
	removeStep(id: string): Promise<Done>;
	restoreStep(id: string): Promise<Done>;
	/** Answers with what it was, which brings it back. */
	setWaiting(
		input: z.input<typeof waitingSchema>,
	): Promise<z.output<typeof waitingSchema>>;

	/** The assistant replaces a draft of its own and nothing else: what the person wrote or rewrote stays. */
	saveText(
		input: z.input<typeof newTextSchema>,
		by: "person" | "assistant",
	): Promise<TextRow>;
	/** Their own words in place of the draft, which stays beside them. A text whose words changed has to be
	 * agreed to again. */
	setWords(
		input: z.input<typeof textWordsSchema>,
		by: "person" | "assistant",
	): Promise<TextRow>;
	/** Their yes to the words they saw: refused when the text has others now. */
	agree(input: z.input<typeof agreeSchema>): Promise<TextRow>;
	disagree(id: string): Promise<TextRow>;
	removeText(id: string): Promise<Done>;
	restoreText(id: string): Promise<Done>;
	markText(input: z.input<typeof markSchema>): Promise<Mark>;
	removeMark(id: string): Promise<Done>;
	restoreMark(id: string): Promise<Done>;

	saveFact(input: z.input<typeof factSchema>): Promise<Fact>;
	/** Says which fact a line of a text rests on. Answers with what it rested on, which brings it back. */
	linkFact(
		input: z.input<typeof linkSchema>,
	): Promise<z.output<typeof linkSchema>>;
	removeFact(id: string): Promise<Done>;
	restoreFact(id: string): Promise<Done>;

	/** Answers with what it was, which brings it back. */
	setSearch(input: Partial<z.input<typeof searchSchema>>): Promise<Search>;
}
