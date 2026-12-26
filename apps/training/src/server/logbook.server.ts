// The logbook on the server, in the database (workouts, workout_entries, workout_sets, body_logs, plans,
// settings), one row per record. Devices send and receive the whole logbook as one document: each write
// merges it with what is stored (record by record, the newest wins, a workout set by set), so two devices
// never erase each other's sets, then writes only the records that changed, in one transaction under the
// owner's lock (two writes for one person, from two devices or two instances, run one after the other).

import type { Db as AnyDb } from "@lifewright/platform/db";
import { and, eq, inArray, sql } from "drizzle-orm";

import {
	bodyLogs,
	plans,
	settings,
	type tables,
	workoutEntries,
	workouts,
	workoutSets,
} from "#/db/schema";
import { emptyLogbook, type Logbook, mergeLogbooks } from "#/gym/types";

import {
	dbText,
	decodeLogbook,
	encodeBody,
	encodePlan,
	encodeSettings,
	encodeWorkout,
	type LogbookRows,
	type WorkoutRows,
} from "./logbook-codec.server";

/** What this file asks of a database: the tables of the app, whatever else it holds. */
export type Db = AnyDb<typeof tables>;

// ---- reading and writing rows ----

/** Every row of an owner's logbook. */
async function readRows(q: Db, owner: string): Promise<LogbookRows> {
	const w = await q.select().from(workouts).where(eq(workouts.owner, owner));
	const e = await q
		.select()
		.from(workoutEntries)
		.where(eq(workoutEntries.owner, owner));
	const s = await q
		.select()
		.from(workoutSets)
		.where(eq(workoutSets.owner, owner));
	const b = await q.select().from(bodyLogs).where(eq(bodyLogs.owner, owner));
	const p = await q.select().from(plans).where(eq(plans.owner, owner));
	const [st] = await q.select().from(settings).where(eq(settings.owner, owner));
	const byWorkout = new Map<string, WorkoutRows>();
	for (const workout of w)
		byWorkout.set(workout.id, { workout, entries: [], sets: [] });
	for (const entry of e) byWorkout.get(entry.workoutId)?.entries.push(entry);
	for (const set of s) byWorkout.get(set.workoutId)?.sets.push(set);
	return {
		workouts: [...byWorkout.values()],
		body: b,
		plans: p,
		settings: st ?? null,
	};
}

/**
 * The stored logbook as the app reads it: the merge's checks applied. An owner with nothing
 * stored gets emptyLogbook() itself.
 */
async function storedLogbook(q: Db, owner: string): Promise<Logbook> {
	const rows = await readRows(q, owner);
	if (
		!rows.settings &&
		!rows.workouts.length &&
		!rows.body.length &&
		!rows.plans.length
	)
		return emptyLogbook();
	return mergeLogbooks(emptyLogbook(), decodeLogbook(rows));
}

/** Postgres takes at most 65 535 parameters per statement: rows go in slices well below it. */
const SLICE = 500;
async function inSlices<T>(rows: T[], run: (slice: T[]) => Promise<unknown>) {
	for (let i = 0; i < rows.length; i += SLICE)
		await run(rows.slice(i, i + SLICE));
}

/**
 * Writes what changed from `before` to `after` (`after` is mergeLogbooks(before, …), which keeps the
 * same object for every record `before` wins): a changed workout is replaced whole (its exercises and
 * sets go with it), a changed body log or plan is replaced, the settings when they differ.
 */
async function saveChanges(
	q: Db,
	owner: string,
	before: Logbook,
	after: Logbook,
) {
	const changed = <T>(
		a: Record<string, T> | undefined,
		b: Record<string, T> | undefined,
	) =>
		Object.entries(b ?? {}).filter(
			([k, r]) => !a || !Object.hasOwn(a, k) || a[k] !== r,
		);

	const w = changed(before.workouts, after.workouts);
	await inSlices(
		w.map(([k]) => dbText(k)),
		(ids) =>
			q
				.delete(workouts)
				.where(and(eq(workouts.owner, owner), inArray(workouts.id, ids))),
	);
	const rows = w.map(([k, r]) => encodeWorkout(owner, k, r));
	await inSlices(
		rows.map((r) => r.workout),
		(slice) => q.insert(workouts).values(slice),
	);
	await inSlices(
		rows.flatMap((r) => r.entries),
		(slice) => q.insert(workoutEntries).values(slice),
	);
	await inSlices(
		rows.flatMap((r) => r.sets),
		(slice) => q.insert(workoutSets).values(slice),
	);

	const b = changed(before.body, after.body);
	await inSlices(
		b.map(([k]) => dbText(k)),
		(ids) =>
			q
				.delete(bodyLogs)
				.where(and(eq(bodyLogs.owner, owner), inArray(bodyLogs.id, ids))),
	);
	await inSlices(
		b.map(([k, r]) => encodeBody(owner, k, r)),
		(slice) => q.insert(bodyLogs).values(slice),
	);

	const p = changed(before.plans, after.plans);
	await inSlices(
		p.map(([k]) => dbText(k)),
		(ids) =>
			q
				.delete(plans)
				.where(and(eq(plans.owner, owner), inArray(plans.id, ids))),
	);
	await inSlices(
		p.map(([k, r]) => encodePlan(owner, k, r)),
		(slice) => q.insert(plans).values(slice),
	);

	const s = encodeSettings(owner, after.settings);
	if (
		JSON.stringify(encodeSettings(owner, before.settings)) !== JSON.stringify(s)
	)
		await q
			.insert(settings)
			.values(s)
			.onConflictDoUpdate({ target: settings.owner, set: s });
}

/** Two-key advisory locks of this app's logbook (the first key): one per owner (the second). */
const LOGBOOK_LOCK = 7_265_501;
async function lockOwner(q: Db, owner: string) {
	await q.execute(
		sql`select pg_advisory_xact_lock(${LOGBOOK_LOCK}::int, hashtext(${owner}))`,
	);
}

// ---- the API ----

/** The owner's logbook. */
export function readLogbook(db: Db, owner: string): Promise<Logbook> {
	// one snapshot for the six tables: a write landing between two selects is seen whole or not at all
	return db.transaction(async (tx) => {
		await tx.execute(sql`set transaction isolation level repeatable read`);
		return storedLogbook(tx, owner);
	});
}

/**
 * One write on `db`: one transaction, under the owner's lock (another instance on the same database
 * waits), the stored logbook merged with `incoming`, only the changed records written. Exported for the
 * test of two instances on one Postgres.
 */
export const mergeWrite = (
	db: Db,
	owner: string,
	incoming: Logbook,
): Promise<Logbook> => changeUnderLock(db, owner, () => incoming);

function changeUnderLock(
	db: Db,
	owner: string,
	change: (stored: Logbook) => Logbook,
): Promise<Logbook> {
	return db.transaction(async (tx) => {
		await lockOwner(tx, owner);
		const before = await storedLogbook(tx, owner);
		const next = change(before);
		if (next === before) return before;
		const merged = mergeLogbooks(before, next);
		await saveChanges(tx, owner, before, merged);
		return merged;
	});
}

// one write at a time per owner in this process (the database lock covers several instances)
const queues = new Map<string, Promise<unknown>>();

/** Merges `incoming` into the owner's logbook and returns the merged logbook. */
export const writeLogbook = (db: Db, owner: string, incoming: Logbook) =>
	changeLogbook(db, owner, () => incoming);

/**
 * A change made on the logbook as it is stored: nothing is written between the read and the write, so the
 * change has seen all that it wins over. The same object back: nothing to write.
 */
export function changeLogbook(
	db: Db,
	owner: string,
	change: (stored: Logbook) => Logbook,
): Promise<Logbook> {
	const run = () => changeUnderLock(db, owner, change);
	const next = (queues.get(owner) ?? Promise.resolve()).then(run, run);
	queues.set(owner, next);
	return next;
}

export function isLogbook(x: unknown): x is Logbook {
	if (!x || typeof x !== "object") return false;
	const l = x as Logbook;
	return (
		typeof l.workouts === "object" &&
		typeof l.body === "object" &&
		typeof l.settings === "object"
	);
}
