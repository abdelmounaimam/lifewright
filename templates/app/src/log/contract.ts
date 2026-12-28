// What the log holds and what may be written to it, for the screen, the server and the assistant alike. Start a
// new app here: name its things and their limits, everything else follows.

import { isDay } from "@lifewright/app/dates";
import { z } from "zod";

export type Entry = {
	id: string;
	/** YYYY-MM-DD, in the person's time zone */
	day: string;
	body: string;
};

/** What the screen shows. */
export type Log = {
	today: string;
	/** lines a day they want to write */
	goal: number;
	/** the newest first */
	entries: Entry[];
};

export const daySchema = z.string().refine(isDay, "a day is YYYY-MM-DD");
export const bodySchema = z.string().trim().min(1).max(280);
export const goalSchema = z.int().min(1).max(20);

export const newEntrySchema = z.object({
	body: bodySchema,
	/** default: today */
	day: daySchema.optional(),
});
export type NewEntry = z.input<typeof newEntrySchema>;
