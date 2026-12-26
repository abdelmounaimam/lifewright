// How much of a budget is used, and whether that is the right pace: the fill, a tick where it should be
// by now (`marker`), a hollow dot where it ends if nothing changes (`projected`). It takes the colour of
// a state only when the state is not good, so a calm period reads calm. A plain measure is a `meter`.
//
//   <PaceMeter value={0.6} marker={0.5} projected={1.1} status="watch" label="Groceries, 60% used" />

import { cn } from "../lib/utils";
import { STATUS, type Status } from "./status-pill";

const share = (v: number) => `${Math.max(0, Math.min(1, v)) * 100}%`;

export function PaceMeter({
	value,
	marker,
	projected,
	status = "good",
	label,
	size = "hero",
	className,
}: {
	/** 0 to 1, and above it when the budget is passed */
	value: number;
	marker?: number | null;
	projected?: number | null;
	status?: Status;
	label: string;
	/** row: 4 px, in a row of a list; hero: 8 px, under a figure */
	size?: "row" | "hero";
	className?: string;
}) {
	const fill =
		status === "watch" || status === "alert"
			? STATUS[status].fill
			: status === "neutral"
				? "bg-subtle-foreground/60"
				: "bg-foreground/65 dark:bg-foreground/60";
	return (
		<div
			role="meter"
			aria-label={label}
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={Math.round(Math.max(0, value) * 100)}
			className={cn("relative w-full", className)}
		>
			<div
				className={cn(
					"relative overflow-hidden rounded-full bg-foreground/8",
					size === "row" ? "h-1" : "h-2",
				)}
			>
				<div
					className={cn(
						"absolute inset-y-0 left-0 rounded-full transition-[width] duration-500",
						fill,
					)}
					style={{ width: share(value) }}
				/>
			</div>
			{projected != null && projected > value + 0.01 ? (
				<span
					aria-hidden="true"
					title="Projected at this pace"
					className={cn(
						"-translate-x-1/2 -translate-y-1/2 absolute top-1/2 size-2.5 rounded-full border-2 bg-card",
						// past the end is red, whatever the state of today
						projected > 1 ? "border-negative" : "border-foreground/50",
					)}
					style={{ left: share(projected) }}
				/>
			) : null}
			{marker != null ? (
				<span
					aria-hidden="true"
					title="Where you would be by now at plan pace"
					className="-translate-x-1/2 -top-1 -bottom-1 absolute w-0.5 rounded-full bg-foreground"
					style={{ left: share(marker) }}
				/>
			) : null}
		</div>
	);
}
