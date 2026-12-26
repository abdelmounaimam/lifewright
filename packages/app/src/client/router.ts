import { instantNavigation, routerDefaults } from "@lifewright/ui/app-router";
import type { AnyRouter } from "@tanstack/react-router";
import { getGlobalStartContext } from "@tanstack/react-start";

/**
 * What every app gives its router, next to its own route tree. Its src/router.tsx:
 *
 *   export const getRouter = () =>
 *     appRouter(createRouter({ routeTree, ...routerOptions() }));
 */
export function routerOptions() {
	// Server: the CSP nonce of this request (set by src/start.ts). The router puts it on every inline
	// script it renders and in <meta property="csp-nonce">, where the client reads it back.
	const context = getGlobalStartContext() as { nonce?: string } | undefined;
	return {
		ssr: { nonce: context?.nonce },
		// preload, pending skeleton, caches and scroll: the settings every app shares
		...routerDefaults,
	};
}

/** Behaviour of the router once built: a filter in the address never blanks the screen being read. */
export const appRouter = <R extends AnyRouter>(router: R): R =>
	instantNavigation(router);
