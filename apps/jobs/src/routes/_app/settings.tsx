// Settings: what they look for and the companies they follow, then the common cards of the frame.

import { ScreenError } from "@lifewright/app/screen";
import { pageHead } from "@lifewright/app/settings";
import { createFileRoute } from "@tanstack/react-router";

import { SettingsScreen } from "#/components/settings/settings-screen";
import { getSettings } from "#/server/api.functions";

export const Route = createFileRoute("/_app/settings")({
	// without a connection Settings still opens: the common cards work without this app's own
	loader: () => getSettings().catch(() => null),
	head: pageHead("Settings"),
	component: Settings,
	errorComponent: (p) => <ScreenError {...p} title="Settings" />,
});

function Settings() {
	return <SettingsScreen view={Route.useLoaderData()} />;
}
