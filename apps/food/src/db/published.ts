// What the app lets the other apps of the same database read: views, never its tables. An app that reads
// one declares the columns it needs on its side, so a published view never changes: a new shape is a new
// view next to it. src/db/db.test.ts checks that each view is what is written here.

import { defineView } from "@lifewright/app/server";
import { z } from "zod";

/** Their weigh-in of each day: kg as logged, the day where they are, when it was logged. */
export const bodyWeights = defineView({
	schema: "food",
	name: "body_weights",
	columns: {
		owner: z.string(),
		day: z.string(),
		kg: z.number(),
		logged_at: z.date(),
	},
	types: {
		owner: "text",
		day: "text",
		kg: "double precision",
		logged_at: "timestamp with time zone",
	},
});

/** Every view the app publishes. */
export const PUBLISHED_VIEWS = [bodyWeights];
