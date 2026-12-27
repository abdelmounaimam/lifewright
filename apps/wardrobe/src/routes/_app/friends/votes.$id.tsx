import { cachedRead, pageHead, ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { getVoteLinks } from "#/friends/friends.functions";
import { RowsSkeleton } from "#/screens/skeletons";
import { VoteLinkPage } from "#/screens/vote-link";

export const Route = createFileRoute("/_app/friends/votes/$id")({
	head: pageHead("Votes"),
	loader: () => cachedRead("votes", () => getVoteLinks()),
	component: VoteLinkPage,
	pendingComponent: () => <RowsSkeleton title="Votes" back />,
	errorComponent: (p) => <ScreenError {...p} title="Votes" />,
});
