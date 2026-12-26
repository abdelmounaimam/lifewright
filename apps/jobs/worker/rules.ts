// What a rule can decide without reading the text of an offer: its title, its place, its pay when it says
// it. The reasons are those of the judge (module.json), so that the person sees one count for each.

import type { Search } from "#/jobs/contract";
import { hasWords, plain } from "#/jobs/engine/names";

import type { Posting } from "./boards";

export type Reason = "another kind of work" | "too far" | "pays too little";
export type Rules = Pick<Search, "work" | "places" | "remote" | "payFloor"> & {
	/** the currency of the floor */
	currency: string;
};

/** Words of a title that say how senior a job is, or nothing at all: alone, they are not the work. */
const NOT_THE_WORK = new Set(
	"senior junior lead head chief principal staff associate assistant intern internship trainee graduate manager director officer specialist expert consultant full part time freelance contract temporary permanent remote hybrid the and for with from des les pour avec und der die das mit para con del".split(
		" ",
	),
);
const wordsOf = (s: string) => plain(s).split(" ").filter(Boolean);
/** One word that begins with another this long is of its family: "design" and "designer". */
const SAME_START = 5;
/** Under this, two words that begin alike have nothing in common. */
const STEM = 4;
/** What a trade ends with, and the words of its family, in the languages that boards are mostly written in. */
const ENDINGS = new Set([
	"",
	..."s es e y ies r rs er ers or ors ing ings ed ist ists ian ians ician iat ic ics al ive ion ions ation ations ment ments ant ants ent ents ance ence age yst ysts ysis ytic ytics eur eurs euse euses rice rices ier iers iere ieres ement erie erin erinnen ung ador adora".split(
		" ",
	),
]);
const single = (word: string) => word.replaceAll(/(.)\1/gu, "$1");

/** "engineer" and "engineering", "accountant" and "accounting", "développeur" and "developer" are the same
 * work; "support" and "supply" are not. */
function alike(a: string, b: string): boolean {
	const [short, long] = a.length < b.length ? [a, b] : [b, a];
	if (long === short || long === `${short}s`) return true;
	if (short.length >= SAME_START && long.startsWith(short)) return true;
	const [x, y] = [single(a), single(b)];
	for (let i = STEM; x.slice(0, i) === y.slice(0, i); i++) {
		if (ENDINGS.has(x.slice(i)) && ENDINGS.has(y.slice(i))) return true;
		if (i >= Math.min(x.length, y.length)) break;
	}
	return false;
}

/** Whether a title may be the work they look for. Nothing said: every title may be. */
export function mayBeTheWork(title: string, work: readonly string[]): boolean {
	const said = work.map((w) => {
		const all = wordsOf(w);
		const own = all.filter((x) => x.length > 2 && !NOT_THE_WORK.has(x));
		// "Manager" alone is all they said: it counts then
		return own.length ? own : all;
	});
	const looked = said.flat();
	if (!looked.length) return true;
	const has = wordsOf(title);
	return looked.some((w) => has.some((t) => alike(w, t)));
}

const FROM_HOME =
	/\b(?:remote|from home|work from anywhere|télétravail|homeoffice)\b/i;

type Where = Pick<Posting, "place" | "remote" | "title">;
const saysHome = (p: Where) =>
	p.remote === "remote" ||
	(p.remote === null && FROM_HOME.test(`${p.title} ${p.place ?? ""}`));

/** Whether what is written says that the place suits them. */
export const surelyThere = (p: Where, { places, remote }: Rules): boolean =>
	(remote !== "no" && saysHome(p)) ||
	places.some((place) => hasWords(p.place ?? "", place));

/** What an offer does not say never leaves it out, and no rule knows that Lyon is in France: a place that has
 * none of their words is for the judge. Only what they said of working from home is decided here. */
export function inReach(p: Where & { text: string }, rules: Rules): boolean {
	if (rules.remote === "only")
		return saysHome(p) || (p.remote === null && FROM_HOME.test(p.text));
	return rules.remote !== "no" || !saysHome(p) || surelyThere(p, rules);
}

export function whyNot(p: Posting, rules: Rules): Reason | null {
	if (!mayBeTheWork(p.title, rules.work)) return "another kind of work";
	if (!inReach(p, rules)) return "too far";
	const top = p.pay?.max ?? p.pay?.min ?? null;
	if (
		rules.payFloor !== null &&
		top !== null &&
		p.pay?.currency === rules.currency &&
		top < rules.payFloor
	)
		return "pays too little";
	return null;
}
