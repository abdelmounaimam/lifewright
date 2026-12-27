import { pageHead, ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { OutfitDetail } from "#/screens/outfit-detail";
import { OutfitSkeleton } from "#/screens/skeletons";

export const Route = createFileRoute("/_app/outfits/$id")({
	head: pageHead("The outfit"),
	component: OutfitDetail,
	pendingComponent: () => <OutfitSkeleton />,
	errorComponent: (p) => <ScreenError {...p} title="The outfit" />,
});
