// Running text keeps Inter's proportional figures (tabular ones widen its hyphens: "semi-skimmed"), but a
// number needs tabular digits: with a proportional "1", the narrow no break space some languages group
// thousands with ("1,900") reads as nothing. So the numbers of a line are cut out and set in tabular
// figures.

/** A run of digits, with its decimal separator and whatever groups its thousands. */
const NUMBER_RUN = /(\d(?:[\d.,]*\d|[\u00a0\u202f'’](?=\d{3}))*)/;

/** "925 of 1,900 kcal" -> ["925", " of ", "1,900", " kcal"], each part marked number or text. */
export function numberRuns(text: string): { text: string; number: boolean }[] {
	return text
		.split(NUMBER_RUN)
		.map((t, i) => ({ text: t, number: i % 2 === 1 }))
		.filter((p) => p.text !== "");
}
