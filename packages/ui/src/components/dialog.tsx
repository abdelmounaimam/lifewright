import {
	DialogBackdrop,
	DialogClose as DialogClosePrimitive,
	DialogContent as DialogContentPrimitive,
	DialogDescription as DialogDescriptionPrimitive,
	Dialog as DialogPrimitive,
	DialogTitle as DialogTitlePrimitive,
	DialogTrigger as DialogTriggerPrimitive,
} from "@ui-sdk/react/dialog";
import { XIcon } from "lucide-react";
import type * as React from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { type BaseFocus, focusTarget, type PlainProps } from "./plain-props";
import { useBodyContainer } from "./portal";

type ContentProps = React.ComponentProps<typeof DialogContentPrimitive>;

function Dialog(props: React.ComponentProps<typeof DialogPrimitive>) {
	return <DialogPrimitive container={useBodyContainer()} {...props} />;
}

function DialogTrigger(
	props: React.ComponentProps<typeof DialogTriggerPrimitive>,
) {
	return <DialogTriggerPrimitive {...props} />;
}

// ui-sdk renders popups in the top layer, in place: no portal.
function DialogPortal({ children }: { children?: React.ReactNode }) {
	return <>{children}</>;
}

function DialogClose(
	props: PlainProps<React.ComponentProps<typeof DialogClosePrimitive>>,
) {
	return <DialogClosePrimitive {...props} />;
}

function DialogOverlay({
	className,
	...props
}: PlainProps<React.ComponentProps<typeof DialogBackdrop>>) {
	return (
		<DialogBackdrop
			className={cn(
				"fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
				className,
			)}
			{...props}
		/>
	);
}

function DialogContent({
	className,
	children,
	showCloseButton = true,
	initialFocus,
	finalFocus,
	...props
}: PlainProps<Omit<ContentProps, "initialFocus" | "finalFocus">> & {
	showCloseButton?: boolean;
	initialFocus?: ContentProps["initialFocus"] | BaseFocus;
	finalFocus?: ContentProps["finalFocus"] | BaseFocus;
}) {
	return (
		<DialogPortal>
			<DialogOverlay />
			<DialogContentPrimitive
				initialFocus={focusTarget(initialFocus) as ContentProps["initialFocus"]}
				finalFocus={focusTarget(finalFocus) as ContentProps["finalFocus"]}
				className={cn(
					"fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
					className,
				)}
				{...props}
			>
				{children}
				{showCloseButton && (
					<DialogClosePrimitive
						render={
							<Button
								variant="secondary"
								className="absolute top-2 right-2 size-11 [&_svg:not([class*='size-'])]:size-5"
								size="icon"
							/>
						}
					>
						<XIcon />
						<span className="sr-only">Close</span>
					</DialogClosePrimitive>
				)}
			</DialogContentPrimitive>
		</DialogPortal>
	);
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			data-slot="dialog-header"
			className={cn("flex flex-col gap-2", className)}
			{...props}
		/>
	);
}

function DialogFooter({
	className,
	showCloseButton = false,
	children,
	...props
}: React.ComponentProps<"div"> & {
	showCloseButton?: boolean;
}) {
	return (
		<div
			data-slot="dialog-footer"
			className={cn(
				"-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-4 sm:flex-row sm:justify-end",
				className,
			)}
			{...props}
		>
			{children}
			{showCloseButton && (
				<DialogClosePrimitive render={<Button variant="outline" />}>
					Close
				</DialogClosePrimitive>
			)}
		</div>
	);
}

function DialogTitle({
	className,
	...props
}: PlainProps<React.ComponentProps<typeof DialogTitlePrimitive>>) {
	return (
		<DialogTitlePrimitive
			className={cn("text-base leading-none font-medium", className)}
			{...props}
		/>
	);
}

function DialogDescription({
	className,
	...props
}: PlainProps<React.ComponentProps<typeof DialogDescriptionPrimitive>>) {
	return (
		<DialogDescriptionPrimitive
			className={cn(
				"text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
				className,
			)}
			{...props}
		/>
	);
}

export {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogOverlay,
	DialogPortal,
	DialogTitle,
	DialogTrigger,
};
