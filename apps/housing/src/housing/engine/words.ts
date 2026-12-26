// Comparing words written by different people: without accents, capitals nor signs.

export const plain = (text: string) =>
	text
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();

/** Whether these words are in the text, whole and in this order. */
export const holds = (text: string, words: string) => {
	const looked = plain(words);
	return looked !== "" && ` ${plain(text)} `.includes(` ${looked} `);
};
