import { Input as InputPrimitive } from "@ui-sdk/react/input";
import type * as React from "react";

import { cn } from "../lib/utils";

function Input({
	className,
	type,
	value,
	defaultValue,
	...props
}: React.ComponentProps<"input">) {
	return (
		<InputPrimitive
			type={type}
			className={cn(
				"h-8 w-full min-w-0 rounded-lg pointer-coarse:h-11 border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
				className,
			)}
			{...(props as Omit<
				React.ComponentProps<typeof InputPrimitive>,
				"className"
			>)}
			value={value == null ? undefined : String(value)}
			defaultValue={defaultValue == null ? undefined : String(defaultValue)}
		/>
	);
}

/** A text field with no styles of its own, for a screen that styles it itself. */
function InputBase({
	value,
	defaultValue,
	...props
}: React.ComponentProps<"input">) {
	return (
		<InputPrimitive
			{...(props as Omit<
				React.ComponentProps<typeof InputPrimitive>,
				"className"
			>)}
			value={value == null ? undefined : String(value)}
			defaultValue={defaultValue == null ? undefined : String(defaultValue)}
		/>
	);
}

export { Input, InputBase };
