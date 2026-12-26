// Texts: what was written to companies, the marks they gave it, and the facts it rests on.

import {
	cachedAt,
	cachedRead,
	pageHead,
	ScreenError,
} from "@lifewright/app/screen";
import { PageSkeleton } from "@lifewright/ui/page-skeleton";
import { createFileRoute } from "@tanstack/react-router";

import { TextsScreen } from "#/components/texts/texts-screen";
import { getTexts } from "#/server/api.functions";

export const Route = createFileRoute("/_app/texts")({
	head: pageHead("Texts"),
	loader: async () => {
		const view = await cachedRead("texts", () => getTexts());
		const asOf = cachedAt(view);
		return { view, asOf, fromCache: asOf !== undefined };
	},
	pendingComponent: () => <PageSkeleton title="Texts" kind="tabs" />,
	errorComponent: (p) => <ScreenError {...p} title="Texts" />,
	component: Texts,
});

function Texts() {
	return <TextsScreen {...Route.useLoaderData().view} />;
}
