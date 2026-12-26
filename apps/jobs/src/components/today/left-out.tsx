// The offers that a rule left out at the last look by their title, their place or their pay. Nobody read
// them: a word that is missing in Settings shows here.

import { useRead } from "@lifewright/app/screen";
import { ReadError } from "@lifewright/app/screen";
import { ButtonAnchor, ButtonLink } from "@lifewright/ui/link";
import { ResponsiveSheet } from "@lifewright/ui/responsive-sheet";
import { SheetSkeleton } from "@lifewright/ui/sheet-skeleton";
import { Part } from "@lifewright/ui/well";
import { ExternalLinkIcon } from "lucide-react";

import type { LeftOut } from "#/jobs/contract";
import { getLeftOut } from "#/server/api.functions";

export function LeftOutSheet({
	open,
	onOpenChange,
	version,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	version: unknown;
}) {
	const { value, error, retry } = useRead(
		open ? "left out" : null,
		() => getLeftOut(),
		version,
	);
	const by = new Map<string, LeftOut[]>();
	for (const o of value ?? []) by.set(o.why, [...(by.get(o.why) ?? []), o]);
	return (
		<ResponsiveSheet
			open={open}
			onOpenChange={onOpenChange}
			title="Left out unread"
			description="By their title, their place or their pay. Nobody read them."
			wide
		>
			{value ? (
				<div className="flex flex-col gap-6">
					<p className="text-pretty text-body">
						Is one of them for you? Add a word of its title to{" "}
						<ButtonLink
							to="/settings"
							variant="link"
							size="sm"
							className="h-auto p-0 text-body pointer-coarse:h-auto pointer-coarse:px-0"
						>
							the work you look for
						</ButtonLink>
						, and the next look reads it.
					</p>
					{[...by].map(([why, offers]) => (
						<Part
							key={why}
							title={`${why.charAt(0).toUpperCase()}${why.slice(1)}`}
						>
							<ul className="flex flex-col divide-y divide-border">
								{offers.map((o) => (
									<li key={o.url} className="flex items-center gap-3 py-2">
										<span className="flex min-w-0 flex-1 flex-col">
											<span className="line-clamp-2 text-body">{o.title}</span>
											<span className="text-meta text-muted-foreground">
												{o.company}
											</span>
										</span>
										<ButtonAnchor
											href={o.url}
											target="_blank"
											rel="noreferrer"
											variant="ghost"
											size="icon"
											aria-label={`Open ${o.title}`}
										>
											<ExternalLinkIcon />
										</ButtonAnchor>
									</li>
								))}
							</ul>
						</Part>
					))}
				</div>
			) : error ? (
				<ReadError error={error} onRetry={retry} />
			) : (
				<SheetSkeleton />
			)}
		</ResponsiveSheet>
	);
}
