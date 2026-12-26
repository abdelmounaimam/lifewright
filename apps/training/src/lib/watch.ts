// The watch token: a playable video inside the answer, cued to a moment.
//
//   [[watch:TEXT_ID@mm:ss|what to watch for]]      (the time and the caption are optional)
//
// The agent writes it on a line of its own, after the paragraph it supports. The server validates it
// (sanitizeWatch), the client turns it into a link the renderer draws as a player card (embedWatch) or
// into a plain line for Copy (watchAsText). Pure (no imports), so it runs under `node --test` (see
// watch.test.ts) and on both sides.

export const WATCH_HOST = "https://watch.invalid/";
/** Embeds kept per answer: a third one is noise, and each is a thumbnail request. */
export const MAX_WATCH = 2;

const ID = "[\\p{L}\\p{M}\\p{N}_-]{1,140}";
const TIME = "\\d{1,3}:\\d{2}(?::\\d{2})?";
const WATCH_SRC = `\\[\\[watch:(${ID})(?:@(${TIME}))?(?:\\|([^\\]\\n]{0,240}))?\\]\\]`;
// groups: 1 id, 2 time, 3 caption
export const WATCH_RE = new RegExp(WATCH_SRC, "gu");
const WATCH_ONE = new RegExp(`^${WATCH_SRC}$`, "u");
// anything that opens like a watch token: a malformed one is removed, never shown as raw text
const WATCH_ANY = /\[\[watch:[^\]\n]*\]\]/g;
// the last watch token of a line, and what stands before it
const TRAILING = /^(.*?)[ \t]*(\[\[watch:[^\]\n]*\]\])[ \t]*$/;
// a citation or a watch token (groups: 1 "watch:", 2 id, 3 time, 4 "|caption")
const SOURCE_RE = new RegExp(
	`\\[\\[(watch:)?(${ID})(?:@(${TIME}))?(\\|[^\\]\\n]{0,240})?\\]\\]`,
	"gu",
);

export type WatchToken = { id: string; t: string | null; caption: string };

// one line of plain text: no Markdown emphasis, no line breaks
const tidy = (caption: string | undefined) =>
	(caption ?? "")
		.replace(/[*`]/g, "")
		// an underscore inside a word is part of the word
		.replace(/(^|\s)_+|_+(?=[\s.,;:!?]|$)/g, "$1")
		.replace(/\s+/g, " ")
		.trim();

/** Every well-formed watch token of a text, in order. */
export function watchTokens(text: string): WatchToken[] {
	return [...text.matchAll(WATCH_RE)].map((m) => ({
		id: m[1],
		t: m[2] ?? null,
		caption: tidy(m[3]),
	}));
}

/**
 * Every source the text points at, citations and embeds alike, in order: an embedded video counts as a
 * source of the answer (it gets a number and a card under it).
 */
export function sourceTokens(
	text: string,
): { id: string; t: string | null; watch: boolean }[] {
	const out: { id: string; t: string | null; watch: boolean }[] = [];
	for (const m of text.matchAll(SOURCE_RE)) {
		// "[[id|words]]" is not a token of ours
		if (m[4] && !m[1]) continue;
		out.push({ id: m[2], t: m[3] ?? null, watch: Boolean(m[1]) });
	}
	return out;
}

/**
 * Server side, on the final answer: a watch token stays only when its id is a video the app
 * holds (an unknown id or an article cannot be embedded), at most `max` per answer, each moment once.
 * A line left empty goes with its token. Returns the same string when nothing changed.
 */
export function sanitizeWatch(
	text: string,
	isVideo: (id: string) => boolean,
	max = MAX_WATCH,
) {
	if (!text.includes("[[watch:")) return text;
	const seen = new Set<string>();
	let changed = false;
	const lines = text.split("\n").map((line) => {
		if (!line.includes("[[watch:")) return line;
		const out = line.replace(WATCH_ANY, (tok) => {
			const m = WATCH_ONE.exec(tok);
			const key = m ? `${m[1]}@${m[2] ?? ""}` : "";
			if (!m || !isVideo(m[1]) || seen.has(key) || seen.size >= max) return "";
			seen.add(key);
			return tok;
		});
		if (out === line) return line;
		changed = true;
		// only a list marker left: the bullet held nothing but the token
		return out.trim() && !/^[ \t]*(?:[-*+]|\d+[.)])[ \t]*$/.test(out)
			? out.replace(/[ \t]+$/, "")
			: null;
	});
	if (!changed) return text;
	return lines
		.filter((l): l is string => l != null)
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

const asCitation = (line: string) =>
	line.replace(
		WATCH_RE,
		(_m, id: string, t?: string) => `[[${id}${t ? `@${t}` : ""}]]`,
	);

/**
 * After this, every watch token left stands alone on its line, between blank lines (a block the
 * renderer can draw as a card):
 * - a token on its own line (or alone in a bullet) is a block;
 * - a token at the end of a paragraph moves under that paragraph;
 * - a token anywhere else (inside a sentence, a bullet, a table row, a heading) becomes an ordinary
 *   citation of the same moment, so the structure around it survives;
 * - a malformed token is removed.
 */
export function normalizeWatch(text: string) {
	if (!text.includes("[[watch:")) return text;
	const out: string[] = [];
	// the blank line added under a block: the answer's own blank line after it is then dropped
	let padded = false;
	const push = (line: string) => {
		out.push(line);
		padded = false;
	};
	const block = (indent: string, tok: string) => {
		if (out.length && out[out.length - 1].trim()) out.push("");
		out.push(indent + tok, "");
		padded = true;
	};
	// indentation is kept only under a list item (a child block of the bullet); elsewhere four spaces
	// would turn the line into a code block
	const inList = () => {
		for (let i = out.length - 1; i >= 0; i--) {
			if (!out[i].trim()) continue;
			return (
				/^[ \t]*(?:[-*+]|\d+[.)])[ \t]/.test(out[i]) || /^[ \t]+\S/.test(out[i])
			);
		}
		return false;
	};
	for (const raw of text.split("\n")) {
		if (!raw.includes("[[watch:")) {
			if (!raw.trim() && padded) continue;
			push(raw);
			continue;
		}
		const line = raw.replace(WATCH_ANY, (tok) =>
			WATCH_ONE.test(tok) ? tok : "",
		);
		const words = line.replace(WATCH_RE, "").trim();
		const lead = /^[ \t]*/.exec(line)?.[0] ?? "";
		if (!words || /^(?:[-*+]|\d+[.)])$/.test(words)) {
			const indent = !words && lead && inList() ? lead : "";
			for (const m of line.matchAll(WATCH_RE)) block(indent, m[0]);
			continue;
		}
		const structural =
			/^[ \t]*(?:[-*+][ \t]|\d+[.)][ \t]|\||#{1,6}[ \t]|>)/.test(line);
		const trailing: string[] = [];
		let body = line;
		if (!structural) {
			for (let m = TRAILING.exec(body); m; m = TRAILING.exec(body)) {
				trailing.unshift(m[2]);
				body = m[1];
			}
		}
		push(asCitation(body));
		for (const tok of trailing) block("", tok);
	}
	while (out.length && !out[out.length - 1].trim()) out.pop();
	return out.join("\n");
}

// A Markdown link destination: parentheses and emphasis marks never reach the Markdown parser.
const enc = (s: string) =>
	encodeURIComponent(s).replace(
		/[!'()*_~]/g,
		(c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
	);

/** Client side, before the citation pass: each watch block becomes a link the renderer draws as a player card. */
export function embedWatch(text: string) {
	if (!text.includes("[[watch:")) return text;
	return normalizeWatch(text).replace(
		WATCH_RE,
		(_m, id: string, t?: string, caption?: string) => {
			const c = tidy(caption);
			return `[Watch](${WATCH_HOST}${encodeURIComponent(id)}/${t ?? "-"}${c ? `?c=${enc(c)}` : ""})`;
		},
	);
}

export function parseWatchHref(href: string): WatchToken | null {
	if (!href.startsWith(WATCH_HOST)) return null;
	const [path, query = ""] = href.slice(WATCH_HOST.length).split("?");
	const [id, t] = path.split("/");
	if (!id) return null;
	return {
		id: decodeURIComponent(id),
		t: t && t !== "-" ? t : null,
		caption: new URLSearchParams(query).get("c") ?? "",
	};
}

/**
 * For Copy: each watch block becomes a plain link line,
 * "Watch: <title> at <mm:ss> <link at that second>". A video the answer knows nothing of is left out.
 */
export function watchAsText(
	text: string,
	videoOf: (
		id: string,
		t: string | undefined,
	) => { title: string; link: string } | undefined,
) {
	if (!text.includes("[[watch:")) return text;
	return normalizeWatch(text)
		.replace(WATCH_RE, (_m, id: string, t?: string) => {
			const video = videoOf(id, t);
			if (!video) return "";
			return `Watch: ${video.title}${t ? ` at ${t}` : ""} ${video.link}`;
		})
		.replace(/\n{3,}/g, "\n\n");
}
