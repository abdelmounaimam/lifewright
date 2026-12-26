// A card: the app's surface (SURFACE of page.tsx) with an optional title row (title, a line under it,
// an action on the right), a body with the one card padding, and an optional footer line. For a
// screen made of titled blocks.
//
//   <Card title="Weekly activity" description="Entries per day" action={<Button …/>}>
//     <ChartContainer …/>
//   </Card>

import type * as React from "react";

import { cn } from "../lib/utils";
import { CARD_PAD, CARD_PAD_X, SURFACE } from "./page";

function Card({
	title,
	description,
	action,
	footer,
	children,
	className,
	bodyClassName,
	as: As = "section",
	id,
}: {
	title?: React.ReactNode;
	description?: React.ReactNode;
	action?: React.ReactNode;
	/** a line under the body, above a hairline: a legend, a summary */
	footer?: React.ReactNode;
	children?: React.ReactNode;
	className?: string;
	bodyClassName?: string;
	as?: "section" | "div" | "article";
	/** names the card: its title becomes the section's accessible name */
	id?: string;
}) {
	const head = Boolean(title || action);
	return (
		<As
			id={id}
			data-slot="card"
			className={cn(SURFACE, "flex min-w-0 flex-col", className)}
			aria-labelledby={id && title ? `${id}-title` : undefined}
		>
			{head ? (
				<div
					className={cn(
						"flex min-h-12 items-start justify-between gap-3 pt-4 sm:pt-5",
						CARD_PAD_X,
					)}
				>
					<div className="flex min-w-0 flex-col gap-0.5">
						{title ? (
							<h2
								id={id ? `${id}-title` : undefined}
								className="font-semibold text-body tracking-tight"
							>
								{title}
							</h2>
						) : null}
						{description ? (
							<p className="text-pretty text-meta text-muted-foreground">
								{description}
							</p>
						) : null}
					</div>
					{action ? (
						<div className="flex shrink-0 items-center gap-2">{action}</div>
					) : null}
				</div>
			) : null}
			{children !== undefined ? (
				<div
					className={cn(
						head ? cn(CARD_PAD_X, "pt-3 pb-4 sm:pb-5") : CARD_PAD,
						"min-w-0",
						bodyClassName,
					)}
				>
					{children}
				</div>
			) : null}
			{footer ? (
				<div
					className={cn(
						"border-border border-t py-3 text-meta text-muted-foreground",
						CARD_PAD_X,
					)}
				>
					{footer}
				</div>
			) : null}
		</As>
	);
}

export { Card };
