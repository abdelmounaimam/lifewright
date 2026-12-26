// Grouped cards, iOS style: a small muted label above a rounded card. The one group style of the app
// (Today, Plan, Progress, Settings): screens use these instead of their own labels.

import { cn } from "@lifewright/ui/utils";
import { useId } from "react";

/** The card surface every group uses. */
export const CARD = "rounded-3xl bg-card ring-1 ring-border";
/** A card holding a list: rows split by thin lines, clipped to the corners. */
// a line between rows. Not divide-y: a ui-sdk Switch keeps a hidden checkbox (data-slot="switch-input")
// after its button for forms, and that is no row, so a row followed only by it is the last one
export const LIST = cn(
	CARD,
	"flex flex-col overflow-hidden [&>*]:border-border [&>:not(:last-child,[data-slot=switch-input],:has(+[data-slot=switch-input]:last-child))]:border-b",
);

/** The label of a group: a small muted heading lined up with the content of the card's rows. */
export function GroupLabel({
	children,
	id,
	action,
}: {
	children: React.ReactNode;
	id?: string;
	action?: React.ReactNode;
}) {
	return (
		<div className="flex min-h-8 items-center justify-between gap-2 px-4">
			<h2 id={id} className="font-medium text-muted-foreground text-sm">
				{children}
			</h2>
			{action}
		</div>
	);
}

/** A labelled group: the label is the group's heading, `action` sits on its right. */
export function Group({
	label,
	action,
	children,
	className,
}: {
	label: React.ReactNode;
	action?: React.ReactNode;
	children: React.ReactNode;
	className?: string;
}) {
	const id = useId();
	return (
		<section
			aria-labelledby={id}
			className={cn("flex flex-col gap-2", className)}
		>
			<GroupLabel id={id} action={action}>
				{label}
			</GroupLabel>
			{children}
		</section>
	);
}
