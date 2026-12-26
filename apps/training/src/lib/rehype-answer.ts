// A rehype pass over the rendered answer (pure, no imports, so it runs under `node --test`):
// - glue: the last word, its punctuation and the citation chip that follows sit in one
//   <span class="cite-glue"> (white-space: nowrap), so a chip never wraps to a line of its own;
// - typography: straight quotes become curly ones, outside code;
// - embeds: a paragraph that holds only a watch link is replaced by the link, which the renderer draws
//   as a player card (a block: it cannot sit inside a <p>).

export type HNode = {
	type: string;
	tagName?: string;
	value?: string;
	properties?: Record<string, unknown>;
	children?: HNode[];
};

const CITE_HOST = "https://cite.invalid/";
const WATCH_HOST = "https://watch.invalid/";
const isLinkTo = (n: HNode | undefined, host: string) =>
	Boolean(
		n &&
		n.type === "element" &&
		n.tagName === "a" &&
		// oxlint-disable-next-line typescript/no-base-to-string -- href is a string in practice; String() keeps any other value from throwing
		String(n.properties?.href ?? "").startsWith(host),
	);
const isCite = (n: HNode | undefined) => isLinkTo(n, CITE_HOST);

/** The watch link of a paragraph that holds nothing else. */
function soleWatch(p: HNode) {
	const real = (p.children ?? []).filter(
		(c) => !(c.type === "text" && !(c.value ?? "").trim()),
	);
	return real.length === 1 && isLinkTo(real[0], WATCH_HOST) ? real[0] : null;
}

/** Straight quotes to curly ones ("x" -> “x”, it's -> it’s, 'x' -> ‘x’). */
export function smartQuotes(text: string, atStart = true) {
	return text
		.replace(/(^|[\s([{“‘—–/-])"/g, (_m, p: string, off: number) =>
			off === 0 && !atStart && !p ? "”" : `${p}“`,
		)
		.replace(/"/g, "”")
		.replace(/(\p{L}|\p{N})'(?=\p{L}|\p{N})/gu, "$1’")
		.replace(/(^|[\s([{“—–/-])'/g, (_m, p: string, off: number) =>
			off === 0 && !atStart && !p ? "’" : `${p}‘`,
		)
		.replace(/'/g, "’");
}

const UNCITED = /^(Not from (?:your|the) coach directly:?)/;

function textOf(n: HNode): string {
	return n.type === "text"
		? (n.value ?? "")
		: (n.children ?? []).map(textOf).join("");
}

function walk(parent: HNode) {
	const kids = parent.children;
	if (!kids) return;
	const out: HNode[] = [];
	for (let i = 0; i < kids.length; i++) {
		const k = kids[i];
		const watch =
			k.type === "element" && k.tagName === "p" ? soleWatch(k) : null;
		if (watch) {
			out.push(watch);
			continue;
		}
		if (k.type === "element" && k.tagName !== "code" && k.tagName !== "pre")
			walk(k);
		if (k.type === "text" && k.value) {
			// a quote right after an inline element ("**word**"") closes; one at the start of a block opens
			k.value = smartQuotes(
				k.value,
				i === 0 || kids[i - 1]?.type !== "element",
			);
		}
		if (k.type === "text" && i === 0 && UNCITED.test(k.value ?? "")) {
			// "Not from your coach directly:" opens the one part of the answer that is not theirs: it reads as a label
			const m = UNCITED.exec(k.value ?? "") as RegExpExecArray;
			out.push({
				type: "element",
				tagName: "span",
				properties: { className: ["uncited"] },
				children: [{ type: "text", value: m[1] }],
			});
			k.value = (k.value ?? "").slice(m[1].length);
			if (k.value) out.push(k);
			continue;
		}
		if (
			k.type === "element" &&
			(k.tagName === "strong" || k.tagName === "em") &&
			i === 0 &&
			UNCITED.test(textOf(k))
		) {
			k.properties = { ...k.properties, className: ["uncited"] };
		}
		if (isCite(k)) {
			const prev = out[out.length - 1];
			// the last word (and the space before a titled chip) goes with the chip
			const m =
				prev?.type === "text"
					? /^([\s\S]*?)(\S+\s*)$/.exec(prev.value ?? "")
					: null;
			if (prev && m) {
				const group: HNode[] = [{ type: "text", value: m[2] }, k];
				while (isCite(kids[i + 1])) group.push(kids[++i]);
				// and so does the punctuation right after it: a period never starts a line
				const next = kids[i + 1];
				const p =
					next?.type === "text"
						? /^\s*([.,;:!?)\]]+)/.exec(next.value ?? "")
						: null;
				if (next && p) {
					group.push({ type: "text", value: p[1] });
					next.value = (next.value ?? "").slice(p[0].length);
				}
				if (m[1]) prev.value = m[1];
				else out.pop();
				out.push({
					type: "element",
					tagName: "span",
					properties: { className: ["cite-glue"] },
					children: group,
				});
				continue;
			}
		}
		out.push(k);
	}
	parent.children = out;
}

/** The rehype plugin: `rehypePlugins={[...defaults, rehypeAnswer]}`. */
export function rehypeAnswer() {
	return (tree: HNode) => walk(tree);
}
