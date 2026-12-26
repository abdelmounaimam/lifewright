// What a sheet or a card is made of inside: a titled part, a filled block, lines that name a value.
//
//   <Part title="Costs" action={<Button …>Change</Button>}>
//     <Well as="dl">
//       <Line label="Rent">£850</Line>
//       <Line label="In all" strong>£930</Line>
//     </Well>
//   </Part>

import { cn } from "../lib/utils";

/** The one inset block (a figure, a summary, a short list): filled, no line around it. Never a card nor
 * another Well inside it. */
export function Well({
	children,
	className,
	as: As = "div",
}: {
	children: React.ReactNode;
	className?: string;
	as?: "div" | "section" | "dl" | "ul";
}) {
	return (
		<As className={cn("rounded-xl bg-muted/60 p-3", className)}>{children}</As>
	);
}

/** A name and its value on one line, inside a `dl`. */
export function Line({
	label,
	children,
	strong,
	className,
}: {
	label: React.ReactNode;
	children: React.ReactNode;
	/** the sum of the lines above it */
	strong?: boolean;
	className?: string;
}) {
	return (
		<div
			className={cn(
				"flex min-h-9 items-baseline justify-between gap-4 py-1.5 text-body",
				strong && "font-semibold",
				className,
			)}
		>
			<dt className={cn("min-w-0", !strong && "text-muted-foreground")}>
				{label}
			</dt>
			<dd className="shrink-0 text-right">{children}</dd>
		</div>
	);
}

/** A titled part of a sheet, with what can be done to it at the end of its title. */
export function Part({
	title,
	action,
	children,
}: {
	title: string;
	action?: React.ReactNode;
	children: React.ReactNode;
}) {
	return (
		<section aria-label={title} className="flex flex-col gap-2">
			<div className="flex min-h-8 items-center justify-between gap-3">
				<h3 className="font-semibold text-body tracking-tight">{title}</h3>
				{action}
			</div>
			{children}
		</section>
	);
}
