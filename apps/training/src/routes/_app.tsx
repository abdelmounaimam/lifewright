// Every signed-in screen: the files under _app/. A new section is a file there and one line here.

import { AppError, AppFrame, requireViewer } from "@lifewright/app/frame";
import { cachedRead } from "@lifewright/app/screen";
import {
	createFileRoute,
	Outlet,
	useRouterState,
} from "@tanstack/react-router";
import {
	ChartLineIcon,
	DumbbellIcon,
	ListChecksIcon,
	MessageCircleIcon,
} from "lucide-react";
import { useEffect } from "react";

import {
	Dock,
	useCoachReturn,
	useHashScroll,
	usePreloadScreens,
} from "#/components/dock";
import { RestAnnouncer } from "#/components/gym/rest-timer";
import { TabBarNewChat } from "#/components/new-chat-button";
import { measureOf, setMeasure } from "#/gym/measure";
import { serverChanged, signedIn } from "#/gym/store";
import { CoachProvider, NO_COACH } from "#/lib/coach";
import { isChatPath } from "#/lib/composer-focus";
import { getCoach } from "#/server/coach.functions";

const NAV = [
	{
		to: "/",
		label: "Today",
		icon: DumbbellIcon,
		description: "This week and today's workout",
	},
	{
		to: "/plan",
		label: "Plan",
		icon: ListChecksIcon,
		description: "Your days, the rules and your plans",
	},
	{
		to: "/progress",
		label: "Progress",
		icon: ChartLineIcon,
		description: "Volume, lifts, body weight and history",
	},
	{
		to: "/coach",
		label: "Coach",
		icon: MessageCircleIcon,
		description: "Your questions, answered by the coach you follow",
	},
] as const;

export const Route = createFileRoute("/_app")({
	beforeLoad: requireViewer,
	// the screens work without it: they then quote nobody
	loader: () => cachedRead("coach", () => getCoach()).catch(() => NO_COACH),
	component: Layout,
	errorComponent: AppError,
});

function Layout() {
	const { viewer } = Route.useRouteContext();
	// the units and the dates every screen below is written with, before any of them draws
	setMeasure(measureOf(viewer));
	const chat = useRouterState({
		select: (s) => isChatPath(s.location.pathname),
	});
	const onSectionClick = useCoachReturn();
	usePreloadScreens();
	useHashScroll();
	// every store on the device follows the person signed in, and never shows or merges another one's data
	const { label } = viewer;
	useEffect(() => {
		if (label) signedIn(label);
	}, [label]);
	return (
		<CoachProvider value={Route.useLoaderData()}>
			<AppFrame
				viewer={viewer}
				nav={NAV}
				onSectionClick={onSectionClick}
				tabBarEnd={<TabBarNewChat />}
				dock={<Dock />}
				// a conversation scrolls its own box, with the composer pinned under it
				fill={chat}
				// Claude logs a set, another device changes the plan: the logbook syncs at once
				refresh={serverChanged}
				// outside the dock, which is hidden while typing: "Rest over" is still announced
				after={<RestAnnouncer />}
			>
				{chat ? (
					<Outlet />
				) : (
					// the screens are one column, 34rem of content
					<div className="mx-auto w-full max-w-[34rem]">
						<Outlet />
					</div>
				)}
			</AppFrame>
		</CoachProvider>
	);
}
