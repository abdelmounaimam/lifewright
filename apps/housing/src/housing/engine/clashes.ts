// Two visits that cannot both be made. The time of the way between two homes is only known when someone
// gave it: without one, two visits that are close in time are a question, never a made up figure.

import type { Clash, Slot, VisitStatus, Way } from "../contract";
import { holdsTime, readWish, type Wish } from "./asked";
import { type Clock, minutesOf } from "./clock";

/** How long a visit is taken to last when nobody said. */
export const USUAL_MINUTES = 30;
/** Under this time between two visits, and without a known way, the person is asked to check it. */
export const CLOSE_MINUTES = 90;
/** The same building or the next one: there is no way to speak of. */
const NEXT_DOOR_KM = 0.2;

/** Whether this time is behind: an agreed visit once it has ended, for someone who is late; a time that is
 * only offered as soon as it has begun. */
export function isPast(
	v: { status: VisitStatus; minutes: number | null },
	day: string,
	time: string | null,
	now: Clock,
): boolean {
	if (!time) return day < now.day;
	const lasts = v.status === "accepted" ? (v.minutes ?? USUAL_MINUTES) : 0;
	return minutesOf(day, time) + lasts < minutesOf(now.day, now.time);
}

/**
 * The times that a visit takes in their days: the one that is agreed or offered, and the one they asked
 * for. Several times on offer take none until they choose: another one may fit.
 */
export function timesOf(
	v: {
		status: VisitStatus;
		day: string | null;
		time: string | null;
		minutes: number | null;
		slots: readonly Slot[];
	},
	/** what they asked for it, while it is not done */
	wish: Wish | null,
	now: Clock,
): Slot[] {
	// they do not go
	if (!holdsTime(v) || wish?.kind === "decline_visit") return [];
	const wanted = wish && readWish(wish.note).at;
	const times = wanted ? [wanted] : [];
	if (v.day && v.time) {
		const { day, time } = v;
		if (
			wish?.kind !== "accept_visit" &&
			!(wanted?.day === day && wanted.time === time)
		)
			times.push({ day, time });
	} else if (!wanted) {
		const left = v.slots.filter((s) => !isPast(v, s.day, s.time, now));
		if (left.length === 1) times.push(...left);
	}
	return times.filter((s) => !isPast(v, s.day, s.time, now));
}

/** A visit at one of the times it takes. */
export type Timed = Slot & {
	id: string;
	homeId: string;
	homeName: string;
	minutes: number | null;
};
export type Between = (
	a: string,
	b: string,
) => { distanceKm: number | null; way: Way | null };

/** What stands in the way of a visit at this slot, among the times that the others take. */
export function clashesAt(
	visit: Pick<Timed, "id" | "homeId" | "minutes">,
	slot: Slot,
	others: readonly Timed[],
	between: Between,
): Clash[] {
	const start = minutesOf(slot.day, slot.time);
	const end = start + (visit.minutes ?? USUAL_MINUTES);
	const out: Clash[] = [];
	for (const o of others) {
		if (o.id === visit.id) continue;
		const otherStart = minutesOf(o.day, o.time);
		const otherEnd = otherStart + (o.minutes ?? USUAL_MINUTES);
		const gap = Math.max(otherStart - end, start - otherEnd);
		// two visits of one home, one after the other, are one trip
		if (gap >= 0 && o.homeId === visit.homeId) continue;
		const { distanceKm, way } = between(visit.homeId, o.homeId);
		const kind =
			gap < 0
				? "overlap"
				: way
					? way.minutes > gap && "tight"
					: gap < CLOSE_MINUTES &&
						(distanceKm === null || distanceKm > NEXT_DOOR_KM) &&
						"check";
		if (kind)
			out.push({
				kind,
				at: slot,
				visitId: o.id,
				homeId: o.homeId,
				homeName: o.homeName,
				time: o.time,
				gap,
				distanceKm,
				way,
			});
	}
	return out.sort((a, b) => a.gap - b.gap);
}
