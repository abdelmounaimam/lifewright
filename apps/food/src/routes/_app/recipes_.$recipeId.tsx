import { APP, cachedAt, ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { logForSearch } from "#/components/food/recipe-logic";
import { RecipePage } from "#/components/food/recipe-page";
import { ScreenSkeleton } from "#/components/kit/skeleton";
import { diaryDay } from "#/food/engine";
import { liveFood } from "#/lib/food-live";

// A recipe of the book (/recipes/<id>), pushed from the book: its figures, methods, ingredients and
// steps, and "Log a portion". ?meal=&day= carry the meal and day the add sheet was opened for.
export const Route = createFileRoute("/_app/recipes_/$recipeId")({
	validateSearch: logForSearch,
	loader: async ({ context, params }) => {
		const [recipe, settings] = await Promise.all([
			liveFood.recipe(params.recipeId),
			liveFood.settings().catch(() => null),
		]);
		return {
			recipe,
			equipment: settings?.equipment ?? null,
			today: diaryDay(new Date(), context.viewer.timeZone),
			asOf: cachedAt(recipe) ?? Date.now(),
			fromCache: cachedAt(recipe) !== undefined,
		};
	},
	head: ({ loaderData }) => ({
		meta: [{ title: `${loaderData?.recipe.name ?? "Recipe"} · ${APP.name}` }],
	}),
	pendingComponent: () => <ScreenSkeleton title="Recipe" />,
	errorComponent: (p) => <ScreenError title="Recipe" {...p} />,
	component: Recipe,
});

function Recipe() {
	const { recipe, equipment, today } = Route.useLoaderData();
	const search = Route.useSearch();
	return (
		<RecipePage
			recipe={recipe}
			equipment={equipment}
			today={today}
			logFor={search}
		/>
	);
}
