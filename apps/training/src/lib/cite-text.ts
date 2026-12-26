// Turns the agent's citation tokens ([[ID@12:34]], [[article-slug]]) into markdown links the renderer
// draws as chips. Pure (no imports) so it runs under `node --test` (see cite-text.test.ts).

export const CITE_HOST = "https://cite.invalid/";
const TOKEN =
	/\[\[([\p{L}\p{M}\p{N}_-]{1,140})(?:@(\d{1,3}:\d{2}(?::\d{2})?))?\]\]/gu;
// a run of adjacent tokens, then the punctuation that closes the sentence, if any
const RUN = /((?:\[\[[^\]\n]+\]\])+)([.,;:!?]+(?=\s|$))?/g;
// Words after which a token is the object of the sentence ("see [[x]].", "starting at [[x]].",
// "watch [[x]] and..."): the chip must then name the video, and the punctuation stays after it.
const NOUN_BEFORE =
	/(?:^|[^\p{L}])(?:see|watch|watching|rewatch|check out|video|videos|clip|article|section|segment|moment|starting at|starts at|start at|begins at|from|breakdown|tier list|discussion|explains|covers)$/iu;
// Grammar words that make the token a noun only mid-sentence ("at [[x]] he says"): at the end of a
// clause ("wide enough to stand on [[x]].", "than she needs to [[x]].") the token is a footnote.
const WEAK_BEFORE =
	/(?:^|[^\p{L}])(?:in|at|into|to|of|on|under|around|via|with|and|or|than|is|are|was|this|that|the|his|its|says|said)$/iu;
const WJ = "⁠"; // word joiner: the chip never wraps alone to the start of a line

export type CiteFlags = { title: boolean; again: boolean };

export function prepare(text: string, streaming: boolean) {
	let src = text;
	// While streaming, a half-written token at the end stays hidden until it completes.
	if (streaming) {
		src = src.replace(/\[\[[^\]\n]{0,420}\]?$/, "");
		// nor does the marker of a list item, heading or table row whose words have not arrived yet (a
		// lone bullet dot under the last line)
		src = src.replace(/\n[ \t]*(?:[-*+]|\d+[.)]|#{1,6}|\|)[ \t]*$/, "\n");
	}
	// A rank copied from a ranked video ("Squat [#1]") reads like a footnote: write it as "(#1)".
	src = src.replace(/\[#(\d{1,3})\](?!\()/g, "(#$1)");
	src = collapseRepeats(src);
	// Chips carry their own left margin: drop the space before them (never at a line start, where it is
	// list or table syntax).
	src = src.replace(/(?<=[\p{L}\p{N}).,;:!?%”"’'*_])[ \t]+(?=\[\[)/gu, "");
	src = src.replace(
		RUN,
		(
			_m: string,
			run: string,
			punct: string | undefined,
			offset: number,
			whole: string,
		) => {
			const before = whole.slice(Math.max(0, offset - 40), offset);
			const glued = before.length > 0 && !/\s$/.test(before);
			const tail = before.replace(/[*_]+$/, "");
			const noun = NOUN_BEFORE.test(tail) || (!punct && WEAK_BEFORE.test(tail));
			if (noun) {
				// "see [[x]]." -> "see ▶ Title · 06:03." : a titled chip, the period stays after it
				return `${glued ? " " : ""}${run.replace(/\]\]/g, "|title]]")}${punct ?? ""}`;
			}
			// After a complete clause, put the chip after the punctuation that follows, like Perplexity:
			// "every step [12:13] ." becomes "every step. [12:13]", and a chip never orphans a period.
			return `${punct ?? ""}${glued ? WJ : ""}${run}`;
		},
	);
	const seen = new Set<string>();
	return src.replace(
		/\[\[([\p{L}\p{M}\p{N}_-]{1,140})(?:@(\d{1,3}:\d{2}(?::\d{2})?))?(\|title)?\]\]/gu,
		(_m, id: string, t: string | undefined, title: string | undefined) => {
			const flags = [title ? "title" : "", seen.has(id) ? "again" : ""]
				.filter(Boolean)
				.join(",");
			seen.add(id);
			return `[${t ?? "source"}](${CITE_HOST}${encodeURIComponent(id)}/${t ?? "-"}${flags ? `?f=${flags}` : ""})`;
		},
	);
}

export function parseCiteHref(href: string) {
	if (!href.startsWith(CITE_HOST)) return null;
	const [path, query = ""] = href.slice(CITE_HOST.length).split("?");
	const [id, t] = path.split("/");
	const f = new URLSearchParams(query).get("f")?.split(",") ?? [];
	return {
		id: decodeURIComponent(id),
		t: t && t !== "-" ? t : null,
		flags: {
			title: f.includes("title"),
			again: f.includes("again"),
		} satisfies CiteFlags,
	};
}

// The same moment cited twice within one paragraph or table ("step-ups. [13:09] Avoid: ... [13:09]",
// three table rows on 02:03): only the last chip stays. A blank line, a heading or a new list item starts
// a new block: each bullet keeps its own chip (the first bullet is often the lead claim).
function collapseRepeats(src: string) {
	const toks = [...src.matchAll(TOKEN)];
	const drop: RegExpMatchArray[] = [];
	for (let i = 1; i < toks.length; i++) {
		const a = toks[i - 1];
		const b = toks[i];
		// video moments only: an article cited on two bullets points at two different passages
		if (a[0] !== b[0] || !a[2]) continue;
		const between = src.slice((a.index ?? 0) + a[0].length, b.index);
		if (/\n[ \t]*\n|\n#|\n[ \t]*(?:[-*+]|\d+[.)])[ \t]/.test(between)) continue;
		drop.push(a);
	}
	let out = src;
	for (const m of drop.reverse()) {
		const start = m.index ?? 0;
		const lead = /[ \t]*$/.exec(out.slice(0, start))?.[0].length ?? 0;
		out = out.slice(0, start - lead) + out.slice(start + m[0].length);
	}
	return out;
}

/** Plain text with the tokens removed (for history sent back to the agent). */
export function stripTokens(text: string) {
	return text.replace(TOKEN, "");
}
