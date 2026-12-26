// Tabs that are pages: the sub-sections of one screen, each with its own address (a deep link, the
// Back button). The look and place of the screen tabs (screen-tabs.tsx: a pill track pinned under
// the page title, see pinned-band.tsx), but each tab is a router link and the current one carries `aria-current="page"`:
// a navigation, not a tablist, since every tab loads its own route.
//
//   <NavTabs label="Reviews" items={[
//     { to: "/reviews", label: "Summary", exact: true },
//     { to: "/reviews/open", label: "Open" },
//   ]} />

import type { LinkProps } from "@tanstack/react-router";
import { useRouterState } from "@tanstack/react-router";

import { cn } from "../lib/utils";
import { Link } from "./link";
import { PinnedBand } from "./pinned-band";

export type NavTab = {
	to: NonNullable<LinkProps["to"]>;
	label: string;
	/** current only on this exact path (a section's root), not on the paths under it */
	exact?: boolean;
	/** a count drawn after the label (what waits on that page), hidden at 0; `label` is what a screen reader hears */
	badge?: { count: number; label: string };
};

/** Whether `path` is the tab's page (or, unless `exact`, a page under it). */
export function isTabCurrent(
	tab: { to: string; exact?: boolean },
	path: string,
) {
	const p = path.replace(/\/+$/, "") || "/";
	if (p === tab.to) return true;
	return !tab.exact && p.startsWith(`${tab.to}/`);
}

function NavTabs({
	items,
	label,
	replace,
	className,
}: {
	items: readonly NavTab[];
	/** the accessible name of the navigation */
	label: string;
	/** switching tabs replaces the history entry: Back leaves the screen instead of walking its tabs */
	replace?: boolean;
	className?: string;
}) {
	const path = useRouterState({ select: (s) => s.location.pathname });
	return (
		<PinnedBand>
			<nav
				aria-label={label}
				data-pinned-tabs
				data-slot="nav-tabs"
				className={cn("grid h-12 rounded-full bg-muted p-0.5", className)}
				style={{
					gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))`,
				}}
			>
				{items.map((tab) => {
					const current = isTabCurrent(tab, path);
					return (
						<Link
							key={tab.to}
							to={tab.to}
							replace={replace}
							// the router marks only the exact page; the tab of a sub-page is marked here
							activeOptions={{ exact: true, includeSearch: false }}
							aria-current={current ? "page" : undefined}
							className={cn(
								"flex min-w-0 items-center justify-center gap-1.5 truncate rounded-full px-1 font-medium text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
								current
									? "bg-background text-foreground shadow-sm ring-1 ring-border dark:bg-card"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							{tab.label}
							{tab.badge && tab.badge.count > 0 ? (
								<>
									<span
										aria-hidden="true"
										className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 font-semibold text-[0.625rem] text-primary-foreground tabular-nums leading-none"
									>
										{tab.badge.count}
									</span>
									<span className="sr-only">{` ${tab.badge.label}`}</span>
								</>
							) : null}
						</Link>
					);
				})}
			</nav>
		</PinnedBand>
	);
}

export { NavTabs };
