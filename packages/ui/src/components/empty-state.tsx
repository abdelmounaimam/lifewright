// What a block shows before it has anything: an icon, a title, one sentence of what will be here,
// and the next step. On the card surface (default) or bare, inside a card of its own.

import type { LucideIcon } from "lucide-react";
import type * as React from "react";

import { cn } from "../lib/utils";
import { SURFACE } from "./page";

function EmptyState({
	icon: Icon,
	title,
	description,
	action,
	bare = false,
	className,
}: {
	icon: LucideIcon;
	title: string;
	description?: React.ReactNode;
	action?: React.ReactNode;
	bare?: boolean;
	className?: string;
}) {
	return (
		<div
			data-slot="empty-state"
			className={cn(
				"flex flex-col items-center gap-4 px-6 py-12 text-center lg:py-16",
				!bare && SURFACE,
				className,
			)}
		>
			<div className="grid size-12 place-items-center rounded-2xl bg-primary-soft text-primary-strong">
				<Icon className="size-6" aria-hidden="true" />
			</div>
			<div className="flex max-w-sm flex-col gap-1.5">
				<h2 className="font-semibold text-title">{title}</h2>
				{description ? (
					<p className="text-balance text-body text-muted-foreground">
						{description}
					</p>
				) : null}
			</div>
			{action}
		</div>
	);
}

export { EmptyState };
