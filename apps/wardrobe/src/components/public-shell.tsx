import type { ReactNode } from "react";

import seal from "#/components/share/seal.svg";

/**
 * A page for a visitor with no account (a link to vote): the screen's height, its own scroll, no navigation. A light
 * row on top holds the mark, the page's name and the vote's progress.
 */
export function PublicShell({
	title,
	end,
	children,
}: {
	/** the page's name in the top row */
	title: string;
	/** at the row's end: the vote's progress */
	end?: ReactNode;
	children: ReactNode;
}) {
	return (
		<div className="public-shell bg-background text-foreground">
			<header className="public-bar border-b border-border bg-background pt-[env(safe-area-inset-top)]">
				<div className="mx-auto flex h-14 max-w-[1600px] items-center gap-3 px-4 sm:px-8">
					<img src={seal} alt="" className="size-7 shrink-0" />
					<p className="public-title wordmark min-w-0 truncate pt-0.5 text-[21px] leading-none">
						{title}
					</p>
					{end && (
						<div className="ml-auto flex shrink-0 items-center gap-3">
							{end}
						</div>
					)}
				</div>
			</header>
			<div className="public-scroll">{children}</div>
		</div>
	);
}
