import { pageHead, ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { Outfits } from "#/screens/outfits";
import { OutfitsSkeleton } from "#/screens/skeletons";

export const Route = createFileRoute("/_app/outfits/")({
	head: pageHead("Outfits"),
	validateSearch: z.object({
		show: z.literal("liked").optional().catch(undefined),
	}),
	component: Outfits,
	pendingComponent: () => <OutfitsSkeleton title="Outfits" />,
	errorComponent: (p) => <ScreenError {...p} title="Outfits" />,
});
