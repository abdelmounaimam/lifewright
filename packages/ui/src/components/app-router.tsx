// The router settings every app with the shell shares, so a tap on a tab shows the next page at once:
//
//   const router = createRouter({ routeTree, ssr: { nonce }, ...routerDefaults });
//   return instantNavigation(router);
//
// - A page whose code and data are already here (the shell prefetches the tab bar's sections, see
//   section-prefetch.tsx) is drawn with no wait, then its data is read again behind it
//   (stale-while-revalidate: the preload stale time is 0, both caches live an hour).
// - Otherwise its skeleton is drawn with the tap (pending after 0 ms, no minimum on screen), the
//   default one for a page that declares none.
// - The same page with other search params (a day, a month, a filter) keeps its screen while it
//   loads: a skeleton there would blank what is being read and take the focus from a search field.
//
// A route does not set its own pendingMs or pendingMinMs: it would bring the wait back.

import type { AnyRouter } from "@tanstack/react-router";

import { PageSkeleton } from "./page-skeleton";

/** How long a page seen or prefetched stays ready to be drawn. */
const KEPT_MS = 60 * 60_000;

export const routerDefaults = {
	scrollRestoration: true,
	// the page scrolls inside #page-scroll (AppShell), not the window: a new screen opens at its top
	// (without this, the router copies the previous screen's offset to it), Back and Forward restore
	scrollToTopSelectors: ["#page-scroll"],
	// a link also loads its page on touch or hover
	defaultPreload: "intent" as const,
	defaultPreloadStaleTime: 0,
	defaultGcTime: KEPT_MS,
	defaultPreloadGcTime: KEPT_MS,
	defaultPendingMs: 0,
	defaultPendingMinMs: 0,
	defaultPendingComponent: PageSkeleton,
};

/** No skeleton when only the search params change (see above). */
export function instantNavigation<R extends AnyRouter>(router: R): R {
	router.subscribe("onBeforeNavigate", ({ pathChanged }) => {
		// read by the router each time it decides whether to show a pending component
		router.options.defaultPendingMs = pathChanged
			? routerDefaults.defaultPendingMs
			: Number.POSITIVE_INFINITY;
	});
	return router;
}
