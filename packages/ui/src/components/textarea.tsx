import { Textarea as TextareaPrimitive } from "@ui-sdk/react/textarea";
import type * as React from "react";

import { cn } from "../lib/utils";

function Textarea({
	className,
	value,
	defaultValue,
	...props
}: React.ComponentProps<"textarea">) {
	return (
		<TextareaPrimitive
			className={cn(
				"flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
				className,
			)}
			{...(props as Omit<
				React.ComponentProps<typeof TextareaPrimitive>,
				"className"
			>)}
			value={value == null ? undefined : String(value)}
			defaultValue={defaultValue == null ? undefined : String(defaultValue)}
		/>
	);
}

/** A multi-line field with no styles of its own, for a screen that styles it itself. */
function TextareaBase({
	value,
	defaultValue,
	...props
}: React.ComponentProps<"textarea">) {
	return (
		<TextareaPrimitive
			{...(props as Omit<
				React.ComponentProps<typeof TextareaPrimitive>,
				"className"
			>)}
			value={value == null ? undefined : String(value)}
			defaultValue={defaultValue == null ? undefined : String(defaultValue)}
		/>
	);
}

export { Textarea, TextareaBase };
