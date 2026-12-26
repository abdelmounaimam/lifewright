// Where the body weight comes from. It belongs to the food app: when both share a database, the server
// reads the weigh-ins that app publishes (src/server/body-weight.server.ts) and every screen and tool
// shows those; this app no longer takes a weigh-in of its own. On a database of its own, it keeps its own
// weigh-ins (body_logs).
//
// The logbook itself never changes: withBodyWeights builds the book a screen or a tool READS, with the
// body records' weights replaced. It is never saved or synced (the store and the MCP writes work on the
// stored logbook). The waist, which only this app holds, stays.

import type { BodyLog, Logbook } from "./types";

/** One weigh-in of the food app: the day (YYYY-MM-DD) and the kilos, as logged there. */
export type FoodWeight = { day: string; kg: number };

export type BodyWeightSource =
	/** the app's own weigh-ins (a database without the food app) */
	| { from: "app" }
	/** the food app's weigh-ins, the person's own, oldest first */
	| { from: "food"; weights: FoodWeight[] };

export const OWN_BODY_WEIGHT: BodyWeightSource = { from: "app" };

/** The id of the record that shows the food app's weigh-in of a day (never one of the logbook's ids). */
export const foodBodyId = (day: string) => `food:${day}`;
export const isFoodBodyId = (id: string) => id.startsWith("food:");

/**
 * The logbook to read: the same object when the weight is the app's own; with the food app's
 * weigh-ins in place of the app's when it comes from there (a record of the app that also holds a waist keeps it,
 * without its weight). Applying it twice gives the same book.
 */
export function withBodyWeights(
	book: Logbook,
	source: BodyWeightSource,
): Logbook {
	if (source.from === "app") return book;
	const body: Record<string, BodyLog> = {};
	for (const [id, b] of Object.entries(book.body)) {
		if (isFoodBodyId(id) || b.waist == null) continue;
		const { weight: _weight, ...rest } = b;
		body[id] = rest;
	}
	for (const w of source.weights) {
		const id = foodBodyId(w.day);
		body[id] = { id, date: w.day, weight: w.kg, updatedAt: 0 };
	}
	return { ...book, body };
}

/** Parses what /api/body-weight answers (anything else: the app's own weight). */
export function parseBodyWeightSource(value: unknown): BodyWeightSource {
	if (!value || typeof value !== "object") return OWN_BODY_WEIGHT;
	if (Reflect.get(value, "from") !== "food") return OWN_BODY_WEIGHT;
	const raw: unknown = Reflect.get(value, "weights");
	if (!Array.isArray(raw)) return OWN_BODY_WEIGHT;
	const weights: FoodWeight[] = [];
	for (const w of raw) {
		if (!w || typeof w !== "object") continue;
		const day: unknown = Reflect.get(w, "day");
		const kg: unknown = Reflect.get(w, "kg");
		if (
			typeof day === "string" &&
			/^\d{4}-\d{2}-\d{2}$/.test(day) &&
			typeof kg === "number" &&
			Number.isFinite(kg) &&
			kg > 0
		)
			weights.push({ day, kg });
	}
	return { from: "food", weights };
}

/** Said wherever this app would have taken a weigh-in. */
export const WEIGHT_IN_FOOD =
	"Body weight is logged in your food app: it shows up here from there.";
