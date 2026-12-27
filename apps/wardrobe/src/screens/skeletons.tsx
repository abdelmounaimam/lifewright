// The first look of each section while its data is on the way: the shapes of the real page, so nothing moves.

import { PageHeader } from "@lifewright/ui/page-header";
import { Skeleton } from "@lifewright/ui/skeleton";

import { OutfitGallerySkeleton } from "#/components/outfit-gallery";
import { PIECE_GRID, PieceTileSkeleton } from "#/components/piece-tile";
import {
	ItemRowSkeleton,
	Loading,
	SkeletonBar,
	SkeletonLine,
} from "#/components/skeletons";
import { PiecePageSkeleton } from "#/screens/piece";

/** The cards of outfits: two columns on phones up to five on wide screens. */
export const OUTFIT_GRID =
	"grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5";

export function FittingRoomSkeleton() {
	return (
		<>
			<PageHeader title="Fitting room" />
			<Loading label="Loading the rack" className={PIECE_GRID}>
				{Array.from({ length: 8 }, (_, i) => (
					<PieceTileSkeleton key={i} />
				))}
			</Loading>
		</>
	);
}

export function OutfitsSkeleton({ title = "Outfits" }: { title?: string }) {
	return (
		<>
			<PageHeader title={title} />
			<Loading label={`Loading: ${title}`} className={OUTFIT_GRID}>
				{Array.from({ length: 10 }, (_, i) => (
					<div key={i} className="flex min-w-0 flex-col gap-2">
						<Skeleton className="aspect-[2/3] w-full" />
						<SkeletonLine as="span" className="caps" bar="w-20" />
						<SkeletonLine as="span" className="text-xs" bar="w-28" />
					</div>
				))}
			</Loading>
		</>
	);
}

/** A page made of rows: the friends, the list to buy, the conversations. */
export function RowsSkeleton({
	title,
	back,
}: {
	title: string;
	back?: boolean;
}) {
	return (
		<>
			<PageHeader title={title} back={back} />
			<Loading label={`Loading: ${title}`} className="flex flex-col">
				{Array.from({ length: 5 }, (_, i) => (
					<div
						key={i}
						className="flex items-center gap-4 border-b border-foreground/10 py-4"
					>
						<Skeleton className="size-16 shrink-0" />
						<div className="min-w-0 flex-1">
							<SkeletonLine className="text-sm" bar="w-40" />
							<SkeletonLine className="text-xs" bar="w-24" />
						</div>
						<SkeletonBar className="w-12" />
					</div>
				))}
			</Loading>
		</>
	);
}

/** The page of a piece: its photo, its lines. */
export function PieceSkeleton() {
	return (
		<PiecePageSkeleton header={<PageHeader title="Fitting room" back />} />
	);
}

/** The page of an outfit: the 2:3 frame with its row of views, the pieces, the actions. */
export function OutfitSkeleton() {
	return (
		<>
			<PageHeader title="The outfit" back />
			<Loading label="Loading the outfit" className="outfit-layout grid gap-10">
				<OutfitGallerySkeleton />
				<div aria-hidden="true" className="flex min-w-0 flex-col gap-8">
					<SkeletonLine className="caps" bar="w-36" />
					<ul className="flex flex-col">
						{Array.from({ length: 4 }, (_, i) => (
							<ItemRowSkeleton key={i} thumb="size-16" className="py-2" />
						))}
					</ul>
				</div>
			</Loading>
		</>
	);
}
