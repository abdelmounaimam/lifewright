import {
	cachedAt,
	pageHead,
	rememberRead,
	ScreenError,
} from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";

import { ProgressScreen } from "#/components/food/progress-screen";
import { ScreenSkeleton } from "#/components/kit/skeleton";
import { diaryDay } from "#/food/engine";
import { liveFood } from "#/lib/food-live";

// Progress: the last 7 days (averages), 4 weeks (the kcal chart, the target check), 365 days (the
// weight over 4 weeks, 12 weeks or 1 year), from one read of the rows.
export const Route = createFileRoute("/_app/progress")({
	loader: async ({ context }) => {
		const today = diaryDay(new Date(), context.viewer.timeZone);
		// through the live service: offline, its last answer on this device (read cache), maybe an
		// older day's (then week.range.to is before today and the screen says "Up to …")
		const bundle = await liveFood.progressBundle({ to: today });
		const { week, month, year } = bundle;
		return {
			week,
			month,
			year,
			today,
			// what the offline note says "as of": when the copy was kept, else now (a server render keeps
			// its own time, so a page reopened from the service worker's copy says when it was made)
			asOf: cachedAt(bundle) ?? Date.now(),
			// answered from the copy on this device (a connection that says it is up but carries nothing)
			fromCache: cachedAt(bundle) !== undefined,
			// only an answer rendered on the server skipped the read cache (a client read kept it already)
			fromServer: typeof window === "undefined",
		};
	},
	head: pageHead("Progress"),
	pendingComponent: () => <ScreenSkeleton title="Progress" />,
	errorComponent: (p) => <ScreenError title="Progress" {...p} />,
	component: Progress,
});

function Progress() {
	const { week, month, year, today, asOf, fromServer } = Route.useLoaderData();
	// who the page was rendered for (the shell's access check): the copy is filed under them only
	const { label } = Route.useRouteContext().viewer;
	// a page rendered on the server (a hard reload, a cold open) never went through the read cache:
	// keep its answer on this device too, so Progress still opens offline tomorrow on the train. Keyed
	// by the day it runs to, with the time it was read; never from a page reopened offline (the
	// service worker's old copy must not overwrite a newer "last")
	useEffect(() => {
		if (!fromServer || !navigator.onLine || !label) return;
		rememberRead(
			`progress-bundle:${week.range.to}`,
			{ week, month, year },
			{ alsoAs: "progress-bundle:last", at: asOf, owner: label },
		);
	}, [week, month, year, asOf, fromServer, label]);
	return <ProgressScreen week={week} month={month} year={year} today={today} />;
}
