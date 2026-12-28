// Every change a person can make to the logbook, as pure functions: a logbook in, a logbook out.
// The phone's store (store.ts) and the MCP server (server/mcp.server.ts) both call these, so a set
// logged by tapping and a set logged through the assistant follow exactly the same rules. A new action
// goes in `actions` below: the MCP parity table (server/mcp-parity.ts) then fails to type-check
// until it says which tool does the same thing, or why it stays on the phone.
//
// Functions that read the plan (dayPlan, byKey) use the plan set with setActivePlan: the caller
// sets it from the logbook first (the store does it on every change, the server per request).

import { type DayId, dayPlan, lastSession } from "./logic";
import { byKey, lighterWeek, planFor, type StoredPlan } from "./program";
import {
	type BodyLog,
	type EntryLog,
	type Logbook,
	type SetLog,
	type Settings,
	trimLog,
	type Workout,
} from "./types";
import {
	adopt,
	later,
	sameContent,
	stampChanges,
	undoChange,
} from "./workout-merge";

/** The time, the local date and an id maker: given by the caller, so the functions stay pure. */
export type Clock = { now: number; today: string; uid: () => string };

export const uid = () =>
	Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export const liveWorkouts = (b: Logbook) =>
	Object.values(b.workouts)
		.filter((w) => !w.deleted)
		.sort((a, b) => b.startedAt - a.startedAt);

export function activeWorkout(b: Logbook) {
	return liveWorkouts(b).find((w) => !w.endedAt);
}

// ---- building blocks (not actions on their own) ----

export function updateWorkout(
	book: Logbook,
	id: string,
	fn: (w: Workout) => Workout,
	now: number,
): Logbook {
	const stored = book.workouts[id];
	if (!stored) return book;
	// every part the change touches is stamped (workout-merge.ts): another copy of this workout,
	// changed elsewhere at the same time, merges with this one set by set
	const w = adopt(stored);
	const next = fn(w);
	if (sameContent(w, next)) return book;
	const at = later(now, w.updatedAt);
	return {
		...book,
		workouts: { ...book.workouts, [id]: stampChanges(w, next, at) },
	};
}

export function updateEntry(
	book: Logbook,
	wid: string,
	eid: string,
	fn: (e: EntryLog) => EntryLog,
	now: number,
): Logbook {
	return updateWorkout(
		book,
		wid,
		(w) => ({
			...w,
			entries: w.entries.map((e) => (e.id === eid ? fn(e) : e)),
		}),
		now,
	);
}

/** When a change of the settings counts as made (see later). */
const settingsAt = (book: Logbook, now: number) =>
	later(
		now,
		book.settings.updatedAt,
		book.settings.planUpdatedAt,
		book.settings.planLog?.at(-1)?.at,
	);

/** An exercise as a session starts it. One done with assistance last time is done with it again. */
function newEntry(
	book: Logbook,
	ex: { key: string; name: string; sets: number; swapped?: boolean },
	uid: () => string,
): EntryLog {
	const { sets, ...own } = ex;
	const last = lastSession(book, ex.name)?.top?.w;
	const assisted =
		planFor(ex.key, ex.name)?.progression === "bodyweight" &&
		(last == null ? /^assisted\b/i.test(ex.name) : last < 0);
	return {
		id: uid(),
		...own,
		...(assisted ? { assisted } : {}),
		// suggestions show as placeholders; ticking a set commits them
		sets: Array.from({ length: Math.max(1, sets) }, () => ({
			id: uid(),
			w: null,
			reps: null,
			rir: null,
			done: false,
		})),
	};
}

/** The history with a new plan choice. The first choice ever also records the plan in use before it. */
function logChoice(book: Logbook, id: string | null, at: number) {
	const st = book.settings;
	const log = Array.isArray(st.planLog) ? st.planLog : [];
	const seed = log.length ? [] : [{ id: st.planId ?? null, at: 0 }];
	return trimLog([...seed, ...log, { id, at }]);
}

// ---- workouts ----

/**
 * Open today's session for a plan day. An open session is returned as is: never two at once.
 * `past`: a session done on an earlier day and logged now (through the assistant): its date, and a start
 * time on that day, so the log stays in the order the sessions were done.
 */
function startWorkout(
	book: Logbook,
	dayId: DayId,
	c: Clock,
	past?: { date: string; startedAt: number },
): { book: Logbook; id: string } {
	const open = activeWorkout(book);
	if (open) return { book, id: open.id };
	const day = dayPlan(dayId);
	const date = past?.date ?? c.today;
	// a deload still running covers today; for a past day nothing says it ran then
	const deload =
		!past &&
		Boolean(book.settings.deloadUntil && book.settings.deloadUntil >= c.today);
	const less = deload ? lighterWeek().setsLess : 0;
	const entries = day.exercises.map((ex) =>
		newEntry(book, { key: ex.key, name: ex.name, sets: ex.sets - less }, c.uid),
	);
	const w: Workout = {
		id: c.uid(),
		dayId,
		planId: book.settings.planId ?? null,
		date,
		startedAt: past?.startedAt ?? c.now,
		deload,
		entries,
		updatedAt: c.now,
		stampedAt: c.now,
		metaAt: c.now,
	};
	return {
		book: { ...book, workouts: { ...book.workouts, [w.id]: w } },
		id: w.id,
	};
}

/** Change a set: weight, reps, reps in reserve, ticked or not. */
function updateSet(
	book: Logbook,
	wid: string,
	eid: string,
	sid: string,
	patch: Partial<SetLog>,
	now: number,
) {
	return updateEntry(
		book,
		wid,
		eid,
		(e) => ({
			...e,
			sets: e.sets.map((s) => (s.id === sid ? { ...s, ...patch } : s)),
		}),
		now,
	);
}

/** One more set, with the last set's weight as a start. */
function addSet(book: Logbook, wid: string, eid: string, c: Clock) {
	return updateEntry(
		book,
		wid,
		eid,
		(e) => {
			const last = e.sets.at(-1);
			return {
				...e,
				sets: [
					...e.sets,
					{
						id: c.uid(),
						w: last?.w ?? null,
						reps: null,
						rir: null,
						done: false,
					},
				],
			};
		},
		c.now,
	);
}

function removeSet(
	book: Logbook,
	wid: string,
	eid: string,
	sid: string,
	now: number,
) {
	return updateEntry(
		book,
		wid,
		eid,
		(e) => ({ ...e, sets: e.sets.filter((s) => s.id !== sid) }),
		now,
	);
}

/**
 * Swap a plan slot between its main exercise and the alternative. Sets already ticked keep their
 * exercise: the rest move to a new entry right after, so history never mixes the two.
 * `to`: another exercise done in that slot instead (the machine was taken), by its name; the app's
 * own button only knows the plan's alternative.
 */
function swapExercise(
	book: Logbook,
	wid: string,
	eid: string,
	c: Clock,
	to?: { name: string },
) {
	return updateWorkout(
		book,
		wid,
		(w) => {
			const k = w.entries.findIndex((e) => e.id === eid);
			const e = w.entries[k];
			const ex = byKey(e?.key ?? "");
			if (!e || !ex) return w;
			if (to && to.name === e.name) return w;
			const toAlt = e.name === ex.name;
			const name = to?.name ?? (toAlt ? ex.alt.name : ex.name);
			// new sets, with new ids: the ones they replace are removed from the first exercise, and
			// a set never belongs to two exercises when two copies merge
			const moved = newEntry(
				book,
				{
					key: e.key,
					name,
					swapped: name !== ex.name,
					sets: e.sets.filter((x) => !x.done).length,
				},
				c.uid,
			);
			const kept = e.sets.filter((x) => x.done);
			const entries = [...w.entries];
			entries.splice(
				k,
				1,
				...(kept.length ? [{ ...e, sets: kept }, moved] : [moved]),
			);
			return { ...w, entries };
		},
		c.now,
	);
}

/** Bodyweight lift done with assistance (or not): the weights not ticked yet change sign. */
function setAssisted(
	book: Logbook,
	wid: string,
	eid: string,
	assisted: boolean,
	now: number,
) {
	return updateEntry(
		book,
		wid,
		eid,
		(x) =>
			Boolean(x.assisted) === assisted
				? x
				: {
						...x,
						assisted,
						sets: x.sets.map((y) =>
							y.done || y.w == null ? y : { ...y, w: -y.w },
						),
					},
		now,
	);
}

function setEntryNote(
	book: Logbook,
	wid: string,
	eid: string,
	note: string,
	now: number,
) {
	return updateEntry(
		book,
		wid,
		eid,
		(x) => ({ ...x, note: note.trim() || undefined }),
		now,
	);
}

/**
 * An exercise of the plan added to a session that did not have it (a lift of another day done
 * today), with its planned sets, empty. Asked through the assistant: the app has no button for it yet.
 */
function addExercise(
	book: Logbook,
	wid: string,
	ex: { key: string; name: string; sets: number },
	c: Clock,
) {
	return updateWorkout(
		book,
		wid,
		(w) => ({
			...w,
			entries: [...w.entries, newEntry(book, ex, c.uid)],
		}),
		c.now,
	);
}

/**
 * End the session. Sets never ticked are dropped: the log keeps what was done. `endedAt`: when it
 * ended, for a session logged after the fact (default: now).
 */
function finishWorkout(book: Logbook, id: string, now: number, endedAt = now) {
	return updateWorkout(
		book,
		id,
		(w) => ({
			...w,
			// started on a device whose clock is ahead: it never ends before it began
			endedAt: Math.max(endedAt, w.startedAt),
			entries: w.entries
				.map((e) => ({ ...e, sets: e.sets.filter((s) => s.done) }))
				.filter((e) => e.sets.length),
		}),
		now,
	);
}

/** Open a finished session again, to add sets. */
function reopenWorkout(book: Logbook, id: string, now: number) {
	return updateWorkout(book, id, (x) => ({ ...x, endedAt: undefined }), now);
}

/**
 * Take one change of a workout back: the one that made `after` out of `before` (a swap, a set removed,
 * a delete). What was logged since, here or by the assistant, stays.
 */
function restoreWorkout(
	book: Logbook,
	before: Workout,
	after: Workout,
	now: number,
): Logbook {
	return updateWorkout(
		book,
		before.id,
		(w) => undoChange(w, before, after),
		now,
	);
}

function deleteWorkout(book: Logbook, id: string, now: number) {
	return updateWorkout(book, id, (w) => ({ ...w, deleted: true }), now);
}

// ---- body ----

const withBody = (book: Logbook, r: BodyLog, now: number): Logbook => ({
	...book,
	body: {
		...book.body,
		[r.id]: { ...r, updatedAt: later(now, book.body[r.id]?.updatedAt) },
	},
});

/** A weigh-in (or waist) for a date: one record per date, updated in place. */
function logBody(
	book: Logbook,
	date: string,
	patch: { weight?: number; waist?: number },
	c: Clock,
): Logbook {
	const existing = Object.values(book.body).find(
		(b) => b.date === date && !b.deleted,
	);
	if (
		existing &&
		(patch.weight ?? existing.weight) === existing.weight &&
		(patch.waist ?? existing.waist) === existing.waist
	)
		return book;
	const rec: BodyLog = existing
		? { ...existing, ...patch, updatedAt: later(c.now, existing.updatedAt) }
		: { id: c.uid(), date, ...patch, updatedAt: c.now };
	return { ...book, body: { ...book.body, [rec.id]: rec } };
}

function deleteBody(book: Logbook, id: string, now: number): Logbook {
	const r = book.body[id];
	if (!r || r.deleted) return book;
	return withBody(book, { ...r, deleted: true }, now);
}

/** A weigh-in back. One logged for that date since stays: it only gets what it does not have. */
function restoreBody(book: Logbook, id: string, now: number): Logbook {
	const r = book.body[id];
	if (!r?.deleted) return book;
	const since = Object.values(book.body).find(
		(b) => b.date === r.date && !b.deleted,
	);
	if (!since) return withBody(book, { ...r, deleted: false }, now);
	const weight = since.weight ?? r.weight;
	const waist = since.waist ?? r.waist;
	return weight === since.weight && waist === since.waist
		? book
		: withBody(book, { ...since, weight, waist }, now);
}

// ---- settings ----

function changeSettings(
	book: Logbook,
	patch: Partial<Settings>,
	now: number,
): Logbook {
	const st = book.settings;
	return Object.entries(patch).every(([k, v]) => st[k as keyof Settings] === v)
		? book
		: {
				...book,
				settings: { ...st, ...patch, updatedAt: settingsAt(book, now) },
			};
}

/** A deload week running until a date (inclusive), or none. */
const setDeload = (book: Logbook, until: string | undefined, now: number) =>
	changeSettings(book, { deloadUntil: until }, now);

const setRestSound = (book: Logbook, on: boolean, now: number) =>
	changeSettings(book, { restSound: on }, now);

// ---- plans ----

/** Store a plan and use it. `before`: the plan it replaces (undefined: none). */
function applyPlan(
	book: Logbook,
	plan: StoredPlan,
	now: number,
): { book: Logbook; before: string | undefined } {
	const stored = {
		...plan,
		deleted: false,
		updatedAt: later(now, book.plans?.[plan.id]?.updatedAt),
	};
	return {
		before: book.settings.planId,
		book: choosePlan(
			{ ...book, plans: { ...book.plans, [plan.id]: stored } },
			plan.id,
			now,
		),
	};
}

function choosePlan(
	book: Logbook,
	id: string | undefined,
	now: number,
): Logbook {
	const at = settingsAt(book, now);
	return {
		...book,
		settings: {
			...book.settings,
			planId: id,
			// the merge clock always moves forward; the history says which plan each day was under
			planUpdatedAt: at,
			planLog: logChoice(book, id ?? null, at),
			updatedAt: at,
		},
	};
}

/** Go back to a plan already stored, or to none (undefined). */
const selectPlan = (book: Logbook, id: string | undefined, now: number) =>
	id === book.settings.planId ? book : choosePlan(book, id, now);

/**
 * Undo of a plan put in use: back to `before`, unless another one was chosen since (on another device,
 * or by the assistant): that choice stays.
 */
const undoPlan = (
	book: Logbook,
	used: string,
	before: string | undefined,
	now: number,
) => (book.settings.planId === used ? selectPlan(book, before, now) : book);

/** Every action a person can take on their logbook. See the header: each one needs a parity entry. */
export const actions = {
	startWorkout,
	updateSet,
	addSet,
	removeSet,
	swapExercise,
	addExercise,
	setAssisted,
	setEntryNote,
	finishWorkout,
	reopenWorkout,
	restoreWorkout,
	deleteWorkout,
	logBody,
	deleteBody,
	restoreBody,
	setDeload,
	setRestSound,
	applyPlan,
	selectPlan,
	undoPlan,
};
export type ActionName = keyof typeof actions;
