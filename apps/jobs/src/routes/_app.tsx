// Every signed-in screen: the files under _app/. A new section is a file there and one line here.

import { AppError, AppFrame, requireViewer } from "@lifewright/app/frame";
import { createFileRoute } from "@tanstack/react-router";
import {
	BriefcaseBusinessIcon,
	ChartNoAxesColumnIcon,
	FileTextIcon,
	SunIcon,
} from "lucide-react";

const NAV = [
	{
		to: "/",
		label: "Today",
		icon: SunIcon,
		description: "What waits for you, offers to decide",
	},
	{
		to: "/applications",
		label: "Applications",
		icon: BriefcaseBusinessIcon,
		description: "Where each one stands, its steps and texts",
	},
	{
		to: "/insights",
		label: "Insights",
		icon: ChartNoAxesColumnIcon,
		description: "What the search gives, by source and by month",
	},
	{
		to: "/texts",
		label: "Texts",
		icon: FileTextIcon,
		description: "Every word sent, your facts and your marks",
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
