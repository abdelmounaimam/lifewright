import { pageHead, ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { CollectionDetail } from "#/screens/collections";
import { OutfitsSkeleton } from "#/screens/skeletons";

export const Route = createFileRoute("/_app/outfits/collections/$id")({
	head: pageHead("Collection"),
	component: CollectionDetail,
	pendingComponent: () => <OutfitsSkeleton title="Collection" />,
	errorComponent: (p) => <ScreenError {...p} title="Collection" />,
});
