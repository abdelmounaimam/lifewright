// What a subject of knowledge/ holds: the texts of the people someone trusts, and what each text says,
// statement by statement, with its place and the exact words. `pnpm lw know` (tools/know) makes and
// checks these files; an app receives one KnowledgePack, which has everything but the texts.
//
// No node import here: an app may read this file too.

import { z } from "zod";

import { isLocale } from "./profile.ts";

const words = z.string().trim().min(1);

/** A subject is a folder and a word typed in commands: plain letters. */
export const SUBJECT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The topics and texts are named in the language of the person, whatever its script. */
const NAME = /^[\p{L}\p{M}\p{N}]+(?:[-_][\p{L}\p{M}\p{N}]+)*$/u;

const isDate = (v: string) => {
	const [, year, month = "01", day = "01"] =
		/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(v) ?? [];
	if (!year) return v === "unknown";
	const iso = `${year}-${month}-${day}`;
	const date = new Date(`${iso}T00:00:00Z`);
	return (
		!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso
	);
};

/** `subject.json`: what was decided with the person before anything was read. */
export const subjectSchema = z.strictObject({
	version: z.literal(1),
	name: words,
	/** why these sources and not others */
	why: words,
	/** the statements are written in it, whatever the language of the texts */
	language: z.string().refine(isLocale, "not a language tag"),
	/** the closed list: a statement belongs to one of them. Each with a line that says what goes there */
	topics: z
		.record(z.string().regex(NAME, "words joined by dashes"), words)
		.refine((t) => Object.keys(t).length > 0, "no topic yet"),
	/** whom the person chose to follow. Anyone else who speaks in the texts is a guest */
	voices: z.array(z.strictObject({ name: words, who: words })).min(1),
	/** what the sources do not say, or what was left out: here the assistant must not fill in */
	notCovered: z.array(words),
});
export type Subject = z.infer<typeof subjectSchema>;

export const TEXT_KINDS = [
	"video",
	"article",
	"book",
	"document",
	"notes",
] as const;

/** The head of `texts/<id>.md`. */
export const textHeadSchema = z.strictObject({
	id: z.string().regex(/^[\p{L}\p{M}\p{N}_-]+$/u, "letters, numbers, dashes"),
	title: words,
	/** the voice that speaks, unless a statement names someone else */
	author: words,
	/** when it was said, as far as it is known: a year, a month, a day. Not when it was collected */
	date: z
		.string()
		.refine(isDate, 'not a date: 2026, 2026-01, 2026-01-31 or "unknown"'),
	/** empty for a file of the person */
	link: z.union([z.literal(""), z.url({ protocol: /^https?$/ })]),
	kind: z.enum(TEXT_KINDS),
	/** how it was obtained, and what may be wrong in it because of that */
	obtained: words,
	/** what its author wrote about it: it names who speaks */
	about: words.optional(),
});
export type TextHead = z.infer<typeof textHeadSchema>;

export const STATEMENT_KINDS = [
	/** what to do */
	"advice",
	/** a way of doing it, complete enough to apply: every step, every term of the formula */
	"method",
	/** a finding, a figure */
	"fact",
	/** a mistake to avoid, a danger */
	"warning",
	/** a general truth the rest follows from */
	"principle",
	/** a taste, a belief, a prediction */
	"opinion",
] as const;

export const statementSchema = z.strictObject({
	/** `<text>#<number>` */
	id: words,
	topic: words,
	/** what is said, in other words, understandable without the text */
	says: words,
	/** where: the stamp of a block, without its brackets */
	place: words,
	/** the exact words that prove it */
	quote: words,
	kind: z.enum(STATEMENT_KINDS),
	/** who says it, when it is not the author of the text */
	voice: words.optional(),
	/** for whom or when it holds, when the text says so */
	for: words.optional(),
	/** the question a person would ask, that this answers */
	question: words,
	/** other words they would type, that are not above */
	words: z.array(words).min(1),
	/** the later statement of the same voice that says otherwise */
	replacedBy: words.optional(),
});
export type Statement = z.infer<typeof statementSchema>;

/** `statements/<id>.json`: what one text says. */
export const distilledSchema = z.strictObject({
	version: z.literal(1),
	id: words,
	/** what it is about, what it concludes; why it has no statement when it has none */
	summary: words,
	statements: z.array(statementSchema),
});
export type Distilled = z.infer<typeof distilledSchema>;

/** `questions.json`: does the search find what a person would ask for? */
export const questionsSchema = z
	.array(
		z.strictObject({
			question: words,
			/** the two to five words they would search with */
			search: words,
			/** the statements, or the texts, that answer it. One of them is enough */
			answers: z.array(words).min(1),
		}),
	)
	.min(1);

/** A subject without its texts: what an app holds, and what a search reads. */
export const knowledgePackSchema = z.strictObject({
	version: z.literal(1),
	subject: subjectSchema,
	texts: z.array(
		textHeadSchema.omit({ about: true }).extend({ summary: words }),
	),
	statements: z.array(statementSchema),
	/** SYNTHESIS.md */
	synthesis: z.string(),
});
export type KnowledgePack = z.infer<typeof knowledgePackSchema>;

/** The text a statement comes from. */
export const textOf = (statement: string) => statement.split("#")[0];

/** What does not hold together in a pack whose shape is right: an app takes none of it then. */
export function packProblems({
	subject,
	texts,
	statements,
}: KnowledgePack): string[] {
	const problems: string[] = [];
	const known = new Set(texts.map((t) => t.id));
	const ids = new Set(statements.map((s) => s.id));
	if (!statements.length) problems.push("it has no statement");
	if (known.size < texts.length) problems.push("a text is there twice");
	if (ids.size < statements.length) problems.push("a statement is there twice");
	for (const s of statements) {
		if (!known.has(textOf(s.id))) problems.push(`${s.id}: its text is missing`);
		if (!Object.hasOwn(subject.topics, s.topic))
			problems.push(`${s.id}: "${s.topic}" is not a topic`);
		if (s.replacedBy && !ids.has(s.replacedBy))
			problems.push(`${s.id}: there is no statement ${s.replacedBy}`);
	}
	return problems;
}

/** Whether one date is before another, as far as both are known: 2024 is not before 2024-05. */
export function isBefore(a: string, b: string) {
	if (a === "unknown" || b === "unknown") return false;
	const known = Math.min(a.length, b.length);
	return a.slice(0, known) < b.slice(0, known);
}

/** The address of a place: a video opens at the second, a document at its page. */
export function linkAt(link: string, place: string) {
	if (!link) return "";
	const url = new URL(link);
	if (/^[\d:]+$/.test(place) && url.hostname.endsWith("youtube.com"))
		url.searchParams.set("t", `${secondsOf(place)}s`);
	const [, page] = /^p\. (\d+)$/.exec(place) ?? [];
	if (page) url.hash = `page=${page}`;
	return url.href;
}

/** "1:02:30" or "62:30", in seconds. */
export const secondsOf = (stamp: string) =>
	stamp.split(":").reduce((total, part) => total * 60 + Number(part), 0);
