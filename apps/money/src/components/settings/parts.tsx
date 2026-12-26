// Two pieces of the Settings cards that the frame does not have: a status with its word, and the last
// row of a folded list.

import { Button } from "@lifewright/ui/button";
import { StatusDot as Dot } from "@lifewright/ui/status-pill";
import { cn } from "@lifewright/ui/utils";
import { ChevronRightIcon } from "lucide-react";

import type { StatusLevel } from "#/finance/contract";

/** A status said with a dot and a word (Connected, Expired): the dot carries the colour, the word stays ink. */
export function StatusDot({
	status,
	children,
}: {
	status: StatusLevel;
	children: React.ReactNode;
}) {
	return (
		<span className="inline-flex items-center gap-1.5 text-meta">
			<Dot status={status} />
			<span
				className={cn(
					status === "alert"
						? "text-negative"
						: status === "watch"
							? "text-caution"
							: "text-muted-foreground",
				)}
			>
				{children}
			</span>
		</span>
	);
}

/** The last row of a folded list: "All 7 ›", opens the whole list in a sheet. Its text starts on the
 *  text column of the rows above (after their tile). */
export function MoreRow({
	children,
	onClick,
}: {
	children: React.ReactNode;
	onClick: () => void;
}) {
	// "All 7 ›" as the app's one "see more" style: a quiet small button, its ink on the text column
	return (
		<div className="flex py-1.5 pr-4 pl-16">
			<Button
				variant="quiet"
				size="sm"
				onClick={onClick}
				className="-ml-2.5 pointer-coarse:-ml-3.5"
			>
				{children}
				<ChevronRightIcon data-icon="inline-end" />
			</Button>
		</div>
	);
}
