import { Skeleton } from "@lifewright/ui/skeleton";
import { cn } from "@lifewright/ui/utils";
import type { ElementType, ReactNode } from "react";

/*
 * Skeletons, shown while a screen has nothing yet and never while it reads again. They take the classes of the real
 * markup so nothing moves when the data lands: same grids, same photo ratios, bars as tall as the real line.
 */

/** Visually hidden "Loading…" announcement for a region that is still loading. */
export function LoadingLabel({
	children = "Loading",
}: {
	children?: ReactNode;
}) {
	return (
		<span role="status" className="sr-only">
			{children}…
		</span>
	);
}

/** A container rendered while its data is on the way: aria-busy and the hidden label, laid out by `className`. */
export function Loading({
	label,
	as: Tag = "div",
	className,
	children,
}: {
	label: string;
	as?: ElementType;
	className?: string;
	children: ReactNode;
}) {
	return (
		<Tag aria-busy="true" className={className}>
			<LoadingLabel>{label}</LoadingLabel>
			{children}
		</Tag>
	);
}

/** An inline grey bar the height of a capital letter, for a word that is not known yet. */
export function SkeletonBar({
	className,
	dark,
}: {
	className?: string;
	dark?: boolean;
}) {
	return (
		<span
			aria-hidden="true"
			className={cn(
				"skeleton inline-block h-[0.8em] max-w-full align-middle",
				dark && "skeleton-dark",
				className,
			)}
		/>
	);
}

/**
 * One line of text that is not loaded yet. `className` takes the real line's typography (caps, text-sm, wordmark…),
 * so the line keeps exactly its real height; `bar` sets the width of the grey bar.
 */
export function SkeletonLine({
	as: Tag = "p",
	className,
	bar = "w-24",
	dark,
}: {
	as?: ElementType;
	className?: string;
	bar?: string;
	dark?: boolean;
}) {
	return (
		<Tag aria-hidden="true" className={cn("block", className)}>
			<SkeletonBar className={bar} dark={dark} />
		</Tag>
	);
}

/** A button-sized block: the real button's padding and type size give it the same height. */
export function SkeletonButton({ className }: { className?: string }) {
	return <Skeleton className={cn("caps", className)}>{" "}</Skeleton>;
}

/**
 * A row of the item lists (outfit pieces, shopping list, review): square photo, three lines, price on the right.
 * `className` takes the real row's spacing; `trailing` replaces the price and link column.
 */
export function ItemRowSkeleton({
	thumb,
	className,
	gap = "gap-4",
	trailing,
}: {
	thumb: string;
	className?: string;
	gap?: string;
	trailing?: ReactNode;
}) {
	return (
		<li aria-hidden="true" className={cn("flex items-center", gap, className)}>
			<Skeleton className={cn("shrink-0", thumb)} />
			<div className="min-w-0 flex-1">
				<SkeletonLine className="caps" bar="w-20" />
				<SkeletonLine className="text-sm" bar="w-3/4" />
				<SkeletonLine className="text-xs" bar="w-28" />
			</div>
			{trailing ?? (
				<>
					<SkeletonLine as="span" className="text-sm" bar="w-12" />
					<span className="size-6 shrink-0" />
				</>
			)}
		</li>
	);
}
