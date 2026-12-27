// Parts of it come from Vercel's AI Elements (Apache License 2.0), changed here: THIRD_PARTY_NOTICES.md.
//
// One turn of a conversation: the person's words in a bubble at the right, the answer down the whole
// column, and the small buttons under either. What the answer is made of (text, cards) is the app's.
//
//   <Message from="user">
//     <MessageContent>…</MessageContent>
//     <MessageActions><MessageAction label="Copy" onClick={copy}><CopyIcon /></MessageAction></MessageActions>
//   </Message>

import type * as React from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

function Message({
	className,
	from,
	...props
}: React.ComponentProps<"div"> & { from: "user" | "assistant" }) {
	return (
		<div
			className={cn(
				"group flex w-full max-w-[95%] flex-col gap-2",
				from === "user" ? "is-user ml-auto justify-end" : "is-assistant",
				className,
			)}
			{...props}
		/>
	);
}

function MessageContent({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"is-user:dark flex w-fit min-w-0 max-w-full flex-col gap-2 overflow-hidden text-sm",
				"group-[.is-user]:ml-auto group-[.is-user]:rounded-lg group-[.is-user]:bg-secondary group-[.is-user]:px-4 group-[.is-user]:py-3 group-[.is-user]:text-foreground",
				"group-[.is-assistant]:text-foreground",
				className,
			)}
			{...props}
		/>
	);
}

function MessageActions({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div className={cn("flex items-center gap-1", className)} {...props} />
	);
}

function MessageAction({
	tooltip,
	children,
	label,
	variant = "ghost",
	size = "icon-sm",
	...props
}: React.ComponentProps<typeof Button> & {
	tooltip?: string;
	/** its name for a screen reader, the tooltip when left out */
	label?: string;
}) {
	const button = (
		<Button size={size} type="button" variant={variant} {...props}>
			{children}
			<span className="sr-only">{label || tooltip}</span>
		</Button>
	);
	if (!tooltip) return button;
	return (
		<Tooltip>
			{/* the Button IS the trigger (render prop), never nested inside it */}
			<TooltipTrigger render={button} />
			<TooltipContent>{tooltip}</TooltipContent>
		</Tooltip>
	);
}

export { Message, MessageAction, MessageActions, MessageContent };
