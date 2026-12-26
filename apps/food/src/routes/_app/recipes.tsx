import { cachedAt, pageHead, ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { RecipeBook } from "#/components/food/recipe-book";
import { bookSearch } from "#/components/food/recipe-logic";
import { ScreenSkeleton } from "#/components/kit/skeleton";
import { liveFood } from "#/lib/food-live";

// The recipe book (/recipes): ?filter=breakfast|main|snack|all, ?all=1 shows what their kitchen cannot
// cook too, ?meal=&day= the meal and day the add sheet was opened for (carried to a recipe's log sheet).
export const Route = createFileRoute("/_app/recipes")({
	validateSearch: bookSearch,
	loader: async () => {
		// through the live service: offline, the copy kept on this device. Their kitchen says what is
		// missing; without it (offline) a recipe says everything its method needs
		const [cards, settings] = await Promise.all([
			liveFood.recipes(),
			liveFood.settings().catch(() => null),
		]);
		return {
			cards,
			equipment: settings?.equipment ?? null,
			asOf: cachedAt(cards) ?? Date.now(),
			fromCache: cachedAt(cards) !== undefined,
		};
	},
	head: pageHead("Recipes"),
	pendingComponent: () => <ScreenSkeleton title="Recipes" />,
	errorComponent: (p) => <ScreenError title="Recipes" {...p} />,
	component: Recipes,
});

function Recipes() {
	const { cards, equipment } = Route.useLoaderData();
	const search = Route.useSearch();
	return <RecipeBook cards={cards} equipment={equipment} search={search} />;
}
