import { pageHead, ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { RowsSkeleton } from "#/screens/skeletons";
import { StylistHistory } from "#/screens/stylist";

export const Route = createFileRoute("/_app/stylist/history")({
	head: pageHead("Conversations"),
	component: StylistHistory,
	pendingComponent: () => <RowsSkeleton title="Conversations" back />,
	errorComponent: (p) => <ScreenError {...p} title="Conversations" />,
});
