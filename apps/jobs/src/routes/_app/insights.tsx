// Insights: what the search really gives.

import {
	cachedAt,
	cachedRead,
	pageHead,
	ScreenError,
} from "@lifewright/app/screen";
import { PageSkeleton } from "@lifewright/ui/page-skeleton";
import { createFileRoute } from "@tanstack/react-router";

import { InsightsScreen } from "#/components/insights/insights-screen";
import { getInsights } from "#/server/api.functions";

export const Route = createFileRoute("/_app/insights")({
	head: pageHead("Insights"),
	loader: async () => {
		const view = await cachedRead("insights", () => getInsights());
		const asOf = cachedAt(view);
		return { view, asOf, fromCache: asOf !== undefined };
	},
	pendingComponent: () => <PageSkeleton title="Insights" kind="cards" />,
	errorComponent: (p) => <ScreenError {...p} title="Insights" />,
	component: Insights,
});

function Insights() {
	return <InsightsScreen view={Route.useLoaderData().view} />;
}
