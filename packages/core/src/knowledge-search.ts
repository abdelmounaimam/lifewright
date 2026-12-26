// The search in what was distilled, and the two ways of comparing words it needs. The command and the
// apps use the same one: a question finds the same answers on the computer and on the phone.
//
// It must work in every language, so there is no list of common words, no stemming and no [a-z]. What
// takes their place: rare words weigh more (BM25), and a long word also finds the words it begins.

import {
	type KnowledgePack,
	type Statement,
	type TextHead,
	textOf,
} from "./knowledge.ts";

/** Scripts written without a space between the words. */
const SPACELESS =
	"\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Thai}\\p{scx=Lao}\\p{scx=Khmer}\\p{scx=Myanmar}";
const spaceless = new RegExp(`[${SPACELESS}]`, "u");
const spaceBetweenSpaceless = new RegExp(
	`(?<=[${SPACELESS}]) (?=[${SPACELESS}])`,
	"gu",
);

/** Two pieces of the same sentence: with a space, except where the script has none. */
export const joinWords = (a: string, b: string) =>
	!a || !b || (spaceless.test(a.slice(-1)) && spaceless.test(b[0]))
		? a + b
		: `${a} ${b}`;

/** The same words give the same text, whatever the case, punctuation, line ends and hidden characters. */
export const plain = (text: string) =>
	text
		.normalize("NFKC")
		.toLowerCase()
		.replace(/\p{Cf}/gu, "")
		.replace(/[^\p{L}\p{M}\p{N}\p{Sc}%]+/gu, " ")
		.replaceAll(" %", "%")
		.trim()
		.replace(spaceBetweenSpaceless, "");

/** Whether these exact words are there, as whole words: "legal to do" is not in "illegal to do". */
export function holdsQuote(text: string, quote: string) {
	const inside = plain(text);
	const wanted = plain(quote);
	if (!wanted) return false;
	const cut = (before: string, after: string) =>
		before !== "" &&
		after !== "" &&
		![before, after].some((c) => c === " " || spaceless.test(c));
	for (
		let at = inside.indexOf(wanted);
		at >= 0;
		at = inside.indexOf(wanted, at + 1)
	) {
		const end = at + wanted.length;
		if (
			!cut(inside.slice(at - 1, at), wanted[0]) &&
			!cut(wanted.slice(-1), inside.slice(end, end + 1))
		)
			return true;
	}
	return false;
}

const segmenter = new Intl.Segmenter("en", { granularity: "word" });

/** The words of a text, as written. Where there is no space, a dictionary cuts them. */
export const wordsOf = (text: string) =>
	(text.normalize("NFC").match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).flatMap((run) =>
		spaceless.test(run)
			? [...segmenter.segment(run)]
					.filter((s) => s.isWordLike)
					.map((s) => s.segment)
			: [run],
	);

/**
 * One form for the ways a word is written: case, accents, wide letters, the vowels that Arabic and
 * Hebrew may leave out, the Arabic article. The marks of the other scripts change the word: they stay.
 */
const fold = (word: string) =>
	word
		.normalize("NFKC")
		.toLowerCase()
		.normalize("NFD")
		.replace(
			/[\u0300-\u036f]|[\u0591-\u05c7]|\u0640|[\u064b-\u065f]|\u0670|\p{Cf}/gu,
			"",
		)
		.normalize("NFC")
		.replace(/^(?:[وفبك]?ال|لل)(?=\p{L}{3})/u, "");

/** From how many letters a word may find a longer one: a syllable or an idea says more than a letter. */
const enoughLetters = (word: string) =>
	spaceless.test(word) || /\p{scx=Hangul}/u.test(word)
		? 2
		: /[\p{scx=Arabic}\p{scx=Hebrew}]/u.test(word)
			? 3
			: 4;

/**
 * How much a word found counts for the word asked: itself, or one that only ends differently, as
 * "change", "changes" and "changing" do. Numbers never do: 20 is not 200.
 */
function likeness(asked: string, found: string) {
	if (asked === found) return 1;
	if (asked[0] !== found[0] || /\p{N}/u.test(asked + found)) return 0;
	let same = 1;
	while (same < asked.length && asked[same] === found[same]) same++;
	const least = enoughLetters(asked);
	const ends = [asked.length - same, found.length - same];
	if (same < least || Math.max(...ends) > 3) return 0;
	return Math.min(...ends) === 0 ? 0.7 : same > least ? 0.5 : 0;
}

const compare = (name: string) => plain(name);

/** Who speaks in a statement, and what the reader must know before believing it. */
export function standing(
	statement: Statement,
	text: TextHead,
	pack: KnowledgePack,
) {
	const voice = statement.voice ?? text.author;
	return {
		voice,
		guest: !pack.subject.voices.some((v) => compare(v.name) === compare(voice)),
		/** the last word of the same voice on it, when this is not it */
		latest: latestOf(statement, pack),
	};
}

function latestOf(statement: Statement, pack: KnowledgePack) {
	let latest: Statement | undefined;
	const seen = new Set([statement.id]);
	for (
		let next = statement.replacedBy;
		next && !seen.has(next);
		next = latest?.replacedBy
	) {
		seen.add(next);
		latest = pack.statements.find((s) => s.id === next);
	}
	return latest;
}

export type Found = { statement: Statement; score: number };

/** Reads the statements once, then answers any number of searches. */
export function makeSearch(pack: KnowledgePack) {
	const texts = new Map(pack.texts.map((t) => [t.id, t]));
	/** for each word, how much each statement holds of it */
	const holds = new Map<string, Map<number, number>>();
	const lengths = pack.statements.map((s, i) => {
		let length = 0;
		const read = (text: string, weight: number) => {
			for (const word of wordsOf(text).map(fold)) {
				let where = holds.get(word);
				if (!where) holds.set(word, (where = new Map()));
				where.set(i, (where.get(i) ?? 0) + weight);
				length += weight;
			}
		};
		read([s.says, s.for ?? "", s.question, ...s.words].join("\n"), 1);
		// where it was said helps, less than what was said
		read(
			`${s.topic} ${pack.subject.topics[s.topic] ?? ""} ${texts.get(textOf(s.id))?.title ?? ""} ${s.voice ?? ""}`,
			0.3,
		);
		return length;
	});
	const count = pack.statements.length;
	const average = lengths.reduce((a, b) => a + b, 0) / (count || 1);
	const yearOf = (s: Statement) =>
		Number.parseInt(texts.get(textOf(s.id))?.date ?? "", 10);
	const newest = Math.max(
		...pack.statements.map(yearOf).filter((y) => !Number.isNaN(y)),
	);
	const trust = pack.statements.map((s) => {
		const text = texts.get(textOf(s.id));
		const age = Math.min(newest - yearOf(s) || 0, 10);
		return (
			(1 - 0.02 * age) *
			(s.replacedBy ? 0.5 : 1) *
			(text && standing(s, text, pack).guest ? 0.8 : 1)
		);
	});

	return (query: string) => {
		const asked = [...new Set(wordsOf(query).map(fold))];
		const unknown: string[] = [];
		const scores = new Map<number, { score: number; matched: number }>();
		let total = 0;
		for (const word of asked) {
			const found = new Map<number, number>();
			for (const [other, where] of holds) {
				const like = likeness(word, other);
				if (like)
					for (const [i, n] of where)
						found.set(i, (found.get(i) ?? 0) + n * like);
			}
			if (!found.size) {
				unknown.push(word);
				continue;
			}
			const rare = Math.log(
				1 + (count - found.size + 0.5) / (found.size + 0.5),
			);
			total += rare;
			for (const [i, n] of found) {
				const so = scores.get(i) ?? { score: 0, matched: 0 };
				so.score +=
					(rare * n * 2.2) / (n + 1.2 * (0.25 + (0.75 * lengths[i]) / average));
				so.matched += rare;
				scores.set(i, so);
			}
		}
		const found: Found[] = [...scores]
			.map(([i, { score, matched }]) => ({
				statement: pack.statements[i],
				// a statement that has all the words comes before one that repeats a single one
				score: score * (matched / total) ** 2 * trust[i],
			}))
			.sort((a, b) => b.score - a.score);
		return { found, unknown };
	};
}

/** The newest first; what has no date comes last. */
export const byDate = (a: TextHead, b: TextHead) => {
	const known = (t: TextHead) => (t.date === "unknown" ? "" : t.date);
	return (
		known(b).localeCompare(known(a)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
	);
};
