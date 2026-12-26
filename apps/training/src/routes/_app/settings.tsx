import { pageHead } from "@lifewright/app/settings";
import { createFileRoute } from "@tanstack/react-router";

import { Settings } from "#/components/gym/settings";

export const Route = createFileRoute("/_app/settings")({
	head: pageHead("Settings"),
	component: Settings,
});
