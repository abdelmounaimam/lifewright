// What code can say of a text before it leaves, without any opinion on how good it is: a fact that rests on
// nothing, a figure that nobody stated, a hole left in it, the name of another company, a sentence that
// another company already received, and what the person never wants to read under their name.

import type { Check, Claim } from "../contract";
import {
	hasWords,
	nameKey,
	namesCompany,
	namesIn,
	plain,
	type wanted,
} from "./names";

export type CheckedText = {
	words: string;
	question: string | null;
	maxChars: number | null;
	company: string;
	/** who wrote it: the assistant lists what it states of the person, the person knows it */
	writtenBy: "person" | "assistant";
	claims: readonly (Pick<Claim, "says"> & {
		fact:
			| (Pick<NonNullable<Claim["fact"]>, "title" | "confirmed"> & {
					/** the rest of what the fact says */
					more?: string;
			  })
			| null;
	})[];
};
export type Around = {
	/** the companies they know in the app, each once */
	companies: readonly ReturnType<typeof wanted>[];
	/** what companies already received (sentencesSent) */
	sent: SentSentences;
	never: readonly string[];
};
/** Who received each sentence, by the key of the company, with its name. */
export type SentSentences = ReadonlyMap<string, ReadonlyMap<string, string>>;

const HOLE =
	/\[[^\]\n]{1,80}\]|\{\{?[^{}\n]{1,80}\}\}?|<[a-z][^<>\n/]{1,60}>|_{3,}|\bX{2,}\b|lorem ipsum/i;
/** Only in capitals: "todo" is a word of Spanish and of Portuguese. */
const HOLE_WORD = /\b(?:TODO|TBD|TBC|FIXME)\b/;
/** A sentence shorter than this is a greeting or a form of words: everybody writes it twice. */
const SENTENCE_MIN = 45;

const short = (s: string, max = 90) =>
	s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;

/** The figures of a text: "12", "1,200", "3.5", "40". */
export const figuresOf = (text: string): string[] => [
	...new Set(
		[...text.matchAll(/\d+(?:[ \u00a0\u202f.,'’]\d+)*/g)].map((m) =>
			m[0]
				.replaceAll(/[ \u00a0\u202f'’]/g, "")
				// 1,200 and 1.200 are the same figure, 3.5 and 3,5 too
				.replaceAll(/[.,](?=\d{3}(?:\D|$))/g, "")
				.replaceAll(",", "."),
		),
	),
];

export const sentencesOf = (text: string): string[] =>
	text
		.split(/(?<=[.!?…])\s+|\n+/)
		.map((s) => s.trim())
		.filter((s) => s.length >= SENTENCE_MIN);

/** Every sentence that left, read once for all the texts that are checked. */
export function sentencesSent(
	texts: Iterable<{ company: string; words: string }>,
): SentSentences {
	const sent = new Map<string, Map<string, string>>();
	for (const { company, words } of texts)
		for (const sentence of sentencesOf(words)) {
			const key = plain(sentence);
			const who = sent.get(key) ?? new Map<string, string>();
			who.set(nameKey(company), company);
			sent.set(key, who);
		}
	return sent;
}

export function checksOf(text: CheckedText, around: Around): Check[] {
	const out: Check[] = [];
	const { words, claims, company, maxChars } = text;
	const add = (
		kind: Check["kind"],
		says: string,
		about: string | null = null,
	) => out.push({ kind, says, words: about });

	if (maxChars !== null && words.length > maxChars)
		add(
			"limit",
			`${words.length - maxChars} characters over the limit of ${maxChars}.`,
		);

	for (const c of claims) {
		if (!c.fact) {
			add("fact", "This fact rests on none of yours.", c.says);
			continue;
		}
		if (!c.fact.confirmed)
			add("fact", "It rests on a fact you did not confirm.", c.says);
		const known = new Set(
			figuresOf(`${c.fact.title}\n${c.fact.more ?? ""}\n${company}`),
		);
		const other = figuresOf(c.says).filter((figure) => !known.has(figure));
		if (other.length)
			add("fact", `Your fact does not say ${other.join(" nor ")}.`, c.says);
	}
	if (!claims.length && text.writtenBy === "assistant")
		add("fact", "No fact is listed: what it says of you rests on nothing.");

	const stated = new Set(
		[...claims.map((c) => c.says), text.question ?? "", company].flatMap(
			figuresOf,
		),
	);
	for (const figure of figuresOf(words))
		if (!stated.has(figure))
			add("number", "This figure is in none of the facts listed.", figure);

	const hole = HOLE.exec(words) ?? HOLE_WORD.exec(words);
	if (hole) add("placeholder", "Something is still to fill in.", hole[0]);

	const own = nameKey(company);
	const named = namesIn(words);
	const claimed = claims.filter((c) => c.fact).map((c) => namesIn(c.says));
	for (const other of around.companies) {
		if (other.key.length < 3 || !namesCompany(named, other)) continue;
		if (hasWords(own, other.key)) continue;
		// a former employer may be followed too
		if (claimed.some((c) => namesCompany(c, other))) continue;
		add("company", "It names another company.", other.name);
	}

	for (const sentence of sentencesOf(words)) {
		const where = [...(around.sent.get(plain(sentence)) ?? [])].find(
			([key]) => key !== own,
		)?.[1];
		if (where)
			add(
				"reused",
				`${where} already received this sentence as it is.`,
				short(sentence),
			);
	}

	for (const never of around.never) {
		const found = /[\p{L}\p{N}]/u.test(never)
			? hasWords(words, never)
			: words.includes(never);
		if (found) add("never", "You never want this in a text.", never);
	}
	return out;
}
