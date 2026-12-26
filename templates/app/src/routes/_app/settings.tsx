// Settings: the common cards come with the frame, the app's own cards go in tabs of its own.

import { ScreenError } from "@lifewright/app/screen";
import { pageHead, SettingsScreen } from "@lifewright/app/settings";
import { createFileRoute } from "@tanstack/react-router";

import { GoalCard } from "#/log/goal-card";
import { getLog } from "#/log/log.functions";

export const Route = createFileRoute("/_app/settings")({
	loader: () => getLog(),
	head: pageHead("Settings"),
	component: Settings,
	errorComponent: (p) => <ScreenError {...p} title="Settings" />,
});

function Settings() {
	const { goal } = Route.useLoaderData();
	return (
		<SettingsScreen
			tabs={[{ id: "log", label: "Log", left: <GoalCard goal={goal} /> }]}
		/>
	);
}
