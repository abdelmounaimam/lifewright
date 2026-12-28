// The things the app holds, their limits, and what a screen or a tool reads. Shared by the screens, the
// server, the assistant's tools and the collect of the computer. Start here.
//
// Three rules that every shape follows:
// - what nobody said is null, and it is shown as "not said", never as zero nor as no;
// - a fact keeps who gave it (`given`): an address or a phone number is never rewritten;
// - a day is YYYY-MM-DD and an hour is HH:MM, both where the person lives.

import { isDay } from "@lifewright/app/dates";
import { z } from "zod";

/** Someone reads this sentence: under a form, or in the conversation. */
const tooLong = (max: number) => `Too long: ${max} characters at most`;
const line = (max: number) => z.string().trim().min(1).max(max, tooLong(max));
const amount = z.number().min(0).max(10_000_000);

export const daySchema = z
	.string()
	.refine(isDay, "a day that exists, YYYY-MM-DD");
export const timeSchema = z
	.string()
	.regex(/^([01]\d|2[0-3]):[0-5]\d$/, "an hour is HH:MM, from 00:00 to 23:59");
// people, and those who read for them, leave the beginning out
export const urlSchema = z
	.string()
	.trim()
	.max(2000)
	.overwrite((v) => v.replace(/^www\./i, "https://www."))
	.pipe(z.url({ protocol: /^https?$/ }));
const words = (max: number) => z.array(line(60)).max(max);

const PHOTOS = 30;
const photoSchema = z.url({ protocol: /^https$/ }).max(2000);
/** A photo that cannot be shown is left out, and the home stays. None left: nobody gave a photo. */
const shownPhotos = (photos: string[]) => {
	const shown = photos.filter((p) => photoSchema.safeParse(p).success);
	return shown.length ? [...new Set(shown)].slice(0, PHOTOS) : null;
};

// ---- a home ----

const TEXT_MAX = 8000;
const WORDS_MAX = 40;
/** What may be known about a home. Each one may be missing. */
const factShapes = {
	title: line(160),
	/** the town or the district, as it is said there */
	place: line(120),
	address: line(240),
	lat: z.number().min(-90).max(90),
	lng: z.number().min(-180).max(180),
	/** a month, without charges */
	rent: amount,
	/** a month */
	charges: amount,
	/** a month, charges included, when it is said that way */
	rentAll: amount,
	/** a month: energy, internet, what is paid beside the rent */
	bills: amount,
	/** paid once, to the agency */
	fee: amount,
	deposit: amount,
	/** square metres */
	surface: z.number().positive().max(10_000),
	rooms: z.number().positive().max(100),
	furnished: z.boolean(),
	floor: line(40),
	energy: line(40),
	availableOn: daySchema,
	landlord: z.enum(["private", "agency"]),
	description: line(TEXT_MAX),
	/** addresses only: a photo is shown from its site and never copied */
	photos: z.array(z.string().catch("")).transform(shownPhotos),
	/** what it is said to have, and said not to have, in the words of the must haves when they fit */
	has: words(WORDS_MAX),
	hasNot: words(WORDS_MAX),
	/** what was asked for before any visit, when something was */
	moneyAsked: line(300),
	/** the message they pasted in the app, whole, with its links. Not the text of the advert */
	pasted: line(TEXT_MAX),
};
type FactShapes = typeof factShapes;
export type FactKey = keyof FactShapes;
export const FACT_KEYS = Object.keys(factShapes) as FactKey[];

/** Everything about a home, null where nobody said. */
export type Facts = { [K in FactKey]: z.output<FactShapes[K]> | null };

/** A change of facts: what is not named stays, null means that it is not known after all. */
export const factsPatchSchema = z.strictObject(
	Object.fromEntries(
		FACT_KEYS.map((k) => [k, factShapes[k].nullable().optional()]),
	) as {
		[K in FactKey]: z.ZodOptional<z.ZodNullable<FactShapes[K]>>;
	},
);
export type FactsPatch = z.output<typeof factsPatchSchema>;

/** Who gave a fact. "site": the client of the person read it there. */
export const bySchema = z.enum(["you", "assistant", "site"]);
export type By = z.output<typeof bySchema>;
export type Given = Partial<Record<FactKey, By>>;
/** What was there before a change of facts, whole: what putFactsBack needs. */
export const factsBeforeSchema = z.object({
	/** the advert that was changed */
	home: z.string(),
	facts: factsPatchSchema,
	given: z.partialRecord(z.enum(FACT_KEYS), bySchema),
	/** it was a link that nobody had read */
	unread: z.boolean(),
	/** the homes joined because of the change: `link` became a link of `to` */
	joined: z.array(z.object({ link: z.string(), to: z.string() })),
});
export type FactsBefore = z.output<typeof factsBeforeSchema>;

/** What a person pastes: links, a message, or both. */
export const pasteSchema = line(TEXT_MAX);

/** A home as the person or the assistant adds it. */
export const newHomeSchema = factsPatchSchema.extend({
	url: urlSchema.optional(),
});
export type NewHome = z.input<typeof newHomeSchema>;

const fitting = z
	.array(z.string().catch(""))
	.transform((all) =>
		all
			.filter((w) => factShapes.has.safeParse([w]).success)
			.slice(0, WORDS_MAX),
	)
	.nullable()
	.optional();
/**
 * A home as a client of the person gives it: the read called "homes" of clients/<site>/client.ts returns
 * a list of these. `id` is the site's own, the same from one day to the next.
 */
export const clientHomeSchema = factsPatchSchema
	.omit({ moneyAsked: true, pasted: true })
	.extend({
		id: line(150),
		url: urlSchema,
		// a site writes as much as it wants: what is too long is cut or left out, the home is not
		description: z
			.string()
			.transform((s) => s.trim().slice(0, TEXT_MAX) || null)
			.nullable()
			.optional(),
		has: fitting,
		hasNot: fitting,
	});
export type ClientHome = z.input<typeof clientHomeSchema>;

/** The same, once the collect has put the name of the client before its id: "<site>:<its id>". */
export const foundHomeSchema = clientHomeSchema.extend({ id: line(200) });
export type FoundHome = z.output<typeof foundHomeSchema>;

export const decisionSchema = z.enum(["kept", "refused"]);
export type Decision = z.output<typeof decisionSchema>;
export type Choice = { decision: Decision | null; reason: string | null };
export const choiceSchema = z.object({
	decision: decisionSchema.nullable(),
	reason: line(200).nullable().default(null),
});

/** One place where the home is shown. A home on three sites has three. */
export type HomeLink = {
	/** the row this link came with: what "take apart" needs */
	id: string;
	url: string | null;
	site: string | null;
	/** who said it is the same home; null for the first one */
	joinedBy: By | "rule" | null;
	lastSeenOn: string;
};

export const MEANS = ["walk", "bike", "public transport", "car"] as const;
export type Means = (typeof MEANS)[number];
/** A travel time that someone gave. The app never makes one up. */
export type Way = { minutes: number; means: Means; by: By };
export const waySchema = z.object({
	minutes: z.int().min(0).max(600),
	means: z.enum(MEANS),
	/** who gave it, when an Undo writes back what was there */
	by: bySchema.optional(),
});
export type NewWay = z.output<typeof waySchema>;

export type CostLine = {
	key: "rent" | "charges" | "bills" | "deposit" | "fee";
	label: string;
	/** null: nobody said */
	amount: number | null;
};
export type Cost = {
	/** rent with charges; null when one of the two is missing */
	rentAll: number | null;
	/** each month: rent, charges and bills, of what is said */
	monthly: number | null;
	monthlyLines: CostLine[];
	/** on the day of the keys: first month, deposit and fee, of what is said */
	moveIn: number | null;
	moveInLines: CostLine[];
	/** the labels of what nobody said */
	notSaid: string[];
};

export type Check = {
	key: string;
	label: string;
	state: "ok" | "off" | "unknown";
	/** they would give this one up first */
	soft: boolean;
};
/** fits: all of it. so_far: nothing against it, something not said. close: it misses only what they would
 * give up first. misses: something else. null: they gave no criterion yet. */
export type Fit = {
	level: "fits" | "so_far" | "close" | "misses" | null;
	checks: Check[];
};

export type HomeRow = {
	id: string;
	/** what to call it: its title, else its place, else its site */
	name: string;
	facts: Omit<Facts, "description" | "pasted">;
	given: Partial<Record<FactKey, { by: By; site: string | null }>>;
	links: HomeLink[];
	cost: Cost;
	fit: Fit;
	/** to where they go every day, in a straight line; null: one of the two points is not known */
	distanceKm: number | null;
	/** the same trip, when someone gave its time */
	way: Way | null;
	decision: Decision | null;
	reason: string | null;
	firstSeenOn: string;
	/** a link or a message that nobody has read yet */
	unread: boolean;
	/** what they pasted, whole, while nobody has read it */
	pasted: string | null;
	/** the days they wrote to someone about it */
	writtenOn: string[];
	/** one line, when money was asked and it was never visited */
	warning: string | null;
	/** other homes that may be this one, with the days they wrote for them */
	maybeSame: { id: string; name: string; why: string; writtenOn: string[] }[];
	/** what they asked the assistant about it, the last one */
	asked: Asked | null;
};
export type HomeDetail = HomeRow & {
	description: string | null;
	/** what they pasted, whole, read or not */
	pasted: string | null;
	contacts: ContactRow[];
	visits: VisitRow[];
};

/** What a person asked for, as a screen shows it. */
export type Asked = {
	id: string;
	kind: RequestKind;
	note: string | null;
	/** open: nobody is on it. taken: the assistant is, or it stopped on the way. Both may be taken back.
	 * done: `result` says what was done */
	status: "open" | "taken" | "done";
	on: string;
	result: string | null;
};
export const REQUESTS = {
	read_link:
		"They pasted a link, a message, or both: get_home gives them. Read the page and the message, then fill the home with update_home: only what they say, the address as it is written, the photos by their address. What they do not say stays unknown. When the site does not let you read its page, do not go round it: use the message, and ask them to paste the text of the page.",
	write_message:
		"They want to write about this home (read its link first when it was never read). Look at what was already sent for it, prepare the message with write_contact, show them the exact text and wait for their yes. Once it left, note_step with the step written.",
	accept_visit:
		"They accept this visit, at the day and hour of the note. Show them the exact answer and wait for their yes. Once it left, update_visit with status accepted, that day and that hour.",
	move_visit:
		"They want another time for this visit: the note says which. Show them the exact answer and wait for their yes. When a new time is agreed, update_visit with that day, that hour and status accepted.",
	decline_visit:
		"They do not want this visit. Show them the exact answer and wait for their yes. Once it left, update_visit with status declined.",
} as const;
export type RequestKind = keyof typeof REQUESTS;
export const visitRequestSchema = z.object({
	visit: z.string(),
	want: z.enum(["accept", "move", "decline"]),
	/** the slot they take, when several were offered */
	day: daySchema.optional(),
	time: timeSchema.optional(),
	note: line(500).optional(),
});
export type VisitRequest = z.output<typeof visitRequestSchema>;

// ---- a contact ----

export const CHANNELS = ["site", "mail", "phone", "text", "in person"] as const;
export const channelSchema = z.enum(CHANNELS);
export type Channel = (typeof CHANNELS)[number];

const MESSAGE_MAX = 6000;

/** What happens after a contact, each with its day. A visit is a row of its own. */
export const STEP_KINDS = [
	"written",
	"answered",
	"replied",
	"file_sent",
	"refused",
	"let",
	"dropped",
] as const;
export type StepKind = (typeof STEP_KINDS)[number];
export const newStepSchema = z.object({
	contact: z.string(),
	kind: z.enum(STEP_KINDS),
	day: daySchema.optional(),
	/** what was said, in short or whole: people paste the answer they received */
	note: line(MESSAGE_MAX).optional(),
});
export type NewStep = z.input<typeof newStepSchema>;

const contactShapes = {
	/** a person or an agency, as they sign */
	name: line(120),
	channel: channelSchema,
	/** as they were given */
	phone: line(60),
	email: line(200),
	/** the exact text: the one prepared, then the one sent */
	message: line(MESSAGE_MAX),
};
export const contactPatchSchema = z.strictObject({
	name: contactShapes.name.nullable().optional(),
	channel: contactShapes.channel.optional(),
	phone: contactShapes.phone.nullable().optional(),
	email: contactShapes.email.nullable().optional(),
	message: contactShapes.message.nullable().optional(),
});
export type ContactPatch = z.output<typeof contactPatchSchema>;
export const newContactSchema = contactPatchSchema.extend({
	home: z.string(),
	/** the day it was sent. Left out: it is only prepared */
	writtenOn: daySchema.optional(),
	/** they know that they already wrote for this home */
	again: z.boolean().default(false),
});
export type NewContact = z.input<typeof newContactSchema>;

export type Step = {
	/** null: a visit, which is changed on the visit */
	id: string | null;
	kind: StepKind | "visit_offered" | "visited";
	day: string;
	note: string | null;
};
export type Stage = "prepared" | Step["kind"];
export type ContactRow = {
	id: string;
	homeId: string;
	homeName: string;
	name: string | null;
	channel: Channel;
	phone: string | null;
	email: string | null;
	message: string | null;
	/** the oldest first, the visits of the home included */
	steps: Step[];
	/** the last thing that happened */
	stage: Stage;
	since: string;
	/** what waits for them, in a few words */
	waits: string | null;
	/** the answer that waits names an hour: it may offer a visit */
	namesHour: boolean;
};

// ---- a visit ----

export const VISIT_STATUSES = [
	"offered",
	"accepted",
	"done",
	"declined",
	"cancelled",
] as const;
export const visitStatusSchema = z.enum(VISIT_STATUSES);
export type VisitStatus = (typeof VISIT_STATUSES)[number];

export const slotSchema = z.object({ day: daySchema, time: timeSchema });
export type Slot = z.output<typeof slotSchema>;
export const verdictSchema = z.enum(["yes", "maybe", "no"]);
export type Verdict = z.output<typeof verdictSchema>;

const visitShapes = {
	day: daySchema,
	time: timeSchema,
	/** how long it takes, when it is said */
	minutes: z.int().min(5).max(480),
	/** the times on the table, while none is chosen */
	slots: z.array(slotSchema).max(20),
	/** as it was given for the visit; without one, the address of the advert */
	address: line(240),
	/** who they meet */
	who: line(120),
	phone: line(60),
	note: line(1000),
	liked: words(30),
	disliked: words(30),
	verdict: verdictSchema,
};
export const visitPatchSchema = z.strictObject({
	day: visitShapes.day.nullable().optional(),
	time: visitShapes.time.nullable().optional(),
	minutes: visitShapes.minutes.nullable().optional(),
	slots: visitShapes.slots.optional(),
	address: visitShapes.address.nullable().optional(),
	/** who gave the address, when an Undo writes back what was there */
	addressBy: bySchema.nullable().optional(),
	who: visitShapes.who.nullable().optional(),
	phone: visitShapes.phone.nullable().optional(),
	note: visitShapes.note.nullable().optional(),
	liked: visitShapes.liked.optional(),
	disliked: visitShapes.disliked.optional(),
	verdict: visitShapes.verdict.nullable().optional(),
	status: visitStatusSchema.optional(),
});
export type VisitPatch = z.output<typeof visitPatchSchema>;
export const newVisitSchema = visitPatchSchema.extend({
	home: z.string(),
	/** the day it was offered; left out: today */
	offeredOn: daySchema.optional(),
});
export type NewVisit = z.input<typeof newVisitSchema>;

export type Clash = {
	/** overlap: both at once. tight: the way takes longer than the time between. check: little time
	 * between, and nobody said how long the way is */
	kind: "overlap" | "tight" | "check";
	/** the time of this one that is in the way */
	at: Slot;
	visitId: string;
	homeId: string;
	homeName: string;
	/** when the other one is */
	time: string;
	/** minutes between the two, below zero when they overlap */
	gap: number;
	distanceKm: number | null;
	way: Way | null;
};
export type VisitRow = {
	id: string;
	homeId: string;
	homeName: string;
	photo: string | null;
	status: VisitStatus;
	day: string | null;
	time: string | null;
	minutes: number | null;
	/** past: too late for this one */
	slots: (Slot & { clashes: Clash[]; past: boolean })[];
	address: string | null;
	/** who gave the address of the visit; null: it is the one of an advert */
	addressBy: By | null;
	/** the site of that advert; null: the home was typed, or nobody gave an address */
	addressSite: string | null;
	/** another address that the home has, when it is not this one */
	otherAddress: string | null;
	who: string | null;
	phone: string | null;
	note: string | null;
	offeredOn: string;
	liked: string[];
	disliked: string[];
	verdict: Verdict | null;
	clashes: Clash[];
	/** it has ended, or its hour has passed with no answer */
	past: boolean;
	warning: string | null;
	asked: Asked | null;
};

/** The notification of the evening before (eve.ts), known to Settings too. */
export const VISIT_EVE_ID = "visit_eve";

// ---- the search ----

export const searchSchema = z.strictObject({
	moveBy: daySchema.nullable(),
	rentMax: amount.nullable(),
	surfaceMin: z.number().min(0).max(1000).nullable(),
	furnished: z.enum(["yes", "no", "any"]),
	places: words(40),
	dailyPlace: line(200).nullable(),
	dailyLat: z.number().min(-90).max(90).nullable(),
	dailyLng: z.number().min(-180).max(180).nullable(),
	mustHave: words(20),
	giveUpFirst: z.enum(["rent", "surface", "distance"]).nullable(),
});
export type Search = z.output<typeof searchSchema>;
export const searchPatchSchema = searchSchema.partial();
export type SearchPatch = z.output<typeof searchPatchSchema>;

/** A paper of their file. The app knows its name and if it is ready. It never holds the paper. */
export type Paper = {
	id: string;
	name: string;
	ready: boolean;
	/** why it is asked for, or the official page that says so */
	note: string | null;
};
export const paperPatchSchema = z.strictObject({
	name: line(120).optional(),
	ready: z.boolean().optional(),
	note: line(400).nullable().optional(),
});
export type PaperPatch = z.output<typeof paperPatchSchema>;
export const newPaperSchema = paperPatchSchema.extend({ name: line(120) });
export type NewPaper = z.input<typeof newPaperSchema>;

/** A site read on their computer, and the last time it really answered. */
export type SourceRow = {
	name: string;
	ok: boolean;
	/** an instant; null: it never answered */
	answeredAt: string | null;
};

// ---- the first screen ----

export type Wait = {
	kind:
		| "unsent"
		| "asked"
		| "visit"
		| "clash"
		| "answer"
		| "message"
		| "after"
		| "same"
		| "papers"
		| "unread";
	/** the visit, the contact or the home it is about. unsent: an answer of theirs to a visit, not sent
	 * yet. asked: a message they want, not written yet */
	about: string | null;
	title: string;
	detail: string;
	/** more to look at than the others */
	urgent: boolean;
};
export type StepCount = { key: string; label: string; count: number };
export type Week = { start: string; written: number; visits: number };
export type Today = {
	today: string;
	moveBy: string | null;
	/** below zero once the day has passed */
	daysLeft: number | null;
	/** what matters now, in one or two sentences */
	sentence: string;
	waits: Wait[];
	next: VisitRow[];
	/** homes, not messages: a home written to twice counts once */
	steps: StepCount[];
	weeks: Week[];
	/** nothing was ever added */
	empty: boolean;
};
