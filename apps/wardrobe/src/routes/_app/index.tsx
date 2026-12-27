import { ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { RoomPictures } from "#/lib/data";
import { SlotIdSchema } from "#/rack/contract";
import { FittingRoom } from "#/screens/fitting-room";
import { FittingRoomSkeleton } from "#/screens/skeletons";

export const Route = createFileRoute("/_app/")({
	validateSearch: z.object({
		/** the place to open on */
		slot: SlotIdSchema.optional().catch(undefined),
		/** the sheet that adds a piece: "new", "typed", or the draft being corrected */
		add: z.string().max(64).optional().catch(undefined),
	}),
	component: () => (
		<RoomPictures>
			<FittingRoom />
		</RoomPictures>
	),
	pendingComponent: FittingRoomSkeleton,
	errorComponent: (p) => <ScreenError {...p} title="Fitting room" />,
});
