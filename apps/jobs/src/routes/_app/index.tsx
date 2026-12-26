// Today: what waits for the person first, then the offers to decide.

import {
	cachedAt,
	cachedRead,
	pageHead,
	ScreenError,
} from "@lifewright/app/screen";
import { PageSkeleton } from "@lifewright/ui/page-skeleton";
import { createFileRoute } from "@tanstack/react-router";

import { TodayScreen } from "#/components/today/today-screen";
import { getToday } from "#/server/api.functions";

export const Route = createFileRoute("/_app/")({
	head: pageHead("Today"),
	loader: async () => {
		const view = await cachedRead("today", () => getToday());
		const asOf = cachedAt(view);
		return { view, asOf, fromCache: asOf !== undefined };
	},
	pendingComponent: () => <PageSkeleton title="Today" kind="hero" />,
	errorComponent: (p) => <ScreenError {...p} title="Today" />,
	component: Today,
});

function Today() {
	return <TodayScreen view={Route.useLoaderData().view} />;
}
