import { pageHead, ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { Collections } from "#/screens/collections";
import { OutfitsSkeleton } from "#/screens/skeletons";

export const Route = createFileRoute("/_app/outfits/collections/")({
	head: pageHead("Your collections"),
	component: Collections,
	pendingComponent: () => <OutfitsSkeleton title="Your collections" />,
	errorComponent: (p) => <ScreenError {...p} title="Your collections" />,
});
