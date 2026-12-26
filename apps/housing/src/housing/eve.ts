// The evening before a visit, one notification with its hour, for who turned it on. It is read from the
// database at each pass: when a visit moves, is added or falls after that, the right list takes its place.

import { addDays } from "@lifewright/app/dates";
import { plural } from "@lifewright/app/numbers";
import type { Job, JobContext, NotificationKind } from "@lifewright/app/server";

import type { tables } from "#/db/schema";

import { VISIT_EVE_ID, type VisitRow } from "./contract";
import { type Clock, clockIn, minutesOf } from "./engine/clock";
import { housingOf } from "./service.server";
import { type Texts, textsFor } from "./text";

const FROM = "18:00";

export const VISIT_EVE = {
	id: VISIT_EVE_ID,
	label: "The day before a visit",
	detail:
		"At 18:00, with its hour and its address. Again if it changes that evening",
	// nothing is sent that they did not ask for
	defaultOn: false,
} as const satisfies NotificationKind;

/** A notification holds no more than this: an address is given whole, or not at all. */
const BODY = 180;

/** Where it is, and who says so when nobody gave an address for the visit. */
const where = (v: VisitRow) =>
	!v.address
		? `${v.homeName}, address not said`
		: v.addressBy
			? v.address
			: `${v.address} (address of the ${v.addressSite ? `advert on ${v.addressSite}` : "home"})`;

/** What to say now about tomorrow's visits; null: not yet. `corrects`: only to replace what was said. */
export function eveOf(visits: readonly VisitRow[], now: Clock, t: Texts) {
	if (now.time < FROM) return null;
	const tomorrow = addDays(now.day, 1);
	const on = visits.filter(
		(v) => v.status === "accepted" && v.day === tomorrow && v.time,
	);
	const [first] = on;
	const same = { url: "/visits", tag: "visit-eve" };
	if (!first?.time)
		return {
			title: `No visit any more on ${t.dayLong(tomorrow)}`,
			body: "The one that was announced is not agreed any more",
			...same,
			corrects: "only" as const,
			keepMinutes: 6 * 60,
		};
	const hours = on.map((v) => t.time(v.time ?? ""));
	const whole = on.map((v, i) => `${hours[i]}, ${where(v)}`).join(". ");
	return {
		// the day by its name: a phone may show it after midnight
		title: `${plural(on.length, "visit")} on ${t.dayLong(tomorrow)}`,
		body:
			whole.length <= BODY
				? whole
				: `${hours.join(", ")}. The addresses are in the app`,
		...same,
		corrects: true as const,
		/** it is of no use once the first visit has begun */
		keepMinutes: Math.max(
			10,
			minutesOf(tomorrow, first.time) - minutesOf(now.day, now.time),
		),
	};
}

export const visitEve: Job<JobContext<typeof tables>> = {
	name: "the day before a visit",
	everyMinutes: 10,
	async run({ owners, as, notify }) {
		for (const owner of owners()) {
			const me = await as(owner);
			const now = clockIn(me.timeZone);
			if (now.time < FROM) continue;
			const eve = eveOf(
				await housingOf(me).visits(),
				now,
				textsFor(me.subject),
			);
			if (!eve) continue;
			const { keepMinutes, corrects, ...payload } = eve;
			await notify(owner, VISIT_EVE.id, payload, { keepMinutes, corrects });
		}
	},
};
