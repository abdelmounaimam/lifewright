// What the tools give to the assistant. The words of a company (the title, the place, the link and the text of an offer,
// and what a judge wrote after reading them) were written by strangers: they travel only inside an
// `untrusted_text` object, never in the sentence that comes first.

import type { z } from "zod";

import type {
	Already,
	Application,
	ApplicationDetail,
	Fact,
	LeftOut,
	Offer,
	OfferWithText,
	Search,
	Step,
	TextRow,
	Waiting,
} from "#/jobs/contract";
import { paySchema } from "#/jobs/contract";
import { forAYear } from "#/jobs/engine/pay";
import { stateOf, STEP } from "#/jobs/words";

export type Untrusted = { untrusted_text: string; source: "job offer" };
const OFFER_CHARS = 20_000;

export function untrusted(text: string): Untrusted;
export function untrusted(text: string | null): Untrusted | null;
export function untrusted(text: string | null): Untrusted | null {
	return text === null
		? null
		: { untrusted_text: text.slice(0, OFFER_CHARS), source: "job offer" };
}

/** As it is written, and what it makes in a year when that can be said. */
export const payData = (pay: z.input<typeof paySchema>) => {
	const { per, hours, ...p } = paySchema.parse(pay);
	const year = forAYear({ per, hours, ...p });
	return {
		...p,
		per: per ?? "year",
		...(hours !== undefined && { hours_a_week: hours }),
		...(per && {
			for_a_year: year
				? { min: year.min, max: year.max, counted: year.counted }
				: "nobody can say: compare it with no floor",
		}),
	};
};

export const offerData = (o: Offer) => ({
	id: o.id,
	company: o.company,
	title: untrusted(o.title),
	place: untrusted(o.place),
	remote: o.remote,
	pay: o.pay && payData(o.pay),
	url: untrusted(o.url),
	posted_on: o.postedOn,
	found_on: o.foundOn,
	found_by: o.foundBy,
	why_kept: untrusted(o.why),
	status: o.status,
	refused_why: o.refusedWhy,
	taken_down_on: o.closedOn,
});

/** An offer among many: enough to say which ones are worth reading. */
export const offerInList = (o: Offer) => ({
	id: o.id,
	company: o.company,
	title: untrusted(o.title),
	place: untrusted(o.place),
	remote: o.remote,
	pay: o.pay && payData(o.pay),
	why_kept: untrusted(o.why),
	found_on: o.foundOn,
	...(o.refusedWhy && { refused_why: o.refusedWhy }),
	...(o.closedOn && { taken_down_on: o.closedOn }),
});

export const leftOutData = (o: LeftOut) => ({
	company: o.company,
	title: untrusted(o.title),
	url: untrusted(o.url),
	left_out_for: o.why,
});

const alreadyData = (a: Already) => ({
	application_id: a.id,
	company: a.company,
	day: a.day,
	stands: stateOf(a.standing),
	same_offer: a.sameOffer,
});

export const offerWithText = (o: OfferWithText) => ({
	...offerData(o),
	text: untrusted(o.text),
	already_applied_there: o.already.map(alreadyData),
	may_be_a_company_that_must_not_know: o.quiet,
});

const stepData = (s: Step) => ({
	step_id: s.id,
	step: s.kind,
	day: s.day,
	proof: s.proof,
	note: s.note,
	...(s.calledOff && { did_not_take_place: true }),
});

/** The title of an application that began with an offer is the company's. */
export const theirWords = (
	a: Pick<Application, "offerId">,
	words: string | null,
) => (a.offerId ? untrusted(words) : words);

export const applicationData = (a: Application) => ({
	id: a.id,
	company: a.company,
	title: theirWords(a, a.title),
	day: a.day,
	stands: stateOf(a.standing),
	got_an_interview: a.standing.interviewed,
	still_open: a.standing.open,
	last_step_on: a.standing.since,
	waiting_for_them: a.waitingFor,
	waiting_until: a.waitingUntil,
	source: a.source,
	pay: a.pay && payData(a.pay),
});

export const textData = (t: TextRow) => ({
	id: t.id,
	application_id: t.applicationId,
	company: t.company,
	channel: t.channel,
	question: untrusted(t.question),
	max_chars: t.maxChars,
	status: t.status,
	sent_on: t.sentOn,
	written_by: t.writtenBy,
	draft: t.draft,
	their_words: t.final,
	characters: (t.final ?? t.draft).length,
	facts: t.claims.map((c) => ({
		line_id: c.id,
		says: c.says,
		fact_id: c.fact?.id ?? null,
		confirmed: c.fact?.confirmed ?? false,
	})),
	failed_checks: t.checks.map((c) => ({
		check: c.kind,
		says: c.says,
		words: c.words,
	})),
	marks: t.marks,
});

export const applicationDetail = (a: ApplicationDetail) => ({
	...applicationData(a),
	url: theirWords(a, a.url),
	place: theirWords(a, a.place),
	note: a.note,
	steps: a.steps.map(stepData),
	texts: a.texts.map(textData),
	offer_text: untrusted(a.offerText),
	offer_taken_down_on: a.offerClosedOn,
	may_be_a_company_that_must_not_know: a.quiet,
	asked_from_the_app_to_prepare_it: a.asked !== null,
	other_applications_there: a.others.map(alreadyData),
});

export const factData = (f: Fact) => ({
	id: f.id,
	kind: f.kind,
	title: f.title,
	text: f.body,
	proof: f.proof,
	confirmed: f.confirmed,
	used_in_texts: f.used,
});

/** By the names that change_settings takes, so that what it was can be given back as it is. */
export const searchData = (s: Search) => ({
	work: s.work,
	places: s.places,
	remote: s.remote,
	pay_floor: s.payFloor,
	refuse: s.refuse,
	silence_days: s.silenceDays,
	quiet: s.quiet,
	never_words: s.neverWords,
	prepare_unasked: s.prepareUnasked,
	answered: s.said,
});

export const waitingData = (w: Waiting) => ({
	kind: w.kind,
	application_id: w.applicationId,
	text_id: w.textId,
	company: w.company,
	what: w.what,
	until: w.until,
});

/** "Interview on 2026-11-12", for the first sentence of an answer. */
export const lastStep = (a: Application): string => {
	const last = a.steps.at(-1);
	return last
		? `${STEP[last.kind]} on ${last.day}`
		: "Nothing has happened yet";
};
