import { cachedRead, pageHead, ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { getVoteLinks } from "#/friends/friends.functions";
import { Friends } from "#/screens/friends";
import { RowsSkeleton } from "#/screens/skeletons";

export const Route = createFileRoute("/_app/friends/")({
	head: pageHead("Friends"),
	loader: () => cachedRead("votes", () => getVoteLinks()),
	component: Friends,
	pendingComponent: () => <RowsSkeleton title="Friends" />,
	errorComponent: (p) => <ScreenError {...p} title="Friends" />,
});
