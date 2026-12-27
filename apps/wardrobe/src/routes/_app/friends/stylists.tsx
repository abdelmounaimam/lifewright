import { pageHead, ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { FriendsStylists } from "#/screens/friends-stylists";
import { RowsSkeleton } from "#/screens/skeletons";

export const Route = createFileRoute("/_app/friends/stylists")({
	head: pageHead("Stylists"),
	component: FriendsStylists,
	pendingComponent: () => <RowsSkeleton title="Stylists" back />,
	errorComponent: (p) => <ScreenError {...p} title="Stylists" />,
});
