// What the app lets the other apps of the same database read: views, never its tables. Another app
// declares the columns it needs on its side, so a published view never changes: a new shape is a new
// view. Remove this file and the view when nothing is worth sharing.

import { defineView } from "@lifewright/app/server";
import { z } from "zod";

/** How many lines a person wrote each day. */
export const dailyCounts = defineView({
	schema: "starter",
	name: "daily_counts",
	columns: { owner: z.string(), day: z.string(), entries: z.number() },
	types: { owner: "text", day: "text", entries: "integer" },
});
