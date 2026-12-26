// A headline figure: the number, its unit one step smaller, and an optional suffix ("left", "/ day"). The
// one way to show a big number in a sheet, a card or a hero. With `label`, the small muted line above it.
//
//   <Figure label="Left today" value="1,234" unit="kcal" />

import { cn } from "../lib/utils";

const INK = {
	positive: "text-positive",
	caution: "text-caution",
	negative: "text-negative",
	muted: "text-subtle-foreground",
} as const;

export function Figure({
	value,
	unit,
	suffix,
	tone,
	label,
	className,
}: {
	/** the number as it is written, without its unit */
	value: React.ReactNode;
	unit?: React.ReactNode;
	suffix?: React.ReactNode;
	/** the state of the figure; "muted" is a figure that is not there yet */
	tone?: keyof typeof INK;
	label?: React.ReactNode;
	className?: string;
}) {
	const figure = (
		<p
			className={cn(
				"flex flex-wrap items-baseline gap-x-1.5",
				!label && className,
			)}
		>
			<span
				className={cn("amount font-semibold text-figure", tone && INK[tone])}
			>
				{value}
			</span>
			{unit ? (
				<span className="font-medium text-muted-foreground text-title">
					{unit}
				</span>
			) : null}
			{suffix ? (
				<span className="text-body text-muted-foreground">{suffix}</span>
			) : null}
		</p>
	);
	if (!label) return figure;
	return (
		<div className={cn("flex min-w-0 flex-col gap-1", className)}>
			<p className="text-meta text-muted-foreground">{label}</p>
			{figure}
		</div>
	);
}
