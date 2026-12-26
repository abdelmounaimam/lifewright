// A progress bar on ui-sdk's Progress: the `progressbar` role with its value, a track and a fill.
// `label` is its accessible name (required: a bar without one says nothing to a screen reader). The
// fill takes the accent; `indicatorClassName` gives it another colour (a bar over its limit).
//
//   <Progress value={12} max={40} label="Notes sorted" className="h-1.5" />

import {
	ProgressIndicator,
	Progress as ProgressPrimitive,
	ProgressTrack,
} from "@ui-sdk/react/progress";

import { cn } from "../lib/utils";

function Progress({
	value,
	max = 100,
	label,
	className,
	indicatorClassName,
}: {
	/** null: the work is under way but its amount unknown */
	value: number | null;
	max?: number;
	/** the accessible name of the bar */
	label: string;
	className?: string;
	indicatorClassName?: string;
}) {
	// a value past the end fills the bar, never more
	const clamped = value === null ? null : Math.min(Math.max(value, 0), max);
	return (
		<ProgressPrimitive
			value={clamped}
			max={max}
			aria-label={label}
			data-slot="progress"
			className={cn("relative w-full", className)}
		>
			<ProgressTrack className="h-full min-h-1 w-full overflow-hidden rounded-full bg-muted">
				<ProgressIndicator
					className={cn(
						"h-full rounded-full bg-primary transition-[width] duration-300 ease-out motion-reduce:transition-none",
						indicatorClassName,
					)}
				/>
			</ProgressTrack>
		</ProgressPrimitive>
	);
}

export { Progress };
