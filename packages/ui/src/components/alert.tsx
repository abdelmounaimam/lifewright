// Something to read before going on. `default` and `destructive` are a bordered box with a title and a
// description, said at once by a screen reader. `caution` and `negative` are a filled line of the screen
// itself, with its icon: it is a note, read in its turn.
//
//   <Alert variant="caution">They have not answered for three weeks.</Alert>

import { cva, type VariantProps } from "class-variance-authority";
import { TriangleAlertIcon } from "lucide-react";
import * as React from "react";

import { cn } from "../lib/utils";

const NOTE = "flex items-start gap-2 rounded-xl border-0 p-3 text-body";

const alertVariants = cva(
	"group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm has-data-[slot=alert-action]:relative has-data-[slot=alert-action]:pr-18 has-[>svg]:grid-cols-[auto_1fr] has-[>svg]:gap-x-2 *:[svg]:row-span-2 *:[svg]:translate-y-0.5 *:[svg]:text-current *:[svg:not([class*='size-'])]:size-4",
	{
		variants: {
			variant: {
				default: "bg-card text-card-foreground",
				destructive:
					"bg-card text-destructive *:data-[slot=alert-description]:text-destructive/90 *:[svg]:text-current",
				caution: `${NOTE} bg-caution-soft text-caution`,
				negative: `${NOTE} bg-negative-soft text-negative`,
			},
		},
		defaultVariants: {
			variant: "default",
		},
	},
);

function Alert({
	className,
	variant,
	children,
	...props
}: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
	const note = variant === "caution" || variant === "negative";
	return (
		<div
			data-slot="alert"
			role={note ? "note" : "alert"}
			className={cn(alertVariants({ variant }), className)}
			{...props}
		>
			{note ? (
				<>
					<TriangleAlertIcon aria-hidden="true" className="size-4 shrink-0" />
					<div className="min-w-0 flex-1 text-pretty">{children}</div>
				</>
			) : (
				children
			)}
		</div>
	);
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="alert-title"
			className={cn(
				"font-medium group-has-[>svg]/alert:col-start-2 [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground",
				className,
			)}
			{...props}
		/>
	);
}

function AlertDescription({
	className,
	...props
}: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="alert-description"
			className={cn(
				"text-sm text-balance text-muted-foreground md:text-pretty [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground [&_p:not(:last-child)]:mb-4",
				className,
			)}
			{...props}
		/>
	);
}

function AlertAction({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="alert-action"
			className={cn("absolute top-2 right-2", className)}
			{...props}
		/>
	);
}

export { Alert, AlertTitle, AlertDescription, AlertAction };
