import { cachedRead, pageHead, ScreenError } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { getShoppingList } from "#/outfits/outfits.functions";
import { ShoppingListPage } from "#/screens/shopping-list";
import { RowsSkeleton } from "#/screens/skeletons";

export const Route = createFileRoute("/_app/shopping-list")({
	head: pageHead("List to buy"),
	loader: () => cachedRead("list-to-buy", () => getShoppingList()),
	component: ShoppingListPage,
	pendingComponent: () => <RowsSkeleton title="List to buy" back />,
	errorComponent: (p) => <ScreenError {...p} title="List to buy" />,
});
