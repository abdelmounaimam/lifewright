// The person a piece of work is for. The functions of src/gym read the plan in use and the units from
// module state: here it is set to this person's, before each piece of work that has no await in it. Two
// people's requests can then share the process: nobody ever runs with the plan or the pounds of another.

import type { Caller } from "@lifewright/app/server";

import type { tables } from "#/db/schema";
import { type Measure, measureOf, setMeasure } from "#/gym/measure";
import { setActivePlan } from "#/gym/program";
import { type Logbook, planOf, planOnDate } from "#/gym/types";

export type Me = Caller<typeof tables>;

export const measureFor = (me: Pick<Me, "subject" | "timeZone">): Measure => ({
	...measureOf(me.subject),
	timeZone: me.timeZone,
});

/** Call it again after every await. */
export function withBook(book: Logbook, measure: Measure) {
	setMeasure(measure);
	setActivePlan(
		planOf(book),
		Object.values(book.plans ?? {}).filter((p) => !p.deleted),
		(d) => planOnDate(book.settings, d),
	);
}
