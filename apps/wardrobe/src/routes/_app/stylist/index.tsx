import { pageHead, ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { RowsSkeleton } from "#/screens/skeletons";
import { StylistHomePage } from "#/screens/stylist";

export const Route = createFileRoute("/_app/stylist/")({
	head: pageHead("Stylist"),
	component: StylistHomePage,
	pendingComponent: () => <RowsSkeleton title="Stylist" />,
	errorComponent: (p) => <ScreenError {...p} title="Stylist" />,
});
