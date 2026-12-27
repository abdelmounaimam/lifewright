// Comparing words written by different people: without accents, capitals nor signs.

export const plain = (text: string) =>
	text
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();

/** The first line that says something, without its links, cut at a word: what to call a pasted message. */
export function beginning(text: string, max: number): string | null {
	for (const typed of text.split("\n")) {
		const line = typed
			.replace(/(?:https?:\/\/|\bwww\.)\S+/gi, " ")
			.replace(/\s+/g, " ")
			.trim();
		if (!/[\p{L}\p{N}]{2}/u.test(line)) continue;
		return line.length <= max
			? line
			: `${line.slice(0, max).replace(/[\s,;:.]+\S*$/, "")}…`;
	}
	return null;
}

/** "18:30", "6pm", "6.30 pm", "18h30", "18 Uhr", "half past two", "noon". An amount or "within 48h" is none. */
const HOUR =
	/(?<![\d.,:])(?:(?:[01]?\d|2[0-3]):[0-5]\d(?!\d)|(?:1[0-2]|0?[1-9])(?:[.:][0-5]\d)?\s?(?:am|pm|a\.m\.|p\.m\.)(?!\p{L})|(?:[01]?\d|2[0-3])\s?(?:h(?:[0-5]\d)?|uhr|o['’]clock)(?![\p{L}\d]))|\b(?:noon|midday|half past \p{L}+|quarter (?:past|to) \p{L}+)\b/iu;
export const namesHour = (text: string) => HOUR.test(text);

/** Whether each word looked for is somewhere in these texts, in any order, even its beginning alone. */
export function finds(texts: readonly (string | null)[], looked: string) {
	const text = plain(texts.filter(Boolean).join(" "));
	return plain(looked)
		.split(" ")
		.every((w) => text.includes(w));
}

/** Whether these words are in the text, whole and in this order. */
export const holds = (text: string, words: string) => {
	const looked = plain(words);
	return looked !== "" && ` ${plain(text)} `.includes(` ${looked} `);
};
