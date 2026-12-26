import { pageHead } from "@lifewright/app/screen";
import { PageSkeleton } from "@lifewright/ui/page-skeleton";
import {
	createFileRoute,
	Outlet,
	useRouterState,
} from "@tanstack/react-router";
import { useEffect } from "react";

import {
	leftCoach,
	seenCoachPath,
	useCoachShortcuts,
} from "#/components/coach-nav";

// The Coach tab: the home (the conversations) at /coach, and a chat pushed over it at /coach/new and
// /coach/c/$threadId. The access check and the tab bar come from _app.tsx.
export const Route = createFileRoute("/_app/coach")({
	head: pageHead("Coach"),
	pendingComponent: () => <PageSkeleton title="Coach" kind="table" />,
	component: CoachLayout,
});

function CoachLayout() {
	const path = useRouterState({ select: (s) => s.location.pathname });
	// the Coach tab returns to the screen left here
	useEffect(() => seenCoachPath(path), [path]);
	useEffect(() => leftCoach, []);
	useCoachShortcuts();
	// inside the shell's main: a column the height of the screen for a conversation (the shell's fill)
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<Outlet />
		</div>
	);
}
