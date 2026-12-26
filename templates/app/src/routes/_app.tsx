// Every signed-in screen: the files under _app/. A new section is a file there and one line here.

import { AppError, AppFrame, requireViewer } from "@lifewright/app/frame";
import { createFileRoute } from "@tanstack/react-router";
import { ListIcon } from "lucide-react";

const NAV = [
	{
		to: "/",
		label: "Log",
		icon: ListIcon,
		description: "What you wrote, day by day",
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
