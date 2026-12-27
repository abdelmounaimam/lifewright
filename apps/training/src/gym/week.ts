// The training week seen from one date: a slot per plan day (the week starts on the person's own day), what
// is done, what is missed, the next session to train and the day Today opens on. Pure (the plan days
// and the workouts come in as arguments), so it runs under `node --test`.

import { addDays, doneAhead, parse, weekOffset, weekStart } from "./logic";
import { dayAt } from "./measure";
import type { PlanDay } from "./program";
import type { Logbook, Workout } from "./types";

export type WeekSlot = {
	day: PlanDay;
	/** the date of this slot in the current week */
	date: string;
	today: boolean;
	/** before today, not done, and there was a plan that day */
	missed: boolean;
	/** a day from before they started here */
	before: boolean;
	/** the finished workout that fills this day this week (the latest one when trained twice) */
	done?: Workout;
	/** done late this week, it stands for this day next week too (doneAhead) */
	ahead: boolean;
	/** the workout in progress is this day */
	active: boolean;
	/** a bonus day of the plan (PlanDay.optional) */
	optional: boolean;
};

export type WeekInput = {
	/** the days of the plan in use, in the plan's order */
	days: PlanDay[];
	/** every workout of the logbook (deleted ones are ignored) */
	workouts: Workout[];
	/** the workout in progress, if any */
	active?: Workout;
	/** today, YYYY-MM-DD */
	today: string;
	/** the day they started (startedOn): nothing is missed before it. Null: not known */
	since?: string | null;
};

/** The day this person started here: their first workout or their first plan, whichever came first. */
export function startedOn(book: Pick<Logbook, "workouts" | "settings">) {
	const plan = book.settings.planLog?.find((l) => l.id !== null);
	const all = Object.values(book.workouts)
		.filter((w) => !w.deleted)
		.map((w) => w.date);
	if (plan) all.push(dayAt(plan.at));
	return all.sort()[0] ?? null;
}

/**
 * The finished workout that fills a plan day: logged for that day, or, when it was logged under a
 * day the plan no longer has (the plan changed mid-week), on the same weekday.
 */
function doneFor(done: Workout[], d: PlanDay, ids: Set<string>) {
	return (
		done.find((w) => w.dayId === d.id) ??
		done.find((w) => !ids.has(w.dayId) && parse(w.date).getDay() === d.weekday)
	);
}

/** This week, one slot per day of the plan in use, in the plan's order. */
export function weekSlots({
	days,
	workouts,
	active,
	today,
	since,
}: WeekInput): WeekSlot[] {
	const ws = weekStart(today);
	const end = addDays(ws, 7);
	const done = workouts
		.filter((w) => !w.deleted && w.endedAt && w.date >= ws && w.date < end)
		.sort((a, b) => b.startedAt - a.startedAt);
	const ids = new Set(days.map((d) => d.id));
	const before = doneAhead(workouts, days, ws);
	const next = doneAhead(workouts, days, end)?.dayId;
	return days.map((d) => {
		const date = addDays(ws, weekOffset(d.weekday));
		const w =
			doneFor(done, d, ids) ?? (before?.dayId === d.id ? before : undefined);
		const on = active ? active.dayId === d.id : false;
		const early = Boolean(since && date < since);
		return {
			day: d,
			date,
			today: date === today,
			missed: date < today && !w && !on && !early,
			before: early,
			ahead: next === d.id,
			done: w,
			active: on,
			optional: d.optional === true,
		};
	});
}

export type NextSession = {
	day: PlanDay;
	/** its real date: this week, or next week once this week's remaining days are done */
	date: string;
	/** the date is in next week, so no slot of the strip stands for it */
	nextWeek: boolean;
};

/**
 * The next session to train, from today on: the first planned day not done nor in progress this
 * week, else the first day of next week that was not done ahead. Today counts when it is still to do.
 */
export function nextSession(
	slots: WeekSlot[],
	today: string,
): NextSession | null {
	if (!slots.length) return null;
	const end = addDays(weekStart(today), 7);
	for (let i = 0; i < 14; i++) {
		const date = addDays(today, i);
		const wd = parse(date).getDay();
		const s = slots.find((x) => x.day.weekday === wd);
		if (!s) continue;
		if (date >= end) {
			if (s.ahead) continue;
			return { day: s.day, date, nextWeek: true };
		}
		if (!s.done && !s.active) return { day: s.day, date, nextWeek: false };
	}
	return null;
}

/**
 * The strip cell Today opens on: the workout in progress, else today's slot (done or not), else the
 * next session when it falls this week. Null when the next session is next week: no cell stands for
 * it, and the card shows that session with its date.
 */
export function defaultSlot(
	slots: WeekSlot[],
	next: NextSession | null,
): WeekSlot | null {
	return (
		slots.find((s) => s.active) ??
		slots.find((s) => s.today) ??
		(next && !next.nextWeek
			? (slots.find((s) => s.day.id === next.day.id) ?? null)
			: null)
	);
}
