import {
	ScrollAreaCorner,
	ScrollArea as ScrollAreaPrimitive,
	ScrollAreaScrollbar,
	ScrollAreaThumb,
	ScrollAreaViewport,
} from "@ui-sdk/react/scroll-area";
import type * as React from "react";

import { cn } from "../lib/utils";
import type { PlainProps } from "./plain-props";

// The app never shows a native browser scrollbar: every scrolling region is one of these.
// viewportRef / viewportProps reach the element that actually scrolls (for stick-to-bottom, scroll
// resets, ids); `horizontal` adds the horizontal bar.
function ScrollArea({
	className,
	children,
	viewportRef,
	viewportClassName,
	viewportProps,
	horizontal = false,
	vertical = true,
	...props
}: PlainProps<React.ComponentProps<typeof ScrollAreaPrimitive>> & {
	viewportRef?: React.Ref<HTMLDivElement>;
	viewportClassName?: string;
	viewportProps?: React.HTMLAttributes<HTMLDivElement> &
		Record<`data-${string}`, string>;
	horizontal?: boolean;
	vertical?: boolean;
}) {
	return (
		<ScrollAreaPrimitive
			// clip, not hidden: a hidden box can still be scrolled by script (scrollIntoView), which slides
			// the whole conversation out of view
			className={cn("relative min-h-0 overflow-clip", className)}
			{...props}
		>
			<ScrollAreaViewport
				ref={viewportRef}
				{...viewportProps}
				className={cn(
					"size-full overscroll-contain rounded-[inherit] transition-[color,box-shadow] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1",
					viewportClassName,
				)}
			>
				{children}
			</ScrollAreaViewport>
			{vertical ? <ScrollBar /> : null}
			{horizontal ? <ScrollBar orientation="horizontal" /> : null}
			<ScrollAreaCorner />
		</ScrollAreaPrimitive>
	);
}

function ScrollBar({
	className,
	orientation = "vertical",
	...props
}: PlainProps<React.ComponentProps<typeof ScrollAreaScrollbar>>) {
	return (
		<ScrollAreaScrollbar
			orientation={orientation}
			className={cn(
				"z-20 flex touch-none p-px opacity-0 transition-[opacity,colors] duration-200 select-none data-hovering:opacity-100 data-scrolling:opacity-100 data-horizontal:h-2.5 data-horizontal:flex-col data-horizontal:border-t data-horizontal:border-t-transparent data-vertical:h-full data-vertical:w-2.5 data-vertical:border-l data-vertical:border-l-transparent",
				className,
			)}
			{...props}
		>
			<ScrollAreaThumb className="relative flex-1 rounded-full bg-foreground/25" />
		</ScrollAreaScrollbar>
	);
}

export { ScrollArea, ScrollBar };
