"use client";

// From Vercel's AI Elements (Apache License 2.0), changed here: THIRD_PARTY_NOTICES.md.

import { Badge } from "@lifewright/ui/badge";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@lifewright/ui/collapsible";
import { cn } from "@lifewright/ui/utils";
import type { LucideIcon } from "lucide-react";
import { BrainIcon, ChevronDownIcon, DotIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { createContext, memo, useContext, useMemo } from "react";

import { useControllableState } from "#/hooks/use-controllable-state";

interface ChainOfThoughtContextValue {
	isOpen: boolean;
	setIsOpen: (open: boolean) => void;
}

const ChainOfThoughtContext = createContext<ChainOfThoughtContextValue | null>(
	null,
);

const useChainOfThought = () => {
	const context = useContext(ChainOfThoughtContext);
	if (!context) {
		throw new Error(
			"ChainOfThought components must be used within ChainOfThought",
		);
	}
	return context;
};

export type ChainOfThoughtProps = ComponentProps<"div"> & {
	open?: boolean;
	defaultOpen?: boolean;
	onOpenChange?: (open: boolean) => void;
};

export const ChainOfThought = memo(
	({
		className,
		open,
		defaultOpen = false,
		onOpenChange,
		children,
		...props
	}: ChainOfThoughtProps) => {
		const [isOpen, setIsOpen] = useControllableState({
			defaultProp: defaultOpen,
			onChange: onOpenChange,
			prop: open,
		});

		const chainOfThoughtContext = useMemo(
			() => ({ isOpen, setIsOpen }),
			[isOpen, setIsOpen],
		);

		// One Collapsible root, so the header (trigger) and the steps (panel) are linked by aria-controls.
		return (
			<ChainOfThoughtContext.Provider value={chainOfThoughtContext}>
				<Collapsible
					className={cn("not-prose w-full space-y-4", className)}
					onOpenChange={setIsOpen}
					open={isOpen}
					render={<div {...props} />}
				>
					{children}
				</Collapsible>
			</ChainOfThoughtContext.Provider>
		);
	},
);

export type ChainOfThoughtHeaderProps = ComponentProps<
	typeof CollapsibleTrigger
>;

export const ChainOfThoughtHeader = memo(
	({ className, children, ...props }: ChainOfThoughtHeaderProps) => {
		const { isOpen } = useChainOfThought();

		return (
			<CollapsibleTrigger
				className={cn(
					"flex w-full items-center gap-2 text-muted-foreground text-sm transition-colors hover:text-foreground",
					className,
				)}
				{...props}
			>
				<BrainIcon className="size-4" />
				<span className="flex-1 text-left">
					{children ?? "Chain of Thought"}
				</span>
				<ChevronDownIcon
					className={cn(
						"size-4 transition-transform",
						isOpen ? "rotate-180" : "rotate-0",
					)}
				/>
			</CollapsibleTrigger>
		);
	},
);

export type ChainOfThoughtStepProps = ComponentProps<"li"> & {
	icon?: LucideIcon;
	label: ReactNode;
	description?: ReactNode;
	status?: "complete" | "active" | "pending";
};

const stepStatusStyles = {
	active: "text-foreground",
	complete: "text-muted-foreground",
	pending: "text-muted-foreground/50",
};

export const ChainOfThoughtStep = memo(
	({
		className,
		icon: Icon = DotIcon,
		label,
		description,
		status = "complete",
		children,
		...props
	}: ChainOfThoughtStepProps) => (
		// one list item per step (the steps are an ordered list), joined by a thin rail like ChatGPT's
		<li
			className={cn(
				"group/step relative flex gap-2 text-sm",
				stepStatusStyles[status],
				"fade-in-0 slide-in-from-top-2 animate-in",
				className,
			)}
			{...props}
		>
			<div className="relative mt-0.5 flex shrink-0 flex-col items-center">
				<Icon className="size-4" />
				<div
					aria-hidden="true"
					className="absolute top-5 -bottom-2.5 left-1/2 w-px -translate-x-1/2 bg-border group-last/step:hidden"
				/>
			</div>
			<div className="min-w-0 flex-1 space-y-2 overflow-hidden">
				<div>{label}</div>
				{description && (
					<div className="text-[13px] text-muted-foreground leading-5">
						{description}
					</div>
				)}
				{children}
			</div>
		</li>
	),
);

export type ChainOfThoughtSearchResultsProps = ComponentProps<"div">;

export const ChainOfThoughtSearchResults = memo(
	({ className, ...props }: ChainOfThoughtSearchResultsProps) => (
		<div
			className={cn("flex flex-wrap items-center gap-2", className)}
			{...props}
		/>
	),
);

export type ChainOfThoughtSearchResultProps = ComponentProps<typeof Badge>;

export const ChainOfThoughtSearchResult = memo(
	({ className, children, ...props }: ChainOfThoughtSearchResultProps) => (
		<Badge
			className={cn("gap-1 px-2 py-0.5 font-normal text-xs", className)}
			variant="secondary"
			{...props}
		>
			{children}
		</Badge>
	),
);

export type ChainOfThoughtContentProps = ComponentProps<
	typeof CollapsibleContent
>;

export const ChainOfThoughtContent = memo(
	({ className, children, ...props }: ChainOfThoughtContentProps) => {
		// Height animates (ui-sdk exposes --collapsible-panel-height), so collapsing never jumps the view.
		return (
			<CollapsibleContent
				className={cn(
					"h-(--collapsible-panel-height) overflow-hidden text-popover-foreground outline-none transition-[height,opacity] duration-250 ease-out data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none",
					className,
				)}
				{...props}
			>
				<ol aria-label="Steps" className="list-none space-y-3 pt-2">
					{children}
				</ol>
			</CollapsibleContent>
		);
	},
);

export type ChainOfThoughtImageProps = ComponentProps<"div"> & {
	caption?: string;
};

export const ChainOfThoughtImage = memo(
	({ className, children, caption, ...props }: ChainOfThoughtImageProps) => (
		<div className={cn("mt-2 space-y-2", className)} {...props}>
			<div className="relative flex max-h-[22rem] items-center justify-center overflow-hidden rounded-lg bg-muted p-3">
				{children}
			</div>
			{caption && <p className="text-muted-foreground text-xs">{caption}</p>}
		</div>
	),
);

ChainOfThought.displayName = "ChainOfThought";
ChainOfThoughtHeader.displayName = "ChainOfThoughtHeader";
ChainOfThoughtStep.displayName = "ChainOfThoughtStep";
ChainOfThoughtSearchResults.displayName = "ChainOfThoughtSearchResults";
ChainOfThoughtSearchResult.displayName = "ChainOfThoughtSearchResult";
ChainOfThoughtContent.displayName = "ChainOfThoughtContent";
ChainOfThoughtImage.displayName = "ChainOfThoughtImage";
