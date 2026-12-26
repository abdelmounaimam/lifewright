import { cachedAt, pageHead, ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { FoodsScreen } from "#/components/food/foods-screen";
import { ScreenSkeleton } from "#/components/kit/skeleton";
import { diaryDay } from "#/food/engine";
import { liveFood } from "#/lib/food-live";

export const Route = createFileRoute("/_app/foods")({
	loader: async ({ context }) => {
		// through the live service: offline, the copy kept on this device (the add sheet keeps it too)
		const view = await liveFood.foods();
		return {
			view,
			today: diaryDay(new Date(), context.viewer.timeZone),
			// the offline note's "as of": the kept copy's time, else now
			asOf: cachedAt(view) ?? Date.now(),
			fromCache: cachedAt(view) !== undefined,
		};
	},
	head: pageHead("Foods"),
	pendingComponent: () => <ScreenSkeleton title="Foods" />,
	errorComponent: (p) => <ScreenError title="Foods" {...p} />,
	component: Foods,
});

function Foods() {
	const { view, today } = Route.useLoaderData();
	return <FoodsScreen view={view} today={today} />;
}
