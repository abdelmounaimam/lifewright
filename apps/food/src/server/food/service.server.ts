// The FoodService of the contract for one person: what the screens (api.functions.ts) and the tools
// both call, so they always agree.
//
//   const day = await foodOf(await server.as(currentOwner())).day();
//
// Ciqual is imported before the first call of the process, when its version changed.

import { BUILD } from "@lifewright/app/server";

import { appEnv } from "#/env.server";
import type {
	FoodService,
	GenericFoodSource,
	ProductSource,
} from "#/food/contract";
import { createCiqualSource, createProductSource } from "#/food/sources";
import { server } from "#/server/app.server";

import { seedCiqual } from "./catalog.server";
import { createFoodService } from "./core.server";
import { type Me, personOf } from "./me";

let products: ProductSource | null = null;
let ciqual: GenericFoodSource | null = null;
let imported: Promise<void> | null = null;

/** The product source of this process (src/env.server.ts, FOOD_SOURCE). */
export function productSource(): ProductSource {
	products ??= createProductSource(appEnv.raw(), {
		version: BUILD.id,
	});
	return products;
}

function ciqualSource(): GenericFoodSource {
	ciqual ??= createCiqualSource();
	return ciqual;
}

/** Imports Ciqual once per process (and again only when its version changes). */
function ensureCiqual(db: Me["db"]): Promise<void> {
	// app.server.ts imports the tools, which import this file: the server is read when something is asked
	imported ??= seedCiqual(db, ciqualSource(), server.tables.appMeta).then(
		() => undefined,
		(err) => {
			// the next call tries again
			imported = null;
			throw err;
		},
	);
	return imported;
}

const depsOf = (me: Me) => ({
	db: me.db,
	person: personOf(me),
	products: productSource(),
	ciqual: ciqualSource(),
});

export const foodOf = (me: Me): FoodService =>
	createFoodService(me.owner, {
		...depsOf(me),
		ready: () => ensureCiqual(me.db),
	});

/** For work on the settings alone, inside a transaction: the import of Ciqual must not depend on its end. */
export const settingsOf = (
	me: Me,
): Pick<FoodService, "settings" | "updateSettings"> =>
	createFoodService(me.owner, depsOf(me));
