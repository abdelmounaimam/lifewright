// Where one person's body weight comes from (src/gym/body-weight.ts): the food app's published weigh-ins
// when this app's database also holds them, else the ones kept here. The food app publishes them as a read
// only view of its schema; this app declares the columns it reads below (apps never import each other) and
// reads them for the signed in owner only (the same label in both apps). Asked again at every read: the
// view counts from the day both apps share a database, with no setting to change here.

import { defineView, readPublishedView } from "@lifewright/app/server";
import { loggable } from "@lifewright/platform/http";
import { z } from "zod";

import { type BodyWeightSource, OWN_BODY_WEIGHT } from "#/gym/body-weight";

import { server } from "./app.server";

/** The food app's published body weight: what this app reads of it. */
const FOOD_BODY_WEIGHTS = defineView({
	schema: "food",
	name: "body_weights",
	columns: { owner: z.string(), day: z.string(), kg: z.number() },
	types: { owner: "text", day: "text", kg: "double precision" },
});

/**
 * Where `owner`'s body weight comes from now. A view that exists but breaks its contract is logged and
 * the app keeps its own weigh-ins: a broken view must not take the screens down.
 */
export async function bodyWeightSource(
	owner: string,
): Promise<BodyWeightSource> {
	try {
		const read = await readPublishedView(
			await server.getDatabase(),
			FOOD_BODY_WEIGHTS,
			{
				owner,
				orderBy: "day",
			},
		);
		if (!read.available) return OWN_BODY_WEIGHT;
		return {
			from: "food",
			weights: read.rows.map((r) => ({ day: r.day, kg: r.kg })),
		};
	} catch (err) {
		console.error(
			"[body-weight] the food app's weigh-ins not read",
			loggable(err),
		);
		return OWN_BODY_WEIGHT;
	}
}
