// A conversation's own scroll box, on @shadcn/react's MessageScroller primitive: it follows the end
// while an answer streams in, brings a message the person just sent to the top with a peek of the one
// before (`scrollAnchor` on that item), keeps its place when older messages are prepended, and shows
// a round button back to the end once the person has scrolled up. Unlike a plain stick-to-bottom box,
// a long answer does not push the person's question out of view.
//
//   <MessageScrollerProvider autoScroll>
//     <MessageScroller className="min-h-0 flex-1">
//       <MessageScrollerViewport aria-label="Conversation">
//         <MessageScrollerContent>
//           {messages.map((m) => (
//             <MessageScrollerItem key={m.id} messageId={m.id} scrollAnchor={m.id === lastMine}>…</MessageScrollerItem>
//           ))}
//         </MessageScrollerContent>
//       </MessageScrollerViewport>
//       <MessageScrollerButton />
//     </MessageScroller>
//   </MessageScrollerProvider>

import {
	MessageScroller as MessageScrollerPrimitive,
	useMessageScroller,
	useMessageScrollerScrollable,
	useMessageScrollerVisibility,
} from "@shadcn/react/message-scroller";
import { ChevronDownIcon } from "lucide-react";
import type * as React from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";

function MessageScrollerProvider(
	props: React.ComponentProps<typeof MessageScrollerPrimitive.Provider>,
) {
	return <MessageScrollerPrimitive.Provider {...props} />;
}

function MessageScroller({
	className,
	...props
}: React.ComponentProps<typeof MessageScrollerPrimitive.Root>) {
	return (
		<MessageScrollerPrimitive.Root
			data-slot="message-scroller"
			className={cn(
				"group/message-scroller relative flex size-full min-h-0 flex-col overflow-hidden",
				className,
			)}
			{...props}
		/>
	);
}

/** The element that scrolls; name it with aria-label (it is a focusable region). */
function MessageScrollerViewport({
	className,
	...props
}: React.ComponentProps<typeof MessageScrollerPrimitive.Viewport>) {
	return (
		<MessageScrollerPrimitive.Viewport
			data-slot="message-scroller-viewport"
			className={cn(
				"size-full min-h-0 min-w-0 overflow-x-hidden overflow-y-auto overscroll-contain outline-none [scrollbar-width:thin] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-pending-scroll:invisible",
				className,
			)}
			{...props}
		/>
	);
}

function MessageScrollerContent({
	className,
	...props
}: React.ComponentProps<typeof MessageScrollerPrimitive.Content>) {
	return (
		<MessageScrollerPrimitive.Content
			data-slot="message-scroller-content"
			className={cn("flex h-max min-h-full min-w-0 flex-col gap-6", className)}
			{...props}
		/>
	);
}

/** One message; `messageId` lets the scroller find it, `scrollAnchor` brings it to the top. */
function MessageScrollerItem({
	className,
	scrollAnchor = false,
	...props
}: React.ComponentProps<typeof MessageScrollerPrimitive.Item>) {
	return (
		<MessageScrollerPrimitive.Item
			data-slot="message-scroller-item"
			scrollAnchor={scrollAnchor}
			className={cn("min-w-0 shrink-0", className)}
			{...props}
		/>
	);
}

/**
 * Back to the end (or the start): a round outline Button over the bottom (top) edge, shown only while
 * there is somewhere to go. Its name is "Scroll to the end" / "Scroll to the start" unless `label` says
 * otherwise.
 */
function MessageScrollerButton({
	direction = "end",
	label,
	className,
}: {
	direction?: "start" | "end";
	label?: string;
	className?: string;
}) {
	const name =
		label ??
		(direction === "end" ? "Scroll to the end" : "Scroll to the start");
	return (
		<MessageScrollerPrimitive.Button
			data-slot="message-scroller-button"
			data-direction={direction}
			direction={direction}
			render={
				<Button
					variant="outline"
					size="icon-lg"
					aria-label={name}
					className={cn(
						"absolute left-1/2 z-10 -translate-x-1/2 rounded-full bg-background shadow-[var(--shadow-pop)] transition-[translate,scale,opacity] duration-200 data-[active=false]:pointer-events-none data-[active=false]:scale-95 data-[active=false]:opacity-0 data-[active=true]:translate-y-0 data-[active=true]:scale-100 data-[active=true]:opacity-100 data-[direction=end]:bottom-3 data-[direction=end]:data-[active=false]:translate-y-2 data-[direction=start]:top-3 data-[direction=start]:data-[active=false]:-translate-y-2 data-[direction=start]:[&_svg]:rotate-180 motion-reduce:transition-none",
						className,
					)}
				/>
			}
		>
			<ChevronDownIcon className="size-4" />
		</MessageScrollerPrimitive.Button>
	);
}

export {
	MessageScroller,
	MessageScrollerButton,
	MessageScrollerContent,
	MessageScrollerItem,
	MessageScrollerProvider,
	MessageScrollerViewport,
	useMessageScroller,
	useMessageScrollerScrollable,
	useMessageScrollerVisibility,
};
