import { dayIn } from "@lifewright/app/dates";
import {
	cachedAt,
	cachedRead,
	pageHead,
	ScreenError,
	useViewer,
} from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { ScreenSkeleton } from "#/components/finance/skeleton";
import { TodayScreen } from "#/components/finance/today/today-screen";
import { getToday } from "#/server/finance/api.functions";

export const Route = createFileRoute("/_app/")({
	head: pageHead("Today"),
	loader: async () => {
		// the last answer is kept on the device: the screen still opens without a signal
		const view = await cachedRead("today", () => getToday());
		const asOf = cachedAt(view);
		return { view, asOf, fromCache: asOf !== undefined };
	},
	pendingComponent: () => <ScreenSkeleton title="Today" kind="today" />,
	errorComponent: (p) => <ScreenError {...p} title="Today" />,
	component: Today,
});

function Today() {
	const { view } = Route.useLoaderData();
	const { timeZone } = useViewer();
	return <TodayScreen view={view} today={dayIn(timeZone)} />;
}
