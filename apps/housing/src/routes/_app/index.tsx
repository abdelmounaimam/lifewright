// The first screen. A route reads the data and gives it to a component: no logic here.

import {
	cachedAt,
	cachedRead,
	pageHead,
	ScreenError,
} from "@lifewright/app/screen";
import { PageSkeleton } from "@lifewright/ui/page-skeleton";
import { createFileRoute } from "@tanstack/react-router";

import { TodayScreen } from "#/components/today-screen";
import { getToday } from "#/housing/api.functions";

export const Route = createFileRoute("/_app/")({
	head: pageHead("Today"),
	loader: async () => {
		// the last answer is kept on the device: the screen still opens without a signal
		const view = await cachedRead("today", () => getToday());
		const asOf = cachedAt(view);
		return { view, asOf, fromCache: asOf !== undefined };
	},
	component: Today,
	pendingComponent: () => <PageSkeleton title="Today" kind="hero" />,
	errorComponent: (p) => <ScreenError {...p} title="Today" />,
});

function Today() {
	return <TodayScreen view={Route.useLoaderData().view} />;
}
