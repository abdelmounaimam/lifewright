// The logbook: everything logged at the gym. One JSON document per person, kept in the browser
// (localStorage, so logging works with no signal) and merged with the server copy record by record.

import { dayAt } from "./measure";
import { MUSCLE_LABEL, type StoredPlan } from "./program";
import { joinOpen, mergeWorkouts, workoutRev } from "./workout-merge";

export type SetLog = {
	id: string;
	/** kg. Pull-ups: added load (0 = bodyweight, negative = assistance) */
	w: number | null;
	/** reps, or seconds for a hold */
	reps: number | null;
	/** reps in reserve (0 = failure) */
	rir: number | null;
	done: boolean;
	warm?: boolean;
	/** when this set last changed (workout-merge.ts); unset: never since the workout was started */
	at?: number;
};

export type EntryLog = {
	id: string;
	/** the plan exercise this entry fills */
	key: string;
	/** what was actually done (the alternative when swapped) */
	name: string;
	swapped?: boolean;
	/** bodyweight lift done with assistance: weights are stored negative */
	assisted?: boolean;
	sets: SetLog[];
	note?: string;
	/** when the exercise's own fields (name, note, assisted) last changed (workout-merge.ts) */
	at?: number;
};

export type Workout = {
	id: string;
	dayId: string;
	/** local date, YYYY-MM-DD */
	date: string;
	startedAt: number;
	endedAt?: number;
	deload?: boolean;
	/** the plan in use when it was started (null: none); unset when the copy does not say */
	planId?: string | null;
	entries: EntryLog[];
	note?: string;
	updatedAt: number;
	deleted?: boolean;
	/** the workout this one was joined to: the same day started on two devices (workout-merge.ts) */
	into?: string;
	// ---- what lets two copies merge set by set (workout-merge.ts) ----
	/** `updatedAt` as of the last change made by a version that stamps each part it changes */
	stampedAt?: number;
	/** when the session's own fields (finished, deleted, note) last changed */
	metaAt?: number;
	/** sets and exercises removed, by id, with when: a copy that still has one drops it */
	gone?: Record<string, number>;
	/** when a version from before the stamps last wrote to this workout */
	legacyAt?: number;
};

export type BodyLog = {
	id: string;
	date: string;
	weight?: number;
	waist?: number;
	updatedAt: number;
	deleted?: boolean;
};

export type Settings = {
	updatedAt: number;
	/** a deload week is on until this date (inclusive) */
	deloadUntil?: string;
	restSound?: boolean;
	/** the plan in use (a key of Logbook.plans); unset: no plan */
	planId?: string;
	/** when planId was chosen: merged on its own, so a device that changes another setting never undoes it */
	planUpdatedAt?: number;
	/** every plan choice, oldest first: which plan was in use on a given day (null: none) */
	planLog?: { id: string | null; at: number }[];
};

export type Logbook = {
	v: 1;
	workouts: Record<string, Workout>;
	body: Record<string, BodyLog>;
	settings: Settings;
	/** every plan kept, the one in use and the older ones */
	plans?: Record<string, StoredPlan>;
};

export const emptyLogbook = (): Logbook => ({
	v: 1,
	workouts: {},
	body: {},
	settings: { updatedAt: 0, restSound: true },
	plans: {},
});

/**
 * The history kept to 60 entries. Only the last choice of a past day says which plan that day was
 * under (planOnDate), so earlier choices of the same day go first; today's stay for "Back to".
 * The first entry (the plan in use before the history began) is never replaced: a later choice is
 * never moved back in time.
 */
export function trimLog(
	log: { id: string | null; at: number }[],
	now = Date.now(),
) {
	if (log.length <= 60) return log;
	const today = dayAt(now);
	const out = log.filter(
		(x, i) =>
			i === 0 ||
			i === log.length - 1 ||
			dayAt(x.at) === today ||
			dayAt(log[i + 1].at) !== dayAt(x.at),
	);
	if (out.length <= 60) return out;
	// still too long: the past days first (they decide due sets), then today's latest choices
	const past = out.filter((x) => dayAt(x.at) !== today);
	const todays = out.filter((x) => dayAt(x.at) === today);
	const keptToday = todays.slice(-Math.max(1, 60 - Math.min(past.length, 50)));
	const room = 60 - keptToday.length;
	const keptPast =
		past.length <= room ? past : [past[0], ...past.slice(-(room - 1))];
	return [...keptPast, ...keptToday];
}

/**
 * A copy's plan history, checked entry by entry. A copy with no history but a plan choice gets
 * one entry: that plan, since it was chosen.
 */
function cleanLog(
	x: Settings | undefined,
): { id: string | null; at: number }[] {
	const log = Array.isArray(x?.planLog)
		? x.planLog.filter(
				(e) =>
					e &&
					typeof e.at === "number" &&
					(typeof e.id === "string" || e.id === null),
			)
		: [];
	if (!log.length && x?.planId)
		return [{ id: x.planId, at: x.planUpdatedAt ?? x.updatedAt ?? 0 }];
	return log;
}

function mergeSettings(
	a: Settings | undefined,
	b: Settings | undefined,
): Settings {
	const base = (b?.updatedAt ?? 0) > (a?.updatedAt ?? 0) ? b : a;
	// a copy that does not say when it chose its plan did it when its settings last changed; a tie
	// follows the rest of the settings
	const when = (x: Settings | undefined) =>
		x?.planUpdatedAt ?? (x?.planId ? x.updatedAt : 0);
	const pa = when(a);
	const pb = when(b);
	const plan = pb > pa ? b : pa > pb ? a : base;
	return {
		...(base ?? { updatedAt: 0 }),
		// a plan id of another type (an edited storage) means no plan
		planId: typeof plan?.planId === "string" ? plan.planId : undefined,
		planUpdatedAt: plan?.planUpdatedAt,
		// the history from both copies, each choice once, oldest first (a malformed copy counts as empty)
		planLog: trimLog(
			[...cleanLog(a), ...cleanLog(b)]
				.filter(
					(x, i, all) =>
						all.findIndex((y) => y.at === x.at && y.id === x.id) === i,
				)
				.sort((x, y) => x.at - y.at),
		),
	};
}

// ---- shapes: a record that does not have the shape the app reads is dropped at the merge, so one
// bad copy (another version of the app, an edited storage) can never break the screens or the coach ----

const num = (x: unknown) => typeof x === "number" && Number.isFinite(x);
const numOrNull = (x: unknown) => x == null || num(x);
const str = (x: unknown): x is string => typeof x === "string";
const int = (x: unknown): x is number => Number.isInteger(x);
const between = (x: unknown, lo: number, hi: number) =>
	typeof x === "number" && x >= lo && x <= hi;
const obj = (x: unknown): x is Record<string, unknown> =>
	Boolean(x) && typeof x === "object" && !Array.isArray(x);

function okSet(s: unknown) {
	return (
		obj(s) &&
		str(s.id) &&
		numOrNull(s.w) &&
		numOrNull(s.reps) &&
		numOrNull(s.rir) &&
		(s.done === undefined || typeof s.done === "boolean")
	);
}
function okWorkout(w: unknown) {
	return (
		obj(w) &&
		str(w.id) &&
		str(w.dayId) &&
		str(w.date) &&
		/^\d{4}-\d{2}-\d{2}$/.test(w.date as string) &&
		num(w.startedAt) &&
		num(w.updatedAt) &&
		numOrNull(w.endedAt) &&
		(w.into === undefined || str(w.into)) &&
		(w.planId === undefined || w.planId === null || str(w.planId)) &&
		(w.note === undefined || str(w.note)) &&
		Array.isArray(w.entries) &&
		w.entries.every(
			(e) =>
				obj(e) &&
				str(e.key) &&
				str(e.name) &&
				(e.note === undefined || str(e.note)) &&
				Array.isArray(e.sets) &&
				e.sets.every(okSet),
		)
	);
}
function okBody(b: unknown) {
	return (
		obj(b) &&
		str(b.id) &&
		str(b.date) &&
		/^\d{4}-\d{2}-\d{2}$/.test(b.date) &&
		num(b.updatedAt) &&
		numOrNull(b.weight) &&
		numOrNull(b.waist) &&
		(b.weight == null || (b.weight as number) > 0) &&
		(b.waist == null || (b.waist as number) > 0)
	);
}
/**
 * Every field of a plan the screens and the coach's tools read, with its type. One check for a plan
 * from another copy (the merge) and for the plan on screen the browser sends to the coach.
 */
export function isPlanShape(p: unknown): boolean {
	return (
		obj(p) &&
		str(p.name) &&
		Array.isArray(p.days) &&
		(p.rules === undefined ||
			(Array.isArray(p.rules) &&
				p.rules.every((r) => obj(r) && str(r.title) && str(r.body)))) &&
		(p.priority === undefined ||
			(Array.isArray(p.priority) &&
				p.priority.every((m) => str(m) && Object.hasOwn(MUSCLE_LABEL, m)))) &&
		(p.goal === undefined ||
			p.goal === "build" ||
			p.goal === "cut" ||
			p.goal === "maintain") &&
		(p.summary === undefined || str(p.summary)) &&
		(p.deloadEveryWeeks === undefined ||
			(int(p.deloadEveryWeeks) && between(p.deloadEveryWeeks, 4, 12))) &&
		(p.firstDeload === undefined ||
			(str(p.firstDeload) && /^\d{4}-\d{2}-\d{2}$/.test(p.firstDeload))) &&
		(p.deloadSetsLess === undefined ||
			(int(p.deloadSetsLess) && between(p.deloadSetsLess, 0, 3))) &&
		(p.deloadLoad === undefined ||
			(int(p.deloadLoad) && between(p.deloadLoad, 40, 100))) &&
		(p.stallAfter === undefined ||
			(int(p.stallAfter) && between(p.stallAfter, 2, 12))) &&
		(p.stallSwap === undefined || typeof p.stallSwap === "boolean") &&
		p.days.length > 0 &&
		new Set(p.days.map((d) => (obj(d) ? d.weekday : null))).size ===
			p.days.length &&
		p.days.every(
			(d) =>
				obj(d) &&
				str(d.id) &&
				str(d.name) &&
				str(d.focus) &&
				(d.optional === undefined || typeof d.optional === "boolean") &&
				Number.isInteger(d.weekday) &&
				(d.weekday as number) >= 0 &&
				(d.weekday as number) <= 6 &&
				Array.isArray(d.exercises) &&
				d.exercises.every(
					(e) =>
						obj(e) &&
						str(e.key) &&
						str(e.name) &&
						str(e.cue) &&
						str(e.effort) &&
						str(e.progression) &&
						num(e.step) &&
						(e.step as number) >= 0 &&
						int(e.sets) &&
						between(e.sets, 1, 6) &&
						int(e.repMin) &&
						int(e.repMax) &&
						between(e.repMin, 1, 120) &&
						between(e.repMax, e.repMin as number, 120) &&
						Array.isArray(e.muscles) &&
						e.muscles.length > 0 &&
						e.muscles.every((m) => str(m) && Object.hasOwn(MUSCLE_LABEL, m)) &&
						Array.isArray(e.rest) &&
						num(e.rest[0]) &&
						num(e.rest[1]) &&
						between(e.rest[0], 15, 900) &&
						between(e.rest[1], e.rest[0] as number, 900) &&
						obj(e.alt) &&
						str(e.alt.name) &&
						(e.harder === undefined || str(e.harder)) &&
						(e.rir === undefined || (int(e.rir) && between(e.rir, 0, 6))) &&
						(e.rirLast === undefined ||
							(int(e.rirLast) && between(e.rirLast, 0, 6))) &&
						(e.why === undefined ||
							(obj(e.why) && str(e.why.id) && str(e.why.label))),
				),
		)
	);
}

function okPlan(p: unknown) {
	return obj(p) && str(p.id) && num(p.updatedAt) && isPlanShape(p);
}

/**
 * The checks the merge applies to each record, as type guards: a record rebuilt from the database
 * (src/server/logbook-codec.server.ts) passes the same check before it is used, like one from a device.
 */
export const isWorkoutRecord = (w: unknown): w is Workout => okWorkout(w);
export const isBodyRecord = (b: unknown): b is BodyLog => okBody(b);
export const isPlanRecord = (p: unknown): p is StoredPlan => okPlan(p);

/**
 * Record by record, the most recently changed copy wins (deletions are kept as tombstones); a workout
 * both copies hold is merged set by set (workout-merge.ts).
 */
export function mergeLogbooks(a: Logbook, b: Logbook): Logbook {
	const pick = <T extends { updatedAt: number }>(
		x: Record<string, T> | undefined,
		y: Record<string, T> | undefined,
		ok: (r: unknown) => boolean,
		// two copies of one record: by default the most recently changed, whole
		both: (p: T, q: T) => T = (p, q) => (q.updatedAt > p.updatedAt ? q : p),
	) => {
		const out: Record<string, T> = {};
		for (const src of [x, y]) {
			if (!obj(src)) continue;
			for (const [id, r] of Object.entries(src)) {
				if (!ok(r)) continue;
				out[id] = out[id] ? both(out[id], r) : r;
			}
		}
		return out;
	};
	return {
		v: 1,
		// a workout merges set by set: the phone and the assistant can both write to an open session
		workouts: joinOpen(pick(a.workouts, b.workouts, okWorkout, mergeWorkouts)),
		body: pick(a.body, b.body, okBody),
		plans: pick(a.plans, b.plans, okPlan),
		settings: mergeSettings(
			obj(a.settings) ? a.settings : undefined,
			obj(b.settings) ? b.settings : undefined,
		),
	};
}

/** What a logbook holds, record by record, as one text: two copies with the same text hold the same. */
function signature(l: Logbook) {
	return [
		// two copies changed at the same time can still hold different sets (a merge keeps the
		// latest updatedAt of the two): the parts they hold are in the signature too
		...Object.values(l.workouts).map(
			(w) => `${w.id}:${w.updatedAt}:${workoutRev(w)}`,
		),
		...Object.values(l.body).map((x) => `${x.id}:${x.updatedAt}`),
		...Object.values(l.plans ?? {}).map((x) => `p${x.id}:${x.updatedAt}`),
		`s:${l.settings.updatedAt}:${l.settings.planUpdatedAt ?? 0}:${l.settings.planLog?.length ?? 0}`,
	]
		.sort()
		.join("|");
}

export function sameLogbook(a: Logbook, b: Logbook) {
	return signature(a) === signature(b);
}

/**
 * A short tag of what a logbook holds. The phone sends its own with each read (If-None-Match): the
 * server answers "unchanged" with no body when its copy has the same, so the phone can ask often
 * while a workout is open (the assistant may be writing to it through the MCP server).
 */
export function logbookTag(l: Logbook) {
	const text = signature(l);
	let h1 = 0x811c9dc5;
	let h2 = 0x01000193;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		h1 = Math.imul(h1 ^ c, 0x01000193);
		h2 = Math.imul(h2 + c, 0x85ebca6b) ^ (h2 >>> 13);
	}
	const hex = (x: number) => (x >>> 0).toString(16).padStart(8, "0");
	return `${hex(h1)}${hex(h2)}`;
}

/** The plan in use according to the logbook (null: none). */
export function planOf(b: Logbook): StoredPlan | null {
	const id = b.settings.planId;
	const p = id ? b.plans?.[id] : undefined;
	return p && !p.deleted ? p : null;
}

/**
 * The plan in use at the end of a day (null: none), from the history of choices. Before the first
 * recorded choice: none. Undefined only when there is no history.
 */
export function planOnDate(
	s: Settings,
	date: string,
): string | null | undefined {
	const log = Array.isArray(s.planLog) ? s.planLog : [];
	if (!log.length) return undefined;
	// a plan in use before the history began is the log's first entry
	let id: string | null = null;
	for (const x of log) if (dayAt(x.at) <= date) id = x.id;
	return id;
}
