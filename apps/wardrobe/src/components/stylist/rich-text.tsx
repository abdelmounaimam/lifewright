import { cn } from "@lifewright/ui/utils";
import type { ReactNode } from "react";

/*
 * The stylist's text (markdown limited to bold, italics and lists), rendered as React elements: model text
 * never reaches the page as HTML. Paragraphs split on blank lines, "- " and "1. " lines become lists, **bold** and
 * *italics* (or _italics_) inside a line. Anything else stays as typed, so a half written "**" while the stylist is
 * still writing shows as is until it closes.
 */

type Block =
	| { kind: "p"; lines: string[] }
	| { kind: "ul" | "ol"; items: string[] };

const BULLET = /^\s*[-*•]\s+/;
const NUMBER = /^\s*\d+[.)]\s+/;

function blocksOf(text: string): Block[] {
	const blocks: Block[] = [];
	let current = null as Block | null;
	for (const line of text.split("\n")) {
		if (!line.trim()) {
			current = null;
			continue;
		}
		const kind = BULLET.test(line) ? "ul" : NUMBER.test(line) ? "ol" : "p";
		if (kind === "p") {
			if (current?.kind !== "p")
				blocks.push((current = { kind: "p", lines: [] }));
			current.lines.push(line);
		} else {
			if (current?.kind !== kind) blocks.push((current = { kind, items: [] }));
			current.items.push(line.replace(kind === "ul" ? BULLET : NUMBER, ""));
		}
	}
	return blocks;
}

const INLINE =
	/(\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\s][^*\n]*\*|_[^_\s][^_\n]*_)/g;

function inline(text: string): ReactNode[] {
	return text.split(INLINE).map((part, i) => {
		if (i % 2 === 0) return part;
		if (part.startsWith("**") || part.startsWith("__"))
			return <strong key={i}>{part.slice(2, -2)}</strong>;
		return <em key={i}>{part.slice(1, -1)}</em>;
	});
}

export function RichText({
	text,
	className,
}: {
	text: string;
	className?: string;
}) {
	return (
		<div
			className={cn(
				"flex min-w-0 flex-col gap-2 text-sm leading-relaxed [&_strong]:font-semibold",
				className,
			)}
		>
			{blocksOf(text).map((b, i) =>
				b.kind === "p" ? (
					<p key={i}>
						{b.lines.map((line, j) => (
							<span key={j}>
								{j > 0 && <br />}
								{inline(line)}
							</span>
						))}
					</p>
				) : b.kind === "ul" ? (
					<ul key={i} className="flex flex-col gap-1 pl-4">
						{b.items.map((item, j) => (
							<li
								key={j}
								className="relative before:absolute before:top-[0.6em] before:-left-3.5 before:size-1 before:bg-primary"
							>
								{inline(item)}
							</li>
						))}
					</ul>
				) : (
					<ol
						key={i}
						className="flex list-decimal flex-col gap-1 pl-5 marker:text-muted-foreground"
					>
						{b.items.map((item, j) => (
							<li key={j}>{inline(item)}</li>
						))}
					</ol>
				),
			)}
		</div>
	);
}
