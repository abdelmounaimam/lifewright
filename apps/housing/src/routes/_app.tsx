// Every signed-in screen: the files under _app/. A new section is a file there and one line here.

import { AppError, AppFrame, requireViewer } from "@lifewright/app/frame";
import { createFileRoute } from "@tanstack/react-router";
import {
	CalendarIcon,
	HouseIcon,
	KeyRoundIcon,
	MessageSquareIcon,
} from "lucide-react";

const NAV = [
	{
		to: "/",
		label: "Today",
		icon: KeyRoundIcon,
		description: "The days left, and what waits for you",
	},
	{
		to: "/homes",
		label: "Homes",
		icon: HouseIcon,
		description: "The homes to look at, the ones you keep, the ones you refuse",
	},
	{
		to: "/contacts",
		label: "Contacts",
		icon: MessageSquareIcon,
		description: "Who you wrote to, and where each one is",
	},
	{
		to: "/visits",
		label: "Visits",
		icon: CalendarIcon,
		description: "Your visits, what clashes, and what you thought of each home",
	},
] as const;

export const Route = createFileRoute("/_app")({
	beforeLoad: requireViewer,
	component: Layout,
	errorComponent: AppError,
});

function Layout() {
	const { viewer } = Route.useRouteContext();
	return <AppFrame viewer={viewer} nav={NAV} />;
}
