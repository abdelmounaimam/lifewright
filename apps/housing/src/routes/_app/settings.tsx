// Settings: the common cards come with the frame, the app's own cards go in tabs of its own.

import { ScreenError } from "@lifewright/app/screen";
import { pageHead, SettingsScreen } from "@lifewright/app/settings";
import { createFileRoute } from "@tanstack/react-router";
import { CalendarIcon } from "lucide-react";

import { PapersCard, SearchCard, SitesCard } from "#/components/settings-cards";
import { getSettings } from "#/housing/api.functions";
import { VISIT_EVE_ID } from "#/housing/contract";

export const Route = createFileRoute("/_app/settings")({
	loader: () => getSettings(),
	head: pageHead("Settings"),
	component: Settings,
	errorComponent: (p) => <ScreenError {...p} title="Settings" />,
});

function Settings() {
	const { search, papers, sources, run } = Route.useLoaderData();
	return (
		<SettingsScreen
			tabs={[
				{
					id: "search",
					label: "Search",
					left: <SearchCard search={search} />,
					right: <SitesCard sources={sources} run={run} />,
				},
				{ id: "file", label: "File", left: <PapersCard papers={papers} /> },
			]}
			kindIcons={{ [VISIT_EVE_ID]: CalendarIcon }}
			connectorReach="It reads and writes your search, and never sends a message for you."
		/>
	);
}
