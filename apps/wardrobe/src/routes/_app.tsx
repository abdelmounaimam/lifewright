// Every signed-in screen: the files under _app/. A new section is a file there and one line here. What the screens
// stand on is read here once (src/lib/home.ts).

import { AppError, AppFrame, requireViewer } from "@lifewright/app/frame";
import { ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import {
	FittingIcon,
	FriendsIcon,
	OutfitsIcon,
	StylistIcon,
} from "#/components/icons";
import { Shell } from "#/components/shell";
import { loadHome } from "#/lib/home";

const NAV = [
	{
		to: "/",
		label: "Fitting room",
		short: "Fitting",
		icon: FittingIcon,
		description: "Pick the pieces and compose the outfit",
	},
	{
		to: "/stylist",
		label: "Stylist",
		icon: StylistIcon,
		description: "Ask for looks and series",
	},
	{
		to: "/outfits",
		label: "Outfits",
		icon: OutfitsIcon,
		description: "What you made, liked and approved",
	},
	{
		to: "/friends",
		label: "Friends",
		icon: FriendsIcon,
		description: "Links to vote, and who dresses whom",
	},
] as const;

export const Route = createFileRoute("/_app")({
	beforeLoad: requireViewer,
	loader: loadHome,
	// a write, a live change and a reload read it again; going from one section to another does not
	staleTime: 60_000,
	component: Layout,
	pendingComponent: Opening,
	errorComponent: Failed,
});

function Layout() {
	const { viewer } = Route.useRouteContext();
	return <Shell viewer={viewer} nav={NAV} />;
}

/** The frame is there at once, its page a skeleton. Right after a sign in, who it is for is still being asked. */
function Opening() {
	const { viewer } = Route.useRouteContext();
	if (!viewer) return null;
	return (
		<AppFrame viewer={viewer} nav={NAV}>
			{null}
		</AppFrame>
	);
}

function Failed(props: React.ComponentProps<typeof AppError>) {
	const { viewer } = Route.useRouteContext();
	return viewer ? (
		<AppFrame viewer={viewer} nav={NAV}>
			<ScreenError {...props} title="Fitting room" />
		</AppFrame>
	) : (
		<AppError {...props} />
	);
}
