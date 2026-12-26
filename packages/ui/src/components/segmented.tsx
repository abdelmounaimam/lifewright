// A segmented control: one choice among a few short options, drawn with iOS geometry (a 36 px muted
// track, 40 px on touch, 10 px corners, a lifted thumb that slides to the choice). Built on ui-sdk's
// RadioGroup: one tab stop, arrow keys move the choice, each option a radio named by its label. Each
// option's hit area reaches 6 px past the track (44 px, 48 on touch).

import {
	RadioGroup as RadioGroupPrimitive,
	Radio as RadioPrimitive,
} from "@ui-sdk/react/radio";
import type * as React from "react";

import { cn } from "../lib/utils";

export type SegmentedOption<T extends string> = {
	value: T;
	label: React.ReactNode;
	/** a longer explanation, shown as the option's tooltip */
	hint?: string;
};

function Segmented<T extends string>({
	value,
	options,
	onChange,
	label,
	name,
	className,
	size = "md",
}: {
	value: T | null;
	options: readonly SegmentedOption<T>[];
	onChange: (value: T) => void;
	/** the accessible name of the group */
	label: string;
	/** the name the value submits under, inside a form */
	name?: string;
	className?: string;
	/** "sm": the same geometry with smaller labels, for many short options */
	size?: "sm" | "md";
}) {
	const index = options.findIndex((o) => o.value === value);
	return (
		<RadioGroupPrimitive<T>
			aria-label={label}
			name={name}
			value={value}
			onValueChange={(v) => {
				if (v !== null) onChange(v);
			}}
			loop
			className={cn(
				"relative grid h-9 min-w-0 rounded-[10px] bg-muted p-0.5 pointer-coarse:h-10",
				className,
			)}
			style={{
				gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`,
			}}
		>
			{index >= 0 ? (
				<span
					aria-hidden="true"
					className="absolute inset-y-0.5 left-0.5 rounded-[8px] bg-thumb shadow-[var(--thumb-shadow)] transition-transform duration-200 ease-out motion-reduce:transition-none"
					style={{
						width: `calc((100% - 0.25rem) / ${options.length})`,
						transform: `translateX(${index * 100}%)`,
					}}
				/>
			) : null}
			{options.map((o) => (
				<RadioPrimitive
					key={o.value}
					value={o.value}
					title={o.hint}
					className={cn(
						"relative z-10 flex min-w-0 cursor-pointer items-center justify-center rounded-[8px] px-2 text-center font-medium text-muted-foreground outline-none transition-colors after:absolute after:inset-x-0 after:-inset-y-1.5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-checked:text-foreground",
						size === "sm" ? "text-meta" : "text-body",
					)}
				>
					{/* clipped here, not on the radio: overflow there would clip its 44 px ::after */}
					<span className="flex min-w-0 items-center gap-1.5 overflow-hidden text-ellipsis whitespace-nowrap [&>svg]:shrink-0">
						{o.label}
					</span>
				</RadioPrimitive>
			))}
		</RadioGroupPrimitive>
	);
}

export { Segmented };
