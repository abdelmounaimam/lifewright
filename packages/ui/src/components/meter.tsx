// A meter on ui-sdk's Meter: the `meter` role for a measurement within a known range (a budget
// spent, a quota used), with a track and a fill. Unlike Progress, it is not work under way.
// `label` is its accessible name (required). The fill takes the accent; `indicatorClassName`
// gives it another colour (a meter past its limit). `format` sets the value a screen reader hears.
//
//   <Meter value={42} max={50} label="Spent of the monthly budget" className="h-1" />

import {
	MeterIndicator,
	Meter as MeterPrimitive,
	MeterTrack,
} from "@ui-sdk/react/meter";

import { cn } from "../lib/utils";

function Meter({
	value,
	min = 0,
	max = 100,
	label,
	format,
	className,
	trackClassName,
	indicatorClassName,
}: {
	value: number;
	min?: number;
	max?: number;
	/** the accessible name of the meter */
	label: string;
	/** how the value is said: Intl.NumberFormat options or a function */
	format?: Intl.NumberFormatOptions | ((value: number) => string);
	className?: string;
	trackClassName?: string;
	indicatorClassName?: string;
}) {
	return (
		<MeterPrimitive
			value={value}
			min={min}
			max={max}
			format={format}
			aria-label={label}
			data-slot="meter"
			className={cn("relative w-full", className)}
		>
			<MeterTrack
				className={cn(
					"h-full min-h-1 w-full overflow-hidden rounded-full bg-muted",
					trackClassName,
				)}
			>
				<MeterIndicator
					className={cn(
						"h-full rounded-full bg-primary transition-[width] duration-300 ease-out motion-reduce:transition-none",
						indicatorClassName,
					)}
				/>
			</MeterTrack>
		</MeterPrimitive>
	);
}

export { Meter };
