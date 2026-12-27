import { pageHead, ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { RoomPictures } from "#/lib/data";
import { Review } from "#/screens/review";
import { RowsSkeleton } from "#/screens/skeletons";

export const Route = createFileRoute("/_app/review")({
	head: pageHead("The outfit"),
	component: () => (
		<RoomPictures>
			<Review />
		</RoomPictures>
	),
	pendingComponent: () => <RowsSkeleton title="The outfit" back />,
	errorComponent: (p) => <ScreenError {...p} title="The outfit" />,
});
