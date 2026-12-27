import { appRouter, routerOptions } from "@lifewright/app/router";
import { createRouter } from "@tanstack/react-router";

import { installItemTransitions } from "#/lib/item-transition";

import { routeTree } from "./routeTree.gen";

export function getRouter() {
	const router = appRouter(createRouter({ routeTree, ...routerOptions() }));
	installItemTransitions(router);
	return router;
}

declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof getRouter>;
	}
}
