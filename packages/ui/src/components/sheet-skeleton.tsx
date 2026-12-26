// What a sheet shows while its content is read: a line, a figure and a few rows, near the shape of most.
// A whole screen has `page-skeleton`.

import { Skeleton } from "./skeleton";

export function SheetSkeleton({ rows = 3 }: { rows?: number }) {
	return (
		<div role="status" aria-label="Loading" className="flex flex-col gap-4">
			<Skeleton className="h-4 w-1/3" />
			<Skeleton className="h-14 w-full rounded-2xl" />
			{Array.from({ length: rows }, (_, i) => (
				<div key={i} className="flex items-center gap-3">
					<div className="flex flex-1 flex-col gap-2">
						<Skeleton className="h-3.5 w-2/3" />
						<Skeleton className="h-3 w-1/3" />
					</div>
					<Skeleton className="h-4 w-12" />
				</div>
			))}
		</div>
	);
}
