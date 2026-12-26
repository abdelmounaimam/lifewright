// Tabs inside a block of a page (a card's views: a text, its diff, its sources), on ui-sdk's Tabs:
// the tablist pattern, arrow keys, `aria-selected`, a disabled tab skipped. The look of the screen
// tabs (screen-tabs.tsx: a pill track with a sliding thumb), without their place under the page title
// and their memory in the address: these belong to the block, not to the screen.
//
//   <Tabs value={tab} onChange={setTab}>
//     <TabsList label="Text views">
//       <TabsTab value="text">Text</TabsTab>
//       <TabsTab value="diff" disabled={!edited}>Changes</TabsTab>
//     </TabsList>
//     <TabsPanel value="text">…</TabsPanel>
//     <TabsPanel value="diff">…</TabsPanel>
//   </Tabs>

import {
	TabsIndicator,
	TabsList as TabsListPrimitive,
	TabsPanel as TabsPanelPrimitive,
	Tabs as TabsRoot,
	TabsTab as TabsTabPrimitive,
} from "@ui-sdk/react/tabs";
import type * as React from "react";

import { cn } from "../lib/utils";

function Tabs<T extends string>({
	value,
	onChange,
	children,
	className,
}: {
	value: T;
	onChange: (value: T) => void;
	children: React.ReactNode;
	className?: string;
}) {
	return (
		<TabsRoot<T>
			value={value}
			onValueChange={(v) => {
				if (v !== null) onChange(v);
			}}
			activation="manual"
			loop
			className={cn("flex min-w-0 flex-col gap-3", className)}
		>
			{children}
		</TabsRoot>
	);
}

function TabsList({
	label,
	children,
	className,
}: {
	/** the accessible name of the tablist */
	label: string;
	children: React.ReactNode;
	className?: string;
}) {
	return (
		<TabsListPrimitive
			aria-label={label}
			data-slot="tabs-list"
			className={cn(
				"relative inline-flex h-9 w-fit max-w-full items-stretch overflow-x-auto rounded-full bg-muted p-0.5 pointer-coarse:h-10",
				className,
			)}
		>
			{children}
			<TabsIndicator className="absolute top-0.5 left-0 z-0 h-[calc(100%-0.25rem)] w-[var(--active-tab-width)] translate-x-[var(--active-tab-left)] rounded-full bg-background shadow-sm ring-1 ring-border transition-[translate,width] duration-200 ease-out motion-reduce:transition-none dark:bg-card" />
		</TabsListPrimitive>
	);
}

function TabsTab({
	value,
	disabled,
	children,
	className,
}: {
	value: string;
	disabled?: boolean;
	children: React.ReactNode;
	className?: string;
}) {
	return (
		<TabsTabPrimitive
			value={value}
			disabled={disabled}
			data-slot="tabs-tab"
			className={cn(
				"relative z-10 inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 font-medium text-muted-foreground text-sm outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 data-selected:text-foreground",
				className,
			)}
		>
			{children}
		</TabsTabPrimitive>
	);
}

function TabsPanel({
	value,
	children,
	className,
}: {
	value: string;
	children: React.ReactNode;
	className?: string;
}) {
	return (
		<TabsPanelPrimitive
			value={value}
			data-slot="tabs-panel"
			className={cn(
				"min-w-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
				className,
			)}
		>
			{children}
		</TabsPanelPrimitive>
	);
}

export { Tabs, TabsList, TabsPanel, TabsTab };
