import { pageHead, ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { RoomPictures } from "#/lib/data";
import { PiecePage } from "#/screens/piece";
import { PieceSkeleton } from "#/screens/skeletons";

export const Route = createFileRoute("/_app/piece/$id")({
	head: pageHead("The piece"),
	validateSearch: z.object({
		/** the colour to open on, by its code */
		colour: z.string().max(40).optional().catch(undefined),
	}),
	component: () => (
		<RoomPictures>
			<PiecePage />
		</RoomPictures>
	),
	pendingComponent: () => <PieceSkeleton />,
	errorComponent: (p) => <ScreenError {...p} title="The piece" />,
});
