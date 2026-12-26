// The zakat card's engine message, broken into short labelled lines instead of one paragraph.

import { glueNumbers } from "./money";

export type ZakatLine = {
	label: string | null;
	text: string;
	sub: ZakatLine[];
};

/**
 * The engine's zakat message, one sentence per line: "Label: text" sentences get their label in bold,
 * and a sentence that opens a group ("With the debt deducted (…): Silver nisab (…): below it.") keeps
 * the labelled sentences after it indented under it. The first plain sentence is the summary.
 */
export function zakatLines(message: string) {
	const sentences = glueNumbers(message)
		.split(/(?<=\.)\s+(?=\p{Lu})/u)
		.map((s) => s.trim())
		.filter(Boolean);
	const labelled = (s: string) => {
		const m = /^([^:]{2,60}):\s+(.+)$/su.exec(s);
		return m ? { label: m[1], text: m[2] } : { label: null, text: s };
	};
	const summary =
		sentences.length > 1 && !labelled(sentences[0]).label
			? sentences.shift()
			: undefined;
	const lines: ZakatLine[] = [];
	let group: ZakatLine | null = null;
	for (const s of sentences) {
		const l = labelled(s);
		if (!l.label) {
			group = null;
			lines.push({ ...l, sub: [] });
			continue;
		}
		const inner = labelled(l.text);
		if (inner.label) {
			group = { label: l.label, text: "", sub: [{ ...inner, sub: [] }] };
			lines.push(group);
		} else if (group) group.sub.push({ ...l, sub: [] });
		else lines.push({ ...l, sub: [] });
	}
	return { summary, lines };
}
