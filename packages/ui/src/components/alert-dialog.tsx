// An alert: a question that must be answered before going on ("Discard changes?"), drawn iOS style: a
// small centred card, the title and the description, then the actions stacked full width under a
// hairline. Built on ui-sdk's AlertDialog: focus is trapped, the page is inert, Escape answers with the
// safe choice (the one that closes), an outside press does nothing.

import {
	AlertDialogBackdrop,
	AlertDialogClose as AlertDialogClosePrimitive,
	AlertDialogContent as AlertDialogContentPrimitive,
	AlertDialogDescription as AlertDialogDescriptionPrimitive,
	AlertDialog as AlertDialogPrimitive,
	AlertDialogTitle as AlertDialogTitlePrimitive,
} from "@ui-sdk/react/alert-dialog";
import { Button as ButtonPrimitive } from "@ui-sdk/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";

import { cn } from "../lib/utils";
import { type BaseFocus, focusTarget, type PlainProps } from "./plain-props";
import { useBodyContainer } from "./portal";

type ContentProps = React.ComponentProps<typeof AlertDialogContentPrimitive>;

function AlertDialog(props: React.ComponentProps<typeof AlertDialogPrimitive>) {
	return <AlertDialogPrimitive container={useBodyContainer()} {...props} />;
}

function AlertDialogContent({
	className,
	children,
	initialFocus,
	finalFocus,
	...props
}: PlainProps<Omit<ContentProps, "initialFocus" | "finalFocus">> & {
	initialFocus?: ContentProps["initialFocus"] | BaseFocus;
	finalFocus?: ContentProps["finalFocus"] | BaseFocus;
}) {
	return (
		<>
			<AlertDialogBackdrop className="fixed inset-0 z-50 bg-[rgb(0_0_0/var(--backdrop-opacity))] duration-150 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none" />
			<AlertDialogContentPrimitive
				initialFocus={focusTarget(initialFocus) as ContentProps["initialFocus"]}
				finalFocus={focusTarget(finalFocus) as ContentProps["finalFocus"]}
				className={cn(
					"fixed top-1/2 left-1/2 z-50 w-[calc(100%-4rem)] max-w-[17.5rem] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-2xl bg-popover text-center text-popover-foreground shadow-[var(--shadow-pop)] outline-none duration-150 data-open:animate-in data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none",
					className,
				)}
				{...props}
			>
				{children}
			</AlertDialogContentPrimitive>
		</>
	);
}

/** The title and the description, above the actions. */
function AlertDialogHeader({
	className,
	...props
}: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="alert-dialog-header"
			className={cn("flex flex-col gap-1 px-4 pt-5 pb-4", className)}
			{...props}
		/>
	);
}

function AlertDialogTitle({
	className,
	...props
}: PlainProps<React.ComponentProps<typeof AlertDialogTitlePrimitive>>) {
	return (
		<AlertDialogTitlePrimitive
			className={cn("font-semibold text-body", className)}
			{...props}
		/>
	);
}

function AlertDialogDescription({
	className,
	...props
}: PlainProps<React.ComponentProps<typeof AlertDialogDescriptionPrimitive>>) {
	return (
		<AlertDialogDescriptionPrimitive
			className={cn("text-pretty text-meta text-muted-foreground", className)}
			{...props}
		/>
	);
}

/** The actions, stacked full width, a hairline between them. */
function AlertDialogActions({
	className,
	...props
}: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="alert-dialog-actions"
			className={cn(
				"flex flex-col divide-y divide-border border-border border-t",
				className,
			)}
			{...props}
		/>
	);
}

const actionVariants = cva(
	"flex min-h-11 w-full items-center justify-center px-4 py-2.5 text-body outline-none transition-colors focus-visible:bg-muted active:bg-foreground/8",
	{
		variants: {
			variant: {
				/** the safe choice: the accent, bold */
				default: "font-semibold text-primary",
				/** the way out that loses something: red */
				destructive:
					"font-medium text-destructive hover:bg-destructive/8 active:bg-destructive/10",
			},
		},
		defaultVariants: { variant: "default" },
	},
);

/** An action that answers and closes the alert. */
function AlertDialogAction({
	className,
	variant,
	...props
}: PlainProps<React.ComponentProps<typeof AlertDialogClosePrimitive>> &
	VariantProps<typeof actionVariants>) {
	return (
		<AlertDialogClosePrimitive
			className={cn(actionVariants({ variant }), className)}
			{...props}
		/>
	);
}

/** An action that does not close the alert by itself (the caller closes it when it is done). */
function AlertDialogButton({
	className,
	variant,
	...props
}: PlainProps<React.ComponentProps<typeof ButtonPrimitive>> &
	VariantProps<typeof actionVariants>) {
	return (
		<ButtonPrimitive
			className={cn(actionVariants({ variant }), className)}
			{...props}
		/>
	);
}

export {
	AlertDialog,
	AlertDialogAction,
	AlertDialogActions,
	AlertDialogButton,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogHeader,
	AlertDialogTitle,
};
