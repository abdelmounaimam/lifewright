import { pageHead, ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { RowsSkeleton } from "#/screens/skeletons";
import { StylistThreadPage } from "#/screens/stylist-thread";
import { getNotes, getThread } from "#/stylist/stylist.functions";

export const Route = createFileRoute("/_app/stylist/$id")({
	head: pageHead("Stylist"),
	loader: async ({ params }) => {
		const [thread, notes] = await Promise.all([
			getThread({ data: { id: params.id } }),
			getNotes(),
		]);
		return { thread, notes };
	},
	component: StylistThreadPage,
	pendingComponent: () => <RowsSkeleton title="Stylist" back />,
	errorComponent: (p) => <ScreenError {...p} title="Stylist" />,
});
