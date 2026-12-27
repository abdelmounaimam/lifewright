// The frame with what only this app adds: the first visit before anything else, the dock a page draws its bottom bar in,
// a section tapped that cross-fades, the strip while dressing someone, the tab icon that moves while a picture is made.

import { AppFrame } from "@lifewright/app/frame";
import { ViewerProvider } from "@lifewright/app/screen";
import { Outlet, useRouterState } from "@tanstack/react-router";
import { useMemo, useState } from "react";

import { DressingStrip } from "#/components/dressing-switch";
import { LaunchScreen } from "#/components/launch-screen";
import {
	RoomProvider,
	useOutfits,
	useProfile,
	useStyledOutfits,
	useWaiting,
} from "#/lib/data";
import { useStoredDressingFor } from "#/lib/dressing";
import { isPlainClick, useTabNavigate } from "#/lib/navigation";
import { DockContext } from "#/lib/shell";
import { useGeneratingFavicon } from "#/lib/use-generating-favicon";
import { Onboarding } from "#/screens/onboarding";

type FrameProps = React.ComponentProps<typeof AppFrame>;

/** A conversation scrolls its own box, the message box pinned under it. */
const isChatPath = (pathname: string) =>
	pathname === "/stylist" ||
	(pathname.startsWith("/stylist/") && pathname !== "/stylist/history");

export function Shell(props: Pick<FrameProps, "viewer" | "nav">) {
	const { doneAt } = useProfile();
	return (
		<LaunchScreen>
			<RoomProvider>
				{doneAt ? (
					<Frame {...props} />
				) : (
					// outside the frame, which gives the person to its screens
					<ViewerProvider value={props.viewer}>
						<Onboarding />
					</ViewerProvider>
				)}
			</RoomProvider>
		</LaunchScreen>
	);
}

function Frame({ viewer, nav }: Pick<FrameProps, "viewer" | "nav">) {
	const pathname = useRouterState({ select: (s) => s.location.pathname });
	const [dock, setDock] = useState<HTMLElement | null>(null);
	const dressing = useStoredDressingFor();
	const waiting = useWaiting();
	const mine = useOutfits();
	const styled = useStyledOutfits();
	useGeneratingFavicon(mine, styled);
	const sections = useMemo(
		() =>
			nav.map((item) =>
				item.to === "/friends" ? { ...item, badge: waiting } : item,
			),
		[nav, waiting],
	);
	const go = useTabNavigate();
	return (
		<AppFrame
			viewer={viewer}
			nav={sections}
			onSectionClick={(to, event) => {
				const item = sections.find((i) => i.to === to);
				if (!item || !isPlainClick(event) || to === pathname) return;
				event.preventDefault();
				void go({ to: item.to });
			}}
			dock={
				// under 1024 px the page's bar floats above the tab bar's capsule, a card with its margins
				<div
					ref={setDock}
					className="pointer-events-auto empty:hidden max-lg:mx-4 max-lg:mb-2"
				/>
			}
			fill={isChatPath(pathname)}
		>
			<DockContext.Provider value={dock}>
				<div className="flex flex-col gap-2 pt-[calc(env(safe-area-inset-top)+0.75rem)] empty:hidden">
					<DressingStrip />
				</div>
				{/* the draft, the chips and the grid belong to the person dressed: the page starts over with them */}
				<Outlet key={dressing ?? "me"} />
			</DockContext.Provider>
		</AppFrame>
	);
}
