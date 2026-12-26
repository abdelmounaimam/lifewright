// Names as they are compared, never as they are shown.

const LEGAL =
	/\b(?:inc|ltd|llc|limited|gmbh|ag|sa|sas|sarl|srl|bv|nv|plc|ab|oy|as|aps|spa|kk|pty|co|corp|corporation|company)\b/g;

/** Lower case, without accents nor punctuation. */
export const plain = (s: string): string =>
	s
		.normalize("NFD")
		.replaceAll(/\p{M}/gu, "")
		.toLowerCase()
		.replaceAll(/[^\p{L}\p{N}]+/gu, " ")
		.trim();

/** "Northwind Ltd." and "NORTHWIND" are the same company, "Finch & Co" and "Finch and Co" too. */
export function nameKey(name: string): string {
	const words = plain(
		name
			.replaceAll("&", " and ")
			// "S.A." is written "SA" too
			.replaceAll(/(?<!\p{L})(?:\p{L}\.){2,}/gu, (initials) =>
				initials.replaceAll(".", ""),
			),
	);
	const short = words
		.replaceAll(LEGAL, " ")
		.replaceAll(/\s+/g, " ")
		.trim()
		// "Finch & Co" is "Finch"
		.replace(/ and$/, "");
	return short || words || name.trim().toLowerCase();
}

const COUNTRIES = (() => {
	const names = new Intl.DisplayNames(["en"], {
		type: "region",
		fallback: "none",
	});
	const letters = Array.from({ length: 26 }, (_, i) =>
		String.fromCodePoint(65 + i),
	);
	return letters.flatMap((a) =>
		letters.flatMap((b) => plain(names.of(a + b) ?? "") || []),
	);
})();
/** What a company adds to its name for one of its houses. Alone, none of it is a name. */
const HOUSES = [
	...COUNTRIES,
	..."group groupe gruppe grupo holding holdings international global worldwide europe emea uk usa us the and".split(
		" ",
	),
].sort((a, b) => b.length - a.length);

/** The name without what says which house of the company it is. */
function familyKey(name: string): string {
	const key = nameKey(name);
	let left = ` ${key} `;
	for (const house of HOUSES)
		while (left.includes(` ${house} `)) left = left.replace(` ${house} `, " ");
	left = left.trim();
	// "Air France" is not every "Air"
	return left.length > 3 ? left : key;
}

/** Whether two names may be those of one company or of its houses: "Northwind France" and "Northwind", "North
 * Wind" and "Northwind". Loose on purpose: it is for a question to the person, never for a decision. */
export function maybeSame(a: string, b: string): boolean {
	const [x, y] = [familyKey(a), familyKey(b)];
	return (
		nameKey(a).replaceAll(" ", "") === nameKey(b).replaceAll(" ", "") ||
		x.replaceAll(" ", "") === y.replaceAll(" ", "") ||
		hasWords(x, y) ||
		hasWords(y, x)
	);
}

/** A text as names are looked for in it: its words, and whether each begins with a small letter. */
export const namesIn = (text: string) =>
	[
		...text
			.normalize("NFD")
			.replaceAll(/\p{M}/gu, "")
			.replaceAll("&", " and ")
			.matchAll(/[\p{L}\p{N}]+/gu),
	].map(([word]) => ({
		word: word.toLowerCase(),
		small: /^\p{Ll}/u.test(word),
	}));

/** A company as it is looked for in many texts. */
export const wanted = (name: string) => {
	const key = nameKey(name);
	// "linear" in a sentence is not the company Linear; "Linear" and "LINEAR" may be
	return { name, key, words: key.split(" "), asName: !/^\p{Ll}/u.test(name) };
};

export const namesCompany = (
	text: ReturnType<typeof namesIn>,
	{ words, asName }: ReturnType<typeof wanted>,
): boolean =>
	text.some(
		({ small }, i) =>
			!(asName && small) && words.every((w, n) => text[i + n]?.word === w),
	);

/** Whether a text has these words, whole and in this order. */
export const hasWords = (text: string, words: string): boolean => {
	const w = plain(words);
	return w !== "" && ` ${plain(text)} `.includes(` ${w} `);
};
