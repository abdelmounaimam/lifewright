import { cachedRead, pageHead, ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { ProfilePage } from "#/screens/profile";
import { RowsSkeleton } from "#/screens/skeletons";
import { getNotes } from "#/stylist/stylist.functions";

export const Route = createFileRoute("/_app/profile")({
	head: pageHead("Profile"),
	loader: async () => ({
		notes: await cachedRead("stylist-notes", () => getNotes()),
	}),
	component: ProfilePage,
	pendingComponent: () => <RowsSkeleton title="Profile" back />,
	errorComponent: (p) => <ScreenError {...p} title="Profile" />,
});
