// Loading and failure inside a sheet: a skeleton with the content's rough shape, and an error with
// a retry (offline said plainly, as a read: nothing was being saved).

import { Button } from "@lifewright/ui/button";
import { Skeleton } from "@lifewright/ui/skeleton";
import { RotateCcwIcon } from "lucide-react";

import { readErrorText } from "./actions";

export function SheetSkeleton({ rows = 3 }: { rows?: number }) {
	return (
		<div className="flex flex-col gap-4" aria-hidden="true">
			<Skeleton className="h-4 w-1/3" />
			<Skeleton className="h-14 w-full rounded-2xl" />
			{Array.from({ length: rows }, (_, i) => (
				// placeholders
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

export function LoadError({
	error,
	onRetry,
	message,
}: {
	error: unknown;
	onRetry: () => void;
	message?: string;
}) {
	return (
		<div role="alert" className="flex flex-col items-start gap-3 py-2">
			<p className="text-body text-muted-foreground">
				{message ?? readErrorText(error)}
			</p>
			<Button variant="outline" onClick={onRetry}>
				<RotateCcwIcon data-icon="inline-start" />
				Try again
			</Button>
		</div>
	);
}
