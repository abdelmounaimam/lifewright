// A row of buttons that share one value, on ui-sdk's ToggleGroup: one tab stop, arrow keys between
// the buttons, `aria-pressed` on each. Unlike Segmented (a radio group: one option always chosen),
// pressing the pressed button again clears the choice, for a scale where "no answer" is an answer
// (a score left empty). Outlined buttons joined into one bar; the pressed one takes the accent.
//
//   <ToggleGroup label="Clarity" value={score} onChange={setScore}>
//     {[1, 2, 3, 4, 5].map((n) => (
//       <ToggleGroupItem key={n} value={String(n)} aria-label={`Clarity ${n}`}>{n}</ToggleGroupItem>
//     ))}
//   </ToggleGroup>
//
// ToggleGroupMultiple: the same row where several buttons can be pressed at once (pick a few answers,
// then send them). `disabled` on either group turns every button off (a question already answered).

import {
	Toggle as TogglePrimitive,
	ToggleGroup as ToggleGroupPrimitive,
} from "@ui-sdk/react/toggle";
import type * as React from "react";

import { cn } from "../lib/utils";

function ToggleGroup<T extends string>({
	label,
	value,
	onChange,
	children,
	className,
	deselectable = true,
	disabled = false,
}: {
	/** the accessible name of the group */
	label: string;
	/** the pressed button's value, or null when none is */
	value: T | null;
	onChange: (value: T | null) => void;
	children: React.ReactNode;
	className?: string;
	/** false: once a button is pressed one always stays pressed */
	deselectable?: boolean;
	/** every button off */
	disabled?: boolean;
}) {
	return (
		<ToggleGroupPrimitive<T>
			aria-label={label}
			value={value === null ? [] : [value]}
			onValueChange={(next) => onChange(next[0] ?? null)}
			deselectable={deselectable}
			disabled={disabled}
			loop
			data-slot="toggle-group"
			className={cn(
				"inline-flex w-fit items-stretch rounded-lg shadow-xs",
				className,
			)}
		>
			{children}
		</ToggleGroupPrimitive>
	);
}

/** A ToggleGroup where any number of buttons can be pressed: `value` lists the pressed ones. */
function ToggleGroupMultiple<T extends string>({
	label,
	value,
	onChange,
	children,
	className,
	disabled = false,
}: {
	/** the accessible name of the group */
	label: string;
	value: readonly T[];
	onChange: (value: T[]) => void;
	children: React.ReactNode;
	className?: string;
	/** every button off */
	disabled?: boolean;
}) {
	return (
		<ToggleGroupPrimitive<T>
			aria-label={label}
			value={[...value]}
			onValueChange={onChange}
			multiple
			disabled={disabled}
			loop
			data-slot="toggle-group"
			className={cn(
				"inline-flex w-fit items-stretch rounded-lg shadow-xs",
				className,
			)}
		>
			{children}
		</ToggleGroupPrimitive>
	);
}

function ToggleGroupItem({
	value,
	children,
	className,
	disabled,
	...props
}: {
	value: string;
	children: React.ReactNode;
	className?: string;
	disabled?: boolean;
	"aria-label"?: string;
	title?: string;
}) {
	return (
		<TogglePrimitive
			value={value}
			disabled={disabled}
			data-slot="toggle-group-item"
			className={cn(
				"inline-flex h-9 min-w-9 items-center justify-center gap-1.5 border border-input bg-background px-3 font-medium text-sm whitespace-nowrap outline-none transition-colors select-none not-first:-ml-px first:rounded-l-lg last:rounded-r-lg hover:bg-muted hover:text-foreground focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 pointer-coarse:h-10 data-pressed:z-[1] data-pressed:border-primary data-pressed:bg-primary data-pressed:text-primary-foreground dark:bg-input/30 dark:data-pressed:bg-primary [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
				className,
			)}
			{...props}
		>
			{children}
		</TogglePrimitive>
	);
}

export { ToggleGroup, ToggleGroupItem, ToggleGroupMultiple };
