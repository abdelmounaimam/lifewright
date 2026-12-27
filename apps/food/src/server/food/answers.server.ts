// What someone said of themselves outside the app, brought into it. The weight they gave at setup is their
// first weigh-in: the curve starts there. Later, what they tell their assistant goes over what Settings had.

import { eq } from "drizzle-orm";

import { foodSettings, weights } from "#/db/schema";
import type { FoodService } from "#/food/contract";
import { server } from "#/server/app.server";

import { type Me, numberOf, startSettings } from "./me";
import { settingsOf } from "./service.server";

/**
 * The weight of the setup, as the weigh-in of the day the app first opens for them. Once: a weigh-in that they
 * removed does not come back.
 */
export async function firstWeighIn(me: Me): Promise<void> {
	const kg = numberOf(me.answers.weight);
	if (kg === null) return;
	const { appMeta } = server.tables;
	await me.db.transaction(async (tx) => {
		const once = await tx
			.insert(appMeta)
			.values({ key: `first weigh-in:${me.owner}`, value: { kg } })
			.onConflictDoNothing()
			.returning({ key: appMeta.key });
		if (!once.length) return;
		const [any] = await tx
			.select({ day: weights.day })
			.from(weights)
			.where(eq(weights.owner, me.owner))
			.limit(1);
		if (!any)
			await tx
				.insert(weights)
				.values({ owner: me.owner, day: me.today, kg, createdAt: new Date() });
	});
}

/** They told their assistant something else (the frame says what changed): only that goes over Settings. */
export async function answersChanged(
	me: Me,
	was: Me["answers"],
): Promise<void> {
	const kg = numberOf(me.answers.weight);
	if ("weight" in was && kg !== null)
		await me.db
			.insert(weights)
			.values({ owner: me.owner, day: me.today, kg, createdAt: new Date() })
			.onConflictDoUpdate({
				target: [weights.owner, weights.day],
				set: { kg, createdAt: new Date() },
			});

	const [saved] = await me.db
		.select({ owner: foodSettings.owner })
		.from(foodSettings)
		.where(eq(foodSettings.owner, me.owner));
	// nothing saved in the app: the answers are read as they are
	if (!saved) return;
	const now = startSettings(me.answers);
	const targets = {
		...("energyTarget" in was && { kcal: now.targets.kcal }),
		...("proteinTarget" in was && { protein: now.targets.protein }),
	};
	const patch: Parameters<FoodService["updateSettings"]>[0] = {
		// from today: the days before keep the target of their time
		...(Object.keys(targets).length && { targets }),
		...("goal" in was && {
			trackOnly: now.trackOnly,
			pace: { goal: now.pace.goal },
		}),
		...("kitchen" in was && { equipment: now.equipment }),
	};
	if (Object.keys(patch).length) await settingsOf(me).updateSettings(patch);
}
