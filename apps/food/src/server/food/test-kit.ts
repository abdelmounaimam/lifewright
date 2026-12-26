// Shared by the tests that run on the real service (*.test.ts): the database of the app in memory, the
// real Ciqual file, the recorded products instead of the network, and a clock that does not move. Not
// imported by the app.

import type { FoodService, ProductSource } from "#/food/contract";
import { createCiqualSource, createMockSource } from "#/food/sources";
import { server } from "#/server/app.server";

import { seedCiqual } from "./catalog.server";
import { createFoodService, type FoodDeps } from "./core.server";
import { type Db, type Me, personOf } from "./me";
import { ROBIN_FR } from "./robin";

/** Saturday 21 Nov 2026, 12:00 where Robin is. */
export const NOW = new Date("2026-11-21T11:00:00Z");
export const TODAY = "2026-11-21";

export const ciqual = createCiqualSource();
export const { appMeta } = server.tables;
export const closeDb = server.closeDb;

let ready: Promise<Db> | null = null;
/** The database, migrated, with the foods of Ciqual in it. */
export function openDb(): Promise<Db> {
	ready ??= (async () => {
		const db = await server.getDb();
		await seedCiqual(db, ciqual, appMeta, NOW);
		return db;
	})();
	return ready;
}

/** The work left for after an answer: a test that needs it done awaits these. */
export const background: Promise<unknown>[] = [];

export type ServiceOptions = {
	products?: ProductSource;
	now?: () => Date;
	/** who they are, when it matters (default: Robin, who reads the foods in French) */
	me?: Me;
	recipes?: FoodDeps["recipes"];
};

/** The log of `owner`, as the screens and the tools get it. */
export function serviceFor(
	db: Db,
	owner: string,
	opts: ServiceOptions = {},
): FoodService {
	return createFoodService(owner, {
		db,
		person: personOf(opts.me ?? ROBIN_FR),
		products: opts.products ?? createMockSource(),
		ciqual,
		now: opts.now ?? (() => NOW),
		background: (work) => background.push(work),
		recipes: opts.recipes,
	});
}
