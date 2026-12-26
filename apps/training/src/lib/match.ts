// Finds, among the exact words of a source, those an answer's sentence relies on: what the source panel
// marks when a chip is opened. Pure (no imports) so it runs under `node --test` (see match.test.ts).

const UNITS: Record<string, number> = {
	zero: 0,
	one: 1,
	two: 2,
	three: 3,
	four: 4,
	five: 5,
	six: 6,
	seven: 7,
	eight: 8,
	nine: 9,
	ten: 10,
	eleven: 11,
	twelve: 12,
	thirteen: 13,
	fourteen: 14,
	fifteen: 15,
	sixteen: 16,
	seventeen: 17,
	eighteen: 18,
	nineteen: 19,
	twenty: 20,
	thirty: 30,
	forty: 40,
	fifty: 50,
	sixty: 60,
	seventy: 70,
	eighty: 80,
	ninety: 90,
};

// Words that carry no evidence: grammar, filler from spoken captions, and the generic vocabulary of
// every fitness video ("study", "experiment", "training").
const STOP = new Set(
	`a about above actually after again all almost also am an and any are around as at basically be because been before
  being between both but by can could did do does doing done down during each even every few for from further get gets
  getting go going gonna got had has have having he her here him his how i if in into is it its itself just kind know
  like lot lots maybe me more most much my myself no nor not now of off ok okay on once only or other our out over own
  per pretty probably quite really right same say says said see she should so some something such than that the their
  them then there these they thing things think this those through to too under until up us very want was way we well
  were what when where which while who why will with would yeah you your yours video videos article
  experiment experiments study studies research data people guy guys mean means stuff point`.split(
		/\s+/,
	),
);

const IRREGULAR: Record<string, string> = {
	took: "take",
	taken: "take",
	taking: "take",
	takes: "take",
	did: "do",
	done: "do",
	doing: "do",
	does: "do",
	went: "go",
	gone: "go",
	goes: "go",
	ate: "eat",
	eaten: "eat",
	eating: "eat",
	grew: "grow",
	grown: "grow",
	growing: "grow",
	growth: "grow",
	built: "build",
	building: "build",
	gained: "gain",
	gains: "gain",
	reps: "rep",
	repetitions: "rep",
	repetition: "rep",
	sets: "set",
	grams: "gram",
	g: "gram",
	kilograms: "kg",
	kilogram: "kg",
	kilos: "kg",
	pounds: "lb",
	lbs: "lb",
	percent: "%",
	minutes: "minute",
	min: "minute",
	mins: "minute",
	seconds: "second",
	weeks: "week",
	weekly: "week",
	rir: "reserve",
	failing: "failure",
	fail: "failure",
};

/** "took" -> "take", "sets" -> "set", "trained" -> "train" (a crude stemmer is enough for matching). */
export function stem(w: string) {
	if (IRREGULAR[w]) return IRREGULAR[w];
	if (w.length > 5 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
	if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
	if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
	if (w.length > 4 && w.endsWith("es") && /(?:ch|sh|x|ss)es$/.test(w))
		return w.slice(0, -2);
	if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss"))
		return w.slice(0, -1);
	return w;
}

/** Lowercase text with spelled numbers turned into digits ("one to two sets" -> "1 to 2 sets"). */
export function normalize(text: string) {
	let s = text
		.toLowerCase()
		.replace(/[’']/g, "'")
		.replace(/(\d)\s*-\s*(\d)/g, "$1 to $2")
		.replace(/(\d),(\d{3})\b/g, "$1$2")
		.replace(/\b(\d+)°ree\b/g, "$1 degree");
	// "twenty five" -> 25, "one hundred" -> 100
	s = s.replace(
		/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[\s-]+(one|two|three|four|five|six|seven|eight|nine)\b/g,
		(_m, a: string, b: string) => String(UNITS[a] + UNITS[b]),
	);
	s = s.replace(/\b(one|a)\s+hundred\b/g, "100");
	s = s.replace(
		/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)\b/g,
		(w) => String(UNITS[w]),
	);
	// fractions: "6 and a half", "6 and 1/2", "6½", "6 point 5" -> 6.5; "a half", "1/2" -> 0.5
	s = s
		.replace(
			/\b(\d+)\s*(?:and\s+(?:a\s+half|1\/2)|½)/g,
			(_m, n: string) => `${n}.5`,
		)
		.replace(/\b(\d+)\s+point\s+(\d+)\b/g, "$1.$2")
		.replace(/\ba\s+half\b|(?<![\d/])1\/2\b|½/g, "0.5");
	return s.replace(/\bhalf\b/g, "0.5 half");
}

type Tok = { w: string; num: boolean };

/** Content tokens of a text: stemmed words that are not stop words, and numbers. */
export function tokens(text: string): Tok[] {
	const out: Tok[] = [];
	for (const m of normalize(text).matchAll(/\d+(?:\.\d+)?|%|[a-z]+/g)) {
		const raw = m[0];
		if (/^\d/.test(raw)) out.push({ w: raw.replace(/\.0+$/, ""), num: true });
		else if (raw === "%") out.push({ w: "%", num: false });
		else if (raw.length > 2 && !STOP.has(raw)) {
			const w = stem(raw);
			if (!STOP.has(w)) out.push({ w, num: false });
		}
	}
	return out;
}

// "1 to 2", "8 to 12 reps": number ranges are the strongest evidence a sentence carries.
function ranges(text: string) {
	return new Set(
		[
			...normalize(text).matchAll(
				/(\d+(?:\.\d+)?)\s*(?:to|or|and)\s*(\d+(?:\.\d+)?)/g,
			),
		].map((m) => `${m[1]}-${m[2]}`),
	);
}

/**
 * How much evidence a candidate sentence shares with a claim. Shared numbers weigh most (a small one,
 * like 1 or 2, less), then long or rare words; generic words count little.
 */
export function score(candidate: string, claim: string) {
	const want = tokens(claim);
	if (!want.length) return 0;
	const have = new Set(tokens(candidate).map((t) => t.w));
	let s = 0;
	let distinct = 0;
	const seen = new Set<string>();
	for (const t of want) {
		if (seen.has(t.w) || !have.has(t.w)) continue;
		seen.add(t.w);
		distinct++;
		if (t.num) s += Number(t.w) <= 2 ? 1.5 : 3;
		else s += t.w.length >= 7 ? 1.5 : 1;
	}
	for (const r of ranges(claim)) if (ranges(candidate).has(r)) s += 4;
	// one shared word is a coincidence, not evidence
	return distinct < 2 ? Math.min(s, 1) : s;
}

/** Splits a passage into sentences; unpunctuated auto captions are cut into ~18-word phrases. */
export function sentences(text: string) {
	const clean = text.replace(/\s+/g, " ").trim();
	if (!clean) return [];
	const parts = clean.split(/(?<=[.!?])\s+/);
	if (parts.length > 1 || clean.split(" ").length <= 30) return parts;
	const w = clean.split(" ");
	const out: string[] = [];
	for (let i = 0; i < w.length; i += 18) out.push(w.slice(i, i + 18).join(" "));
	return out;
}

/** The minimum score for a sentence to count as the evidence of a claim. */
export const MATCH_THRESHOLD = 3;

/** Index of the candidate that best supports the claim, or -1 when none scores above the threshold. */
export function bestMatch(
	candidates: string[],
	claim: string | undefined | null,
	threshold = MATCH_THRESHOLD,
) {
	if (!claim?.trim()) return -1;
	let best = -1;
	let top = threshold - 0.001;
	candidates.forEach((c, i) => {
		const s = score(c, claim);
		if (s > top) [top, best] = [s, i];
	});
	return best;
}

// Spoken-caption noise: tags like [Music], and "Mig" (auto captions' spelling of mg).
export function tidyCaption(text: string) {
	return text
		.replace(/\[(?:music|applause|laughter|laughs|inaudible|__)\]/gi, " ")
		.replace(/\b(\d+)\s*migs?\b/gi, "$1 mg")
		.replace(/\s+/g, " ")
		.trim();
}

/** Straight apostrophes and quotes to curly ones, as in the answer. */
export function curly(text: string) {
	return text
		.replace(/(^|[\s([{“‘-])"/g, "$1“")
		.replace(/"/g, "”")
		.replace(/(\p{L}|\p{N})'(?=\p{L}|\p{N})/gu, "$1’")
		.replace(/(^|[\s([{“-])'/g, "$1‘")
		.replace(/'/g, "’");
}

/**
 * A sentence as a short quote: a leading ellipsis when it starts mid-sentence (the case of the first
 * word is kept, so a fragment never reads like a new sentence), a trailing one when it stops mid-phrase.
 */
export function asQuote(sentence: string, max = 140) {
	let out = curly(tidyCaption(sentence)).replace(/\b(\d+)°ree\b/g, "$1-degree");
	if (out.length > max)
		out = `${out.slice(0, max - 2).replace(/\s+\S*$/, "")}…`;
	else if (out && !/[.!?…]["”’]?$/.test(out))
		out = `${out.replace(/[,;:]$/, "")}…`;
	return /^[a-z]/.test(out) ? `…${out}` : out;
}

/** The sentences of a transcript block as the player shows them: a short leading fragment of the
 * previous sentence ("tree. Sorry.") is dropped. */
export function blockSentences(text: string) {
	const list = text
		.split(/\n+/)
		.map((l) => l.trim())
		.filter(Boolean)
		.flatMap((l) => sentences(l));
	return list.length > 1 &&
		/^[a-z]/.test(list[0]) &&
		list[0].split(" ").length < 4
		? list.slice(1)
		: list;
}

// words that cannot end a quote: the thought obviously goes on ("so that's about", "then I walk all the")
const DANGLING =
	/^(?:a|an|the|to|of|at|in|on|for|with|and|or|but|so|about|than|like|is|are|was|that|that's|my|your|his|all|just|maybe|around|roughly|per)$/i;
const NUM_OR_UNIT =
	/^(?:\d[\d.,/]*%?|grams?|g|kg|kilos?|lbs?|pounds?|percent|%|mg|reps?|sets?|minutes?|seconds?|weeks?|days?|calories|kcal)[.,!?]?$/i;

/**
 * How many words of the next caption phrase belong to the highlighted one: an unpunctuated phrase
 * runs to the next pause, and never stops on a dangling word or before the number it introduces.
 */
export function tailWords(hit: string, next: string | undefined) {
	if (!next || /[.!?]$/.test(hit)) return 0;
	const words = next.split(" ");
	const stop = words.findIndex((w) => /[.!?,]$/.test(w));
	let n = stop >= 0 && stop < 8 ? stop + 1 : Math.min(6, words.length);
	while (
		n < words.length &&
		n < 12 &&
		!/[.!?,]$/.test(words[n - 1]) &&
		(DANGLING.test(words[n - 1]) || NUM_OR_UNIT.test(words[n]))
	)
		n++;
	return n;
}

/**
 * The evidence for an answer's sentence in one transcript block: the index of the sentence that backs
 * it, and how many words of the next one complete it.
 */
export function pickEvidence(
	parts: string[],
	context: string | undefined | null,
) {
	const hit = bestMatch(parts, context);
	return { hit, tail: hit >= 0 ? tailWords(parts[hit], parts[hit + 1]) : 0 };
}

/** The quoted text of a pick: the sentence plus the words of the next phrase that finish it. */
export function evidenceText(
	parts: string[],
	pick: { hit: number; tail: number },
) {
	if (pick.hit < 0) return "";
	const next = pick.tail
		? parts[pick.hit + 1]?.split(" ").slice(0, pick.tail).join(" ")
		: "";
	return next ? `${parts[pick.hit]} ${next}` : parts[pick.hit];
}
