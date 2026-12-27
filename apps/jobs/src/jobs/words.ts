// The words for what the database keeps as a code, the same on the screens and in the mouth of the
// assistant.

import type {
	Asked,
	Axis,
	Channel,
	Per,
	Remote,
	Standing,
	StepKind,
} from "./contract";
import { nameKey } from "./engine/names";

export const STEP: Record<StepKind, string> = {
	prepared: "Prepared",
	sent: "Sent",
	answered: "They answered",
	interview: "Interview",
	offer: "Written offer",
	refused: "Refused",
	closed: "Job closed",
	withdrawn: "You withdrew",
};

export const STATE: Record<Standing["state"], string> = {
	to_send: "Not sent",
	waiting: "Waiting",
	silent: "No answer",
	talking: "Talking",
	offer: "Offer",
	refused: "Refused",
	closed: "Job closed",
	withdrawn: "Withdrawn",
};

/** Said with where it went before it ended: a status alone says only where it stopped. */
export const stateOf = (s: Standing): string =>
	s.interviewed && (s.state === "refused" || s.state === "silent")
		? s.state === "refused"
			? "Refused after interview"
			: "Silent after interview"
		: STATE[s.state];

export const REMOTE: Record<Remote, string> = {
	remote: "From home",
	hybrid: "Partly from home",
	on_site: "On site",
};

/** After an amount. */
export const PER: Record<Per, string> = {
	hour: "an hour",
	day: "a day",
	week: "a week",
	month: "a month",
};

const LEAVES_OUT: Record<Asked, string> = {
	work: "its kind of work",
	places: "its town",
	payFloor: "its pay",
};
/** What no rule looks at while a question has no answer: "no offer is left out for its town or its pay". Only the
 * missing ones are named: the others work already. */
export const notLeftOut = (missing: readonly Asked[]): string =>
	`no offer is left out for ${missing
		.map((k) => LEAVES_OUT[k])
		.join(", ")
		.replace(/, ([^,]*)$/, " or $1")}`;

export const CHANNEL: Record<Channel, string> = {
	form: "Form",
	letter: "Letter",
	email: "Email",
	message: "Message",
};

export const AXIS: Record<Axis, { label: string; asks: string }> = {
	truth: { label: "True", asks: "Is every line of it true?" },
	relevance: { label: "To the point", asks: "Does it answer what they ask?" },
	story: { label: "Right story", asks: "Is it the best story for this?" },
	honesty: { label: "Fair", asks: "Is your part said at its real size?" },
	specificity: {
		label: "Only for them",
		asks: "Could it go to nobody else?",
	},
	tone: { label: "Sounds like you", asks: "Would you say it like that?" },
};

/** Where an offer was found, the usual ones first. */
export const COMPANY_PAGE = "Company page";
export const SOURCES = [
	COMPANY_PAGE,
	"Job site",
	"Someone I know",
	"Recruiter",
] as const;

export const PROOFS = [
	"Confirmation by mail",
	"Confirmation page",
	"I sent it myself",
] as const;

export const REASONS = [
	"Not the work I want",
	"Too far",
	"Pays too little",
	"Too senior",
	"Too junior",
	"Not this company",
] as const;

/** Why the app asks before it goes on: `quiet` is the name on their list. */
export const quietSays = (company: string, quiet: string) =>
	nameKey(company) === nameKey(quiet)
		? `${quiet} is on your list of companies that must not learn that you are looking.`
		: `${company} may be ${quiet}, which must not learn that you are looking.`;
