import { pageHead } from "@lifewright/app/settings";
import { createFileRoute } from "@tanstack/react-router";

import { SettingsScreen } from "#/components/settings/settings-screen";
import { getSettingsPage } from "#/server/food/api.functions";

export const Route = createFileRoute("/_app/settings")({
	head: pageHead("Settings"),
	// offline or failing, Settings still opens: the frame's cards (updates, theme, sign out) work without
	// the food settings
	loader: () => getSettingsPage().catch(() => null),
	component: Settings,
});

function Settings() {
	const page = Route.useLoaderData();
	return (
		<SettingsScreen
			food={page?.settings ?? null}
			startingKcal={page?.startingKcal ?? null}
			never={page?.never ?? { said: [], unknown: [] }}
		/>
	);
}
