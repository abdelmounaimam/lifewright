// The text of a web page or of a chapter, without a browser: its paragraphs, and what its head says of
// it. It reads pages made to be read. A page that builds itself in the browser gives almost nothing,
// and the command says so.

/** What is around a text, or is not text; and the small letters that say how to read a Japanese word. */
const SKIPPED = new Set(
	"script style noscript template svg nav footer aside form button select iframe figcaption audio video rt rp".split(
		" ",
	),
);
/** Parts of a page that are not its text, by the name many sites give them. */
const ASIDE = new Set(
	"comments comment-list sidebar related related-posts newsletter share social breadcrumb breadcrumbs navbox reflist references toc mw-editsection hatnote".split(
		" ",
	),
);
const EMPTY = new Set(
	"area base br col embed hr img input link meta param source track wbr".split(
		" ",
	),
);
/** What starts on a line of its own. The rest, tags nobody knows included, is inside a sentence. */
const BLOCKS = new Set(
	"address article aside blockquote body caption center dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup html li main menu nav ol option p pre section summary table tbody tfoot thead title tr ul".split(
		" ",
	),
);
/** Closed by the next of its kind when the page does not close it. */
const CLOSES_ITSELF = new Set("p li dt dd tr td th option".split(" "));

const LATIN =
	"nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml".split(
		" ",
	);
const ENTITIES: Record<string, string> = {
	...Object.fromEntries(
		LATIN.map((name, i) => [name, String.fromCharCode(160 + i)]),
	),
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	ndash: "\u2013",
	mdash: "\u2014",
	lsquo: "\u2018",
	rsquo: "\u2019",
	sbquo: "\u201a",
	ldquo: "\u201c",
	rdquo: "\u201d",
	bdquo: "\u201e",
	hellip: "\u2026",
	bull: "\u2022",
	euro: "\u20ac",
	trade: "\u2122",
	minus: "\u2212",
	le: "\u2264",
	ge: "\u2265",
	ne: "\u2260",
	oelig: "\u0153",
	OElig: "\u0152",
	lrm: "",
	rlm: "",
	zwnj: "\u200c",
	zwj: "\u200d",
	thinsp: " ",
	ensp: " ",
	emsp: " ",
};

export const decodeEntities = (text: string) =>
	text.replace(
		/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z]\w*));/g,
		(whole, decimal?: string, hex?: string, name?: string) => {
			if (name) return ENTITIES[name] ?? whole;
			const code = decimal ? Number(decimal) : Number.parseInt(hex ?? "", 16);
			return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
		},
	);

const attribute = (tag: string, name: string) => {
	const [, double, single, bare] =
		new RegExp(
			`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`,
			"i",
		).exec(tag) ?? [];
	const value = double ?? single ?? bare;
	return value === undefined ? undefined : decodeEntities(value).trim();
};

type Element = { name: string; depth: number; skipped: boolean; long: number };
type Paragraph = { text: string; linked: number; inside: Element[] };

function paragraphsOf(html: string): Paragraph[] {
	const found: Paragraph[] = [];
	const open: Element[] = [];
	let text = "";
	let linked = 0;
	const end = () => {
		// some pages have no paragraph at all, only line ends
		for (const part of text.length > 3000 ? text.split("\v") : [text]) {
			const clean = decodeEntities(part)
				// the numbers that point to notes
				.replace(/\[\d{1,3}\]/g, "")
				.replace(/\s+/g, " ")
				.replace(/^[\s|]+|[\s|]+$/g, "");
			if (clean) found.push({ text: clean, linked, inside: [...open] });
		}
		text = "";
		linked = 0;
	};
	const pieces =
		/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>|[^<]+|</g;
	for (const [piece, whole, slash, tag, rest] of html.matchAll(pieces)) {
		if (whole) continue;
		if (!tag) {
			if (piece.startsWith("<!") || open.at(-1)?.skipped) continue;
			text += piece;
			if (open.some((e) => e.name === "a")) linked += piece.trim().length;
			continue;
		}
		const name = tag.toLowerCase();
		// two in a row separate paragraphs, one only goes to the next line
		if (name === "br") {
			if (/\v\s*$/.test(text)) end();
			else text += "\v";
		}
		if (EMPTY.has(name)) continue;
		if (["td", "th"].includes(name)) text += slash ? " " : " | ";
		else if (BLOCKS.has(name)) end();
		if (slash) {
			const at = open.map((e) => e.name).lastIndexOf(name);
			if (at >= 0) open.length = at;
			continue;
		}
		if (rest.endsWith("/")) continue;
		if (CLOSES_ITSELF.has(name) && open.at(-1)?.name === name) open.pop();
		const names =
			`${attribute(rest, "class") ?? ""} ${attribute(rest, "id") ?? ""}`
				.toLowerCase()
				.split(/\s+/);
		open.push({
			name,
			depth: open.length,
			skipped:
				open.at(-1)?.skipped === true ||
				SKIPPED.has(name) ||
				/\shidden(?=[\s=/]|$)|\saria-hidden\s*=\s*["']?true/i.test(rest) ||
				(!["html", "body", "main", "article"].includes(name) &&
					names.some((n) => ASIDE.has(n))),
			long: 0,
		});
	}
	end();
	return found;
}

/**
 * The paragraphs that make the text: those of the deepest part of the page that holds almost all of the
 * real sentences, or of the article around it, for the lines that introduce it. A line of a menu left in
 * costs nothing, a paragraph lost in silence does.
 */
export function readable(html: string): string[] {
	const paragraphs = paragraphsOf(html).filter(
		(p) => p.linked <= p.text.length / 2 || p.text.length > 200,
	);
	const parts = new Set<Element>();
	let total = 0;
	for (const { text, inside } of paragraphs) {
		if (text.length < 60) continue;
		total += text.length;
		for (const element of inside) {
			element.long += text.length;
			parts.add(element);
		}
	}
	const main = [...parts]
		.filter((e) => e.long >= total * 0.9)
		.sort((a, b) => b.depth - a.depth)[0];
	const around = [...parts]
		.filter((e) => ["article", "main"].includes(e.name) && e.long >= main.long)
		.sort((a, b) => b.depth - a.depth)[0];
	const text = around && around.depth < main.depth ? around : main;
	return paragraphs
		.filter((p) => !text || p.inside.includes(text))
		.map((p) => p.text);
}

/** The first value of this name in what a site writes for search engines, at any depth. */
function firstOf(data: unknown, key: string): string {
	const said = (value: unknown): string =>
		typeof value === "string"
			? value
			: Array.isArray(value)
				? said(value[0])
				: value && typeof value === "object" && "name" in value
					? said(value.name)
					: "";
	if (!data || typeof data !== "object") return "";
	const own = Object.hasOwn(data, key)
		? said((data as Record<string, unknown>)[key])
		: "";
	if (own) return own;
	for (const inside of Object.values(data)) {
		const found = firstOf(inside, key);
		if (found) return found;
	}
	return "";
}

/** What a page says of itself. Empty when it does not. */
export function pageHead(html: string) {
	const metas = [...html.matchAll(/<meta\b((?:"[^"]*"|'[^']*'|[^"'>])*)>/gi)];
	const meta = (...names: string[]) => {
		for (const name of names)
			for (const [, tag] of metas)
				if (
					[attribute(tag, "property"), attribute(tag, "name")].some(
						(n) => n?.toLowerCase() === name,
					)
				) {
					const content = attribute(tag, "content");
					if (content) return content;
				}
		return "";
	};
	const data = [
		...html.matchAll(
			/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi,
		),
	].map(([, json]) => {
		try {
			return JSON.parse(json) as unknown;
		} catch {
			return null;
		}
	});
	const written =
		firstOf(data, "datePublished") ||
		(/<time\b[^>]*\sdatetime\s*=\s*["']([^"']+)/i.exec(html)?.[1] ?? "");
	const [, title = ""] = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) ?? [];
	const named = meta("author", "article:author", "dc.creator");
	const author =
		// some sites give the address of a profile
		/^https?:/.test(named) || !named ? firstOf(data, "author") : named;
	const day = (text: string) => /^\d{4}-\d{2}-\d{2}/.exec(text)?.[0] ?? "";
	return {
		title: (meta("og:title") || decodeEntities(title))
			.replace(/\s+/g, " ")
			.trim(),
		author: decodeEntities(author) || meta("og:site_name"),
		date: day(meta("article:published_time", "date", "dc.date") || written),
		changed: day(
			meta("article:modified_time") || firstOf(data, "dateModified"),
		),
	};
}
