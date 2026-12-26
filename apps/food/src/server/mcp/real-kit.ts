// Shared by the tests of the tools on the real service (*-real.test.ts): what a person says, through the
// connector, onto the database. The person reads their foods in French and has been here a while, unless a
// test asks for someone new. Not imported by the app.

import type { FoodService } from "#/food/contract";
import type { Db, Me } from "#/server/food/me";
import { ROBIN_FR } from "#/server/food/robin";
import { closeDb, openDb, serviceFor } from "#/server/food/test-kit";

import { connect, NOON, sp } from "./test-kit.ts";
import { setClock, setServiceFactory } from "./tools/service.ts";

export const TODAY = "2026-11-21";
export const TOMORROW = "2026-11-22";

let db: Db;
/** For `before`. */
export const open = async () => {
	db = await openDb();
};
/** For `after`. */
export const close = async () => {
	setServiceFactory(null);
	setClock(null);
	await closeDb();
};

/** Their own units, foods and saved meals. */
async function usuals(svc: FoodService) {
	const unit = (foodId: string, id: string, label: string, amount: number) =>
		svc.setServings({
			foodId,
			servings: [{ id, label, amount }],
			defaultServingId: id,
		});
	await unit("ciqual:13005", "piece", "1 banana (110 g)", 110);
	await unit("ciqual:36017", "portion", "1 portion (150 g)", 150);
	await svc.setServings({
		foodId: "ciqual:19033",
		servings: [{ id: "bowl", label: "1 bowl (250 g)", amount: 250 }],
	});
	await svc.setServings({
		foodId: "ciqual:17270",
		servings: [
			{ id: "tbsp", label: "1 tbsp (13.5 g)", amount: 13.5 },
			{ id: "tsp", label: "1 tsp (5 g)", amount: 5 },
		],
	});
	const food = (
		name: string,
		brand: string | null,
		state: "raw" | "dry" | "frozen" | null,
		[kcal, protein, carbs, fat]: [number, number, number, number],
		serving?: { id: string; label: string; amount: number },
	) =>
		svc.saveFood({
			name,
			brand,
			state,
			basis: "100g",
			per100: { kcal, protein, carbs, fat },
			servings: serving ? [serving] : [],
			defaultServingId: serving?.id ?? null,
		});
	const cheese = await food(
		"Faisselle 4 % MG",
		"Rians",
		null,
		[79, 6.2, 4.1, 4.2],
	);
	await food("Boeuf haché 10 % MG", "Bigard", "raw", [172, 20.1, 0.4, 9.9], {
		id: "portion",
		label: "1 portion (125 g)",
		amount: 125,
	});
	await food("Frites au four", "Findus", "frozen", [152, 2.5, 24, 4.8]);
	await food("Pâtes coquillettes", "Lustucru", "dry", [354, 12.5, 71, 1.8]);
	await food(
		"Muesli pomme noisette sans sucre ajouté",
		"Jordans",
		null,
		[372, 9.8, 61, 8.4],
	);
	await food("Dinde, filet en tranches", "Herta", null, [108, 22, 1.2, 1.7], {
		id: "slice",
		label: "1 slice (30 g)",
		amount: 30,
	});
	await food(
		"Crème légère 15 % épaisse",
		"Bridélice",
		null,
		[168, 2.6, 4.4, 15],
	);
	const line = (foodId: string, quantity: number) => ({
		foodId,
		quantity,
		unit: "g" as const,
		servingId: null,
	});
	await svc.saveMeal({
		name: "A1 Faisselle, banane, lait",
		defaultMeal: "breakfast",
		items: [
			line(cheese.id, 250),
			line("ciqual:13005", 110),
			line("ciqual:19033", 150),
		],
	});
	await svc.saveMeal({
		name: "E1 Poulet riz",
		defaultMeal: "dinner",
		items: [line("ciqual:36017", 140), line("ciqual:9100", 60)],
	});
}

export type RealOptions = {
	/** what time it is for the service and the tools; a function may move it */
	at?: string | (() => Date);
	/** someone new: no unit, food or meal of their own */
	fresh?: boolean;
	me?: Me;
	/** before anything is asked */
	settings?: Parameters<FoodService["updateSettings"]>[0];
};

/** A client signed in as `owner`, every tool on their real log. */
export async function as(
	owner: string,
	{ at = NOON, fresh = false, me = ROBIN_FR, settings }: RealOptions = {},
) {
	const now = typeof at === "string" ? () => new Date(at) : at;
	setClock(now);
	const svc = serviceFor(db, owner, { me, now });
	if (!fresh) await usuals(svc);
	if (settings) await svc.updateSettings(settings);
	setServiceFactory(() => svc);
	const c = await connect({ me: { ...me, owner } });
	const json = (r: { out: string[] }) => JSON.parse(r.out[1] ?? "null");
	/** a call, with its first line and its JSON beside it */
	const ask = async (tool: string, args: Record<string, unknown> = {}) => {
		const r = await c.call(tool, args);
		return { ...r, said: sp(r.out[0]), j: json(r) };
	};
	return {
		...c,
		svc,
		json,
		ask,
		log: (item: Record<string, unknown>, meal = "snack") =>
			ask("log_food", { items: [item], meal }),
	};
}
