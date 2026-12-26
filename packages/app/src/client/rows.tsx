// A list of rows inside a card, as every screen and Settings draw them: a round tile, the text, a value
// on the right, a separator that starts at the text.

import { cn } from "@lifewright/ui/utils";
import type { LucideIcon } from "lucide-react";

/**
 * Each separator starts at the text column (after the leading tile, `inset` px from the card's left
 * edge) and runs to the card's right edge. Children are the rows; the separators are drawn here, so no
 * screen builds its own `divide-y`.
 */
export function RowList({
	children,
	inset = 64,
	className,
	as: As = "ul",
}: {
	children: React.ReactNode;
	/** where the line starts, in px: 64 with a 36 px tile, 16 without */
	inset?: number;
	className?: string;
	as?: "ul" | "div";
}) {
	return (
		<As
			className={cn(
				// focus rings inside the rows are drawn inset: the card clips anything outside
				"flex flex-col [&_:focus-visible]:-outline-offset-2 [&>*+*]:relative [&>*+*]:before:absolute [&>*+*]:before:top-0 [&>*+*]:before:right-0 [&>*+*]:before:left-[var(--row-inset)] [&>*+*]:before:h-px [&>*+*]:before:bg-border",
				className,
			)}
			style={{ "--row-inset": `${inset}px` } as React.CSSProperties}
		>
			{children}
		</As>
	);
}

/** The round 36 px tile at the start of a row. */
export function RowTile({ icon: Icon }: { icon: LucideIcon }) {
	return (
		<span
			aria-hidden="true"
			className="grid size-9 shrink-0 place-items-center rounded-full bg-foreground/6 text-muted-foreground [&_svg]:size-4"
		>
			<Icon />
		</span>
	);
}
