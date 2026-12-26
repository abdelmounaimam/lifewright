import { Anchor } from "@lifewright/ui/link";
import {
	type ComponentProps,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { defaultRehypePlugins } from "streamdown";

import { MessageResponse } from "#/components/ai-elements/message";
import { parseCiteHref, prepare } from "#/lib/cite-text";
import { rehypeAnswer } from "#/lib/rehype-answer";
import { embedWatch, parseWatchHref } from "#/lib/watch";

import { Cite } from "./cite";
import { WatchEmbed } from "./watch-embed";

// Tables: no inner vertical scroll (the conversation already scrolls), horizontal scroll only, with an
// edge fade when more columns are hidden. Below sm, tables of 3+ columns stack into one card per row.
function Table({
	children,
	node: _node,
	className: _c,
	...rest
}: ComponentProps<"table"> & { node?: unknown }) {
	const scroller = useRef<HTMLDivElement>(null);
	const table = useRef<HTMLTableElement>(null);
	const [edges, setEdges] = useState({ left: false, right: false });
	const [cols, setCols] = useState(0);

	// Label each cell with its column header, for the stacked layout on phones.
	// oxlint-disable-next-line react-hooks/exhaustive-deps -- runs after every render on purpose: the table cells are labelled from the rendered DOM
	useLayoutEffect(() => {
		const t = table.current;
		if (!t) return;
		const heads = [...t.querySelectorAll("thead th")].map(
			(th) => th.textContent?.trim() ?? "",
		);
		if (heads.length !== cols) setCols(heads.length);
		for (const tr of t.querySelectorAll("tbody tr"))
			[...tr.children].forEach((td, i) => {
				if (heads[i] && td.getAttribute("data-label") !== heads[i])
					td.setAttribute("data-label", heads[i]);
				// only citation chips in the cell (a "Source" column): the stacked card drops its label
				let chipsOnly = false;
				if (td.querySelector("[data-cite]")) {
					const rest = td.cloneNode(true) as Element;
					for (const c of rest.querySelectorAll("[data-cite]")) c.remove();
					chipsOnly = !(rest.textContent ?? "").replace(/[\s\u2060.,;]/g, "");
				}
				td.toggleAttribute("data-chips-only", chipsOnly);
			});
	});

	useEffect(() => {
		const el = scroller.current;
		if (!el) return;
		const update = () =>
			setEdges({
				left: el.scrollLeft > 2,
				right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2,
			});
		update();
		el.addEventListener("scroll", update, { passive: true });
		const ro = new ResizeObserver(update);
		ro.observe(el);
		if (table.current) ro.observe(table.current);
		return () => {
			el.removeEventListener("scroll", update);
			ro.disconnect();
		};
	}, []);

	return (
		<div
			ref={scroller}
			className="md-table-scroll"
			data-more-left={edges.left || undefined}
			data-more-right={edges.right || undefined}
			data-stack={cols >= 3 || undefined}
			// focusable only when it actually scrolls, so keyboard users can reach the hidden columns
			tabIndex={edges.left || edges.right ? 0 : undefined}
			role={edges.left || edges.right ? "region" : undefined}
			aria-label={
				edges.left || edges.right ? "Table, scrolls sideways" : undefined
			}
		>
			<table ref={table} role="table" className="md-table" {...rest}>
				{children}
			</table>
		</div>
	);
}

const components = {
	a: ({
		href,
		children,
		node: _node,
		...rest
	}: {
		href?: string;
		children?: React.ReactNode;
		node?: unknown;
	}) => {
		const cite = href ? parseCiteHref(href) : null;
		if (cite) return <Cite id={cite.id} t={cite.t} flags={cite.flags} />;
		// a watch token: the player card (rehypeAnswer lifted it out of its paragraph)
		const watch = href ? parseWatchHref(href) : null;
		if (watch)
			return <WatchEmbed id={watch.id} t={watch.t} caption={watch.caption} />;
		return (
			<Anchor href={href} target="_blank" rel="noopener noreferrer" {...rest}>
				{children}
			</Anchor>
		);
	},
	table: Table,
	// explicit roles: the stacked phone layout sets display:block, which drops table semantics in Safari
	thead: ({ node: _n, ...p }: ComponentProps<"thead"> & { node?: unknown }) => (
		<thead role="rowgroup" {...p} />
	),
	tbody: ({ node: _n, ...p }: ComponentProps<"tbody"> & { node?: unknown }) => (
		<tbody role="rowgroup" {...p} />
	),
	tr: ({ node: _n, ...p }: ComponentProps<"tr"> & { node?: unknown }) => (
		<tr role="row" {...p} />
	),
	th: ({ node: _n, ...p }: ComponentProps<"th"> & { node?: unknown }) => (
		<th role="columnheader" {...p} />
	),
	td: ({ node: _n, ...p }: ComponentProps<"td"> & { node?: unknown }) => (
		<td role="cell" {...p} />
	),
};

const controls = { table: false, code: true, mermaid: false } as const;
const rehypePlugins = [...Object.values(defaultRehypePlugins), rehypeAnswer];

export function Markdown({
	text,
	streaming,
}: {
	text: string;
	streaming: boolean;
}) {
	// watch tokens first (they become block links), then the citation pass, which also hides a
	// half-written token of either kind while streaming
	const src = useMemo(
		() => prepare(embedWatch(text), streaming),
		[text, streaming],
	);
	return (
		<MessageResponse
			className="answer"
			components={components}
			controls={controls}
			isAnimating={streaming}
			parseIncompleteMarkdown
			linkSafety={{ enabled: false }}
			rehypePlugins={rehypePlugins}
			caret={streaming ? "circle" : undefined}
		>
			{src}
		</MessageResponse>
	);
}
