// What a finance screen shows while its data loads: the screen's own shape, so nothing jumps when the
// data lands. Activity is a plain list, `PageSkeleton kind="table"`.

import { CARD_PAD, SURFACE } from "@lifewright/ui/page";
import {
	PageSkeleton,
	SkeletonBlock,
	SkeletonRows,
} from "@lifewright/ui/page-skeleton";
import { Skeleton } from "@lifewright/ui/skeleton";
import { cn } from "@lifewright/ui/utils";

/** The screen tabs' place on a phone, so the panel does not jump. */
const Tabs = () => (
	<Skeleton className="-mb-2 h-11 w-full rounded-full lg:hidden" />
);

export const TodaySkeleton = () => (
	<PageSkeleton title="Today">
		<div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] lg:gap-5">
			<div className={cn(SURFACE, "flex flex-col gap-6", CARD_PAD)}>
				<Skeleton className="h-4 w-32" />
				<Skeleton className="h-20 w-48 sm:h-24" />
				<Skeleton className="h-4 w-3/4" />
				<Skeleton className="h-2.5 w-full" />
				<Skeleton className="h-11 w-56 rounded-full" />
			</div>
			<div className="grid grid-cols-3 gap-2 sm:gap-3 lg:flex lg:flex-col lg:gap-4">
				{[0, 1, 2].map((i) => (
					<div
						key={i}
						className={cn(
							SURFACE,
							"flex min-h-23 flex-col justify-between gap-2 p-3 sm:p-4 lg:flex-1 lg:p-5",
						)}
					>
						<Skeleton className="h-3 w-3/4" />
						<Skeleton className="h-6 w-1/2" />
					</div>
				))}
			</div>
		</div>
		<div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-5">
			<SkeletonBlock className="h-40" />
			<SkeletonRows count={3} />
		</div>
	</PageSkeleton>
);

export const GoalsSkeleton = () => (
	<PageSkeleton title="Goals">
		<Tabs />
		<div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:gap-5">
			<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:gap-4">
				{[0, 1, 2, 3].map((i) => (
					<SkeletonBlock key={i} className="h-40" />
				))}
			</div>
			<SkeletonBlock className="h-96 max-lg:hidden" />
		</div>
	</PageSkeleton>
);

/** Month and Review: a list beside two cards. */
export const ColumnsSkeleton = ({ title }: { title: string }) => (
	<PageSkeleton title={title}>
		<Tabs />
		<div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-5">
			<SkeletonRows count={7} />
			<div className="flex flex-col gap-4">
				<SkeletonBlock className="h-44" />
				<SkeletonBlock className="h-40" />
			</div>
		</div>
	</PageSkeleton>
);
