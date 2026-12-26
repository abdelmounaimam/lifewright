// Applications: the table. `?open=` opens one of them, for a link from another screen.

import {
	cachedAt,
	cachedRead,
	pageHead,
	ScreenError,
} from "@lifewright/app/screen";
import { PageSkeleton } from "@lifewright/ui/page-skeleton";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { ApplicationsScreen } from "#/components/applications/applications-screen";
import { getApplications } from "#/server/api.functions";

export const Route = createFileRoute("/_app/applications")({
	head: pageHead("Applications"),
	validateSearch: z.object({
		open: z.string().max(60).optional().catch(undefined),
	}),
	loader: async () => {
		const view = await cachedRead("applications", () => getApplications());
		const asOf = cachedAt(view);
		return { view, asOf, fromCache: asOf !== undefined };
	},
	pendingComponent: () => <PageSkeleton title="Applications" kind="table" />,
	errorComponent: (p) => <ScreenError {...p} title="Applications" />,
	component: Applications,
});

function Applications() {
	return (
		<ApplicationsScreen
			view={Route.useLoaderData().view}
			open={Route.useSearch().open}
		/>
	);
}
