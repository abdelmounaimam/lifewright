"use client";

import {
	HoverCardContent as HoverCardContentPrimitive,
	HoverCard as HoverCardPrimitive,
	HoverCardTrigger as HoverCardTriggerPrimitive,
} from "@ui-sdk/react/hover-card";
import * as React from "react";

import { cn } from "../lib/utils";
import type { PlainProps } from "./plain-props";
import { COLLISION_PADDING, useBodyContainer } from "./portal";

type Delays = { delay?: number; closeDelay?: number };

// ui-sdk takes the delays on the root. Here a trigger may set them too: it hands its delays up.
const DelaysContext = React.createContext<((d: Delays) => void) | null>(null);

function HoverCard({
	delay,
	closeDelay,
	...props
}: React.ComponentProps<typeof HoverCardPrimitive>) {
	const [fromTrigger, setFromTrigger] = React.useState<Delays>({});
	return (
		<DelaysContext.Provider value={setFromTrigger}>
			<HoverCardPrimitive
				delay={delay ?? fromTrigger.delay ?? 600}
				closeDelay={closeDelay ?? fromTrigger.closeDelay ?? 300}
				{...props}
			/>
		</DelaysContext.Provider>
	);
}

function HoverCardTrigger({
	delay,
	closeDelay,
	...props
}: React.ComponentProps<typeof HoverCardTriggerPrimitive> & Delays) {
	const setDelays = React.useContext(DelaysContext);
	React.useLayoutEffect(() => {
		if (delay !== undefined || closeDelay !== undefined)
			setDelays?.({ delay, closeDelay });
	}, [delay, closeDelay, setDelays]);
	return <HoverCardTriggerPrimitive {...props} />;
}

function HoverCardContent({
	className,
	side = "bottom",
	sideOffset = 4,
	align = "center",
	alignOffset = 4,
	collisionPadding = COLLISION_PADDING,
	...props
}: PlainProps<React.ComponentProps<typeof HoverCardContentPrimitive>>) {
	return (
		<HoverCardContentPrimitive
			container={useBodyContainer()}
			collisionPadding={collisionPadding}
			align={align}
			alignOffset={alignOffset}
			side={side}
			sideOffset={sideOffset}
			className={cn(
				"z-50 w-64 origin-(--transform-origin) rounded-lg bg-popover p-2.5 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
				className,
			)}
			{...props}
		/>
	);
}

export { HoverCard, HoverCardTrigger, HoverCardContent };
