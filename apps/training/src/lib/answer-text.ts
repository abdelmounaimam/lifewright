// Text clean-ups the server applies to what the models write (pure, no imports, so it runs under
// `node --test`: see answer-text.test.ts).

const CITE =
	/\[\[([\p{L}\p{M}\p{N}_-]{1,140})(?:@(\d{1,3}:\d{2}(?::\d{2})?))?\]\]/u;

// Words that keep their capitals in a sentence-case title.
const KEEP_CASE =
	/^(?:[A-Z]{2,}s?|RDL|RIR|RPE|PPL|Smith|Bulgarian|Romanian|Bayesian|Zercher|JM|Pendlay|Seal|Larsen|Arnold|PEDs)$/;
/** "Training to Failure Explained" -> "Training to failure explained"; acronyms and names stay, and so
 * does a word that has its capital in `names` (the coach's name, the question as it was typed), the
 * first word of each sentence aside. */
export function sentenceCase(title: string, names = "") {
	const bare = (w: string) => w.replace(/['’]s$|[^\p{L}\p{M}\p{N}'-]/gu, "");
	const typed = new Set(
		names
			.replace(/(^|[.!?]\s+)\S+/g, "$1")
			.split(/\s+/)
			.map(bare),
	);
	return (
		title
			.split(" ")
			// "I" and "I'm" stay capital, like proper names and acronyms
			.map((w, i) =>
				i === 0 ||
				/^I(?:'|’|$)/.test(w) ||
				KEEP_CASE.test(w.replace(/[^\w']/g, "")) ||
				typed.has(bare(w))
					? w
					: w.toLowerCase(),
			)
			.join(" ")
	);
}

/**
 * The small model's reply as a chat title, or null when it is not one. A label the model adds
 * ("Chat title: Compare back exercises", "**Title:** ...") is removed before the case is fixed, and a
 * reply that still reads like a label is rejected (the sidebar keeps the question instead).
 */
export function cleanTitle(raw: string, names = ""): string | null {
	let t = raw
		.trim()
		.split("\n")[0]
		.replace(/[*_#`]/g, "")
		.replace(
			/^\s*(?:(?:chat|conversation|suggested|short)\s+)?title\s*[:\-–—]\s*/i,
			"",
		)
		.replace(/^["“'\s]+|["”'.\s]+$/g, "")
		.replace(/\s+/g, " ")
		.trim();
	if (!t || t.length > 60) return null;
	// still a label ("Topic: back exercises"): not a title
	if (/^[^:]{1,12}:/.test(t)) return null;
	t = t.charAt(0).toUpperCase() + t.slice(1);
	return sentenceCase(t, names);
}

// Years from 1990 to 2039 used as dates (not "2000 kcal"), and the phrasing of a change of view.
const DATED =
	/\b(?:19[89]\d|20[0-3]\d)\b(?!\s*(?:kcal|calories|cal|mg|g\b|kg|lbs?|steps|%))|\bused to\b|\bnow (?:says|recommends|thinks|argues|believes)\b|\b(?:view|views|position|stance|thinking) (?:has |have )?(?:changed|shifted|evolved)\b|\bchanged (?:his|her|their) (?:mind|view)\b/i;

// The sentences of a line, each with the citation tokens that close it ("Claim [[x]]. Next" or
// "Claim. [[x]] Next"). Abbreviations ("Dr. Mike", "vs. the") never end a sentence.
function lineSentences(line: string) {
	const out: string[] = [];
	const re = /[.!?]["”’)]*(?:\s*\[\[[^\]\n]+\]\])*(?=\s+["“(]?[A-Z])/g;
	let last = 0;
	for (const m of line.matchAll(re)) {
		const end = (m.index ?? 0) + m[0].length;
		if (
			/\b(?:Dr|Mr|Mrs|Ms|vs|e\.g|i\.e|etc|approx)\.$/i.test(
				line.slice(Math.max(0, (m.index ?? 0) - 6), (m.index ?? 0) + 1),
			)
		)
			continue;
		out.push(line.slice(last, end));
		last = end;
	}
	out.push(line.slice(last));
	return out.filter((s) => s.trim());
}

/**
 * Drops sentences that date a position of the coach but cite nothing ("From 2017 to 2021, they called
 * long rests a waste." followed by a chip for the 2021 revision only), then a heading left with nothing
 * under it. A list item that ends on a citation stays whole. Table rows, the "Applying this to you" section and "Not from your coach directly" lines stay.
 */
export function dropUncitedHistory(text: string) {
	const lines = text.split("\n");
	let section = "";
	const kept = lines.map((line) => {
		const t = line.trim();
		if (/^#{1,6}\s/.test(t)) {
			section = t;
			return line;
		}
		if (!t || t.startsWith("|")) return line;
		// an embedded video ("[[watch:ID@12:34|the 2019 setup]]") is a player, not a sentence about the coach
		if (/^(?:[-*+]\s+)?\[\[watch:[^\]\n]*\]\]$/.test(t)) return line;
		if (/applying this to you/i.test(section)) return line;
		if (
			/^(?:[-*+]\s+|\d+[.)]\s+)?(?:\*\*|_)?Not from (?:your|the) coach directly/i.test(
				t,
			)
		)
			return line;
		if (!DATED.test(t)) return line;
		const lead = /^\s*(?:[-*+]|\d+[.)])?\s*/.exec(line)?.[0] ?? "";
		const parts = lineSentences(line.slice(lead.length));
		// a list item that ends on a citation is sourced as a whole: the chip closes the item, and cutting
		// its opening sentence would leave the next one ("That led him to...") with nothing to refer to
		if (/^\s*(?:[-*+]|\d+[.)])\s/.test(line) && CITE.test(parts.at(-1) ?? ""))
			return line;
		const keep = parts.filter((s) => CITE.test(s) || !DATED.test(s));
		if (keep.length === parts.length) return line;
		if (!keep.length) return null;
		return lead + keep.map((s) => s.trim()).join(" ");
	});
	const out = kept.filter((l): l is string => l != null);
	// a heading followed only by blank lines and another heading (or the end) lost its content
	const clean = out.filter((l, i) => {
		if (!/^#{1,6}\s/.test(l.trim())) return true;
		const rest = out.slice(i + 1).find((x) => x.trim());
		return rest != null && !/^#{1,6}\s/.test(rest.trim());
	});
	const result = clean
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
	return result === text.trim() ? text : result;
}
