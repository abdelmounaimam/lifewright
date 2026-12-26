// What a finance screen shows while its data loads (a skeleton with the screen's own shape, so nothing
// jumps when the data lands). A screen that failed to load is ScreenError of the frame.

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
				// biome-ignore lint/suspicious/noArrayIndexKey: placeholders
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
	kind,
}: {
	title: string;
	kind: "today" | "month" | "activity" | "goals" | "review" | "settings";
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
				{/* the screen tabs' place on a phone (Month, Goals, Review), so the panel does not jump */}
				{kind === "month" || kind === "goals" || kind === "review" ? (
					<Skeleton className="-mb-2 h-11 w-full rounded-full lg:hidden" />
				) : null}
				{kind === "today" ? (
					<>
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
							<Block className="h-40" />
							<div className={cn(SURFACE, "p-5")}>
								<Lines n={3} />
							</div>
						</div>
					</>
				) : kind === "activity" ? (
					<>
						<Skeleton className="h-11 w-full rounded-full" />
						<div className={cn(SURFACE, "p-5")}>
							<Lines n={8} />
						</div>
					</>
				) : kind === "goals" ? (
					<div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:gap-5">
						<div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:gap-4">
							{[0, 1, 2, 3].map((i) => (
								<Block key={i} className="h-40" />
							))}
						</div>
						<Block className="h-96 max-lg:hidden" />
					</div>
				) : (
					<div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:gap-5">
						<div className={cn(SURFACE, "p-5")}>
							<Lines n={kind === "settings" ? 5 : 7} />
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
