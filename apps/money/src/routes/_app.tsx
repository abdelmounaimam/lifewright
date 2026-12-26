// Every signed-in screen: the files under _app/. A new section is a file there and one line here.

import { AppError, AppFrame, requireViewer } from "@lifewright/app/frame";
import { cachedRead } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";
import {
	ArrowLeftRightIcon,
	CalendarCheckIcon,
	ChartPieIcon,
	SunIcon,
	TargetIcon,
} from "lucide-react";

import { NOTHING_SHOWN, ShownProvider } from "#/lib/shown";
import { getShown } from "#/server/finance/api.functions";

const NAV = [
	{
		to: "/",
		label: "Today",
		icon: SunIcon,
		description: "What you can spend today, and what needs you",
	},
	{
		to: "/month",
		label: "Month",
		icon: ChartPieIcon,
		description: "Your envelopes, payday to payday",
	},
	{
		to: "/transactions",
		label: "Activity",
		icon: ArrowLeftRightIcon,
		description: "Every movement on your accounts",
	},
	{
		to: "/goals",
		label: "Goals",
		icon: TargetIcon,
		description: "What you are saving for",
	},
	{
		to: "/review",
		label: "Review",
		icon: CalendarCheckIcon,
		description: "The month looked back on, and a year of progress",
	},
] as const;

export const Route = createFileRoute("/_app")({
	beforeLoad: requireViewer,
	// without it the screens still open: they say themselves that they could not load
	loader: () =>
		cachedRead("shown", () => getShown()).catch(() => NOTHING_SHOWN),
	component: Layout,
	errorComponent: AppError,
});

function Layout() {
	const { viewer } = Route.useRouteContext();
	return (
		<ShownProvider value={Route.useLoaderData()}>
			<AppFrame viewer={viewer} nav={NAV} />
		</ShownProvider>
	);
}
