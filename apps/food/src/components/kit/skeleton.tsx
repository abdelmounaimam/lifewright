// What a screen shows while its data loads: a skeleton with the screen's own shape, so nothing jumps
// when the data lands. A screen that failed to load is the frame's ScreenError.

import { CARD_PAD, PageBody, SURFACE } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import { Skeleton } from "@lifewright/ui/skeleton";
import { cn } from "@lifewright/ui/utils";

function Block({ className }: { className?: string }) {
	return <div className={cn(SURFACE, "p-5", className)} aria-hidden="true" />;
}

function Lines({ n = 4 }: { n?: number }) {
	return (
		<div className="flex flex-col gap-4">
			{Array.from({ length: n }, (_, i) => (
				// placeholders
				<div key={i} className="flex items-center gap-3">
					<Skeleton className="size-10 rounded-xl" />
					<div className="flex flex-1 flex-col gap-2">
						<Skeleton className="h-3.5 w-1/2" />
						<Skeleton className="h-3 w-1/3" />
					</div>
					<Skeleton className="h-4 w-14" />
				</div>
			))}
		</div>
	);
}

export function ScreenSkeleton({
	title,
	kind = "list",
}: {
	title: string;
	/** "hero": a headline card over two columns (Today); "list": a list and a side column */
	kind?: "hero" | "list";
}) {
	return (
		<>
			<PageHeader
				title={title}
				description={<Skeleton className="h-4 w-48" />}
			/>
			<PageBody>
				<p className="sr-only" aria-live="polite">
					Loading {title}
				</p>
				{kind === "hero" ? (
					<>
						<div className={cn(SURFACE, "flex flex-col gap-6", CARD_PAD)}>
							<Skeleton className="h-4 w-32" />
							<Skeleton className="h-20 w-48 sm:h-24" />
							<Skeleton className="h-2.5 w-full" />
						</div>
						<div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-5">
							<Block className="h-40" />
							<div className={cn(SURFACE, "p-5")}>
								<Lines n={3} />
							</div>
						</div>
					</>
				) : (
					<div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-5">
						<div className={cn(SURFACE, "p-5")}>
							<Lines n={6} />
						</div>
						<div className="flex flex-col gap-4">
							<Block className="h-44" />
							<Block className="h-40" />
						</div>
					</div>
				)}
			</PageBody>
		</>
	);
}
