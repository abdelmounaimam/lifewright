// The logbook as rows, and back. A device sends the logbook as one JSON document (src/gym/types.ts);
// the database keeps one row per workout, exercise, set, body log and plan, with typed columns that
// questions can be asked to. Rebuilding gives back exactly what was written, key by key:
// - a known key with a value of its type goes to its column;
// - a key with no column (an unknown key, or a known one holding a value of another type) goes to
//   `extra`, as it was;
// - for the keys where null is a value of its own (w, reps, rir, endedAt, planId, weight, waist), a null
//   column means "null" and `absent` lists the keys that were not there; for the others a null column
//   means "not there" (and a null they held goes to `extra`).
// - Postgres refuses the character U+0000 in text and jsonb: every string (keys included) goes through
//   dbText/fromDbText, which writes U+0000 as U+E000 U+E002 and U+E000 itself as U+E000 U+E001, and
//   reads them back. A string with neither (every real one) is stored as it is.
// Records are rebuilt in the key order of their type, then the extra keys. src/server/logbook-storage.test.ts
// checks the round trip on many generated logbooks.

import type {
	bodyLogs,
	plans,
	settings,
	workoutEntries,
	workouts,
	workoutSets,
} from "#/db/schema";
import type { StoredPlan } from "#/gym/program";
import {
	type BodyLog,
	isBodyRecord,
	isPlanRecord,
	isWorkoutRecord,
	type Logbook,
	type Settings,
	type Workout,
} from "#/gym/types";

export type WorkoutRow = typeof workouts.$inferSelect;
export type EntryRow = typeof workoutEntries.$inferSelect;
export type SetRow = typeof workoutSets.$inferSelect;
export type BodyRow = typeof bodyLogs.$inferSelect;
export type PlanRow = typeof plans.$inferSelect;
export type SettingsRow = typeof settings.$inferSelect;

/** One workout as rows: the workout, its exercises, their sets. */
export type WorkoutRows = {
	workout: WorkoutRow;
	entries: EntryRow[];
	sets: SetRow[];
};

/** A whole logbook as rows. */
export type LogbookRows = {
	workouts: WorkoutRows[];
	body: BodyRow[];
	plans: PlanRow[];
	settings: SettingsRow | null;
};

const isObj = (x: unknown): x is Record<string, unknown> =>
	Boolean(x) && typeof x === "object" && !Array.isArray(x);

// ---- U+0000, which Postgres refuses, written reversibly ----

const ESC = "\uE000";

/** A string as stored: U+0000 and the escape character itself written as two characters. */
export function dbText(s: string): string {
	return s.includes("\u0000") || s.includes(ESC)
		? s.replaceAll(ESC, `${ESC}\uE001`).replaceAll("\u0000", `${ESC}\uE002`)
		: s;
}

/** The string dbText wrote, as it was. */
export function fromDbText(s: string): string {
	return s.includes(ESC)
		? s.replace(/\uE000([\uE001\uE002])/g, (_, c: string) =>
				c === "\uE001" ? ESC : "\u0000",
			)
		: s;
}

/** Every string of a JSON value (object keys too) through `f`; `undefined` values stay. */
function mapStrings(x: unknown, f: (s: string) => string): unknown {
	if (typeof x === "string") return f(x);
	if (Array.isArray(x)) return x.map((v) => mapStrings(v, f));
	if (isObj(x))
		// fromEntries: a key named "__proto__" stays a key of the record
		return Object.fromEntries(
			Object.entries(x).map(([k, v]) => [f(k), mapStrings(v, f)]),
		);
	return x;
}
const toDb = (x: unknown) => mapStrings(x, dbText);
const fromDb = (x: unknown) => mapStrings(x, fromDbText);

/** Reads the keys of one record into columns, keeping what has no column. */
class Encoder {
	private readonly extra: [string, unknown][] = [];
	private readonly absent: string[] = [];
	private readonly seen = new Set<string>();
	private readonly r: Record<string, unknown>;
	constructor(r: Record<string, unknown>) {
		this.r = r;
	}

	private take(key: string, nullMeansNull: boolean) {
		this.seen.add(key);
		const has = Object.hasOwn(this.r, key) && this.r[key] !== undefined;
		if (!has && nullMeansNull) this.absent.push(key);
		return { has, value: has ? this.r[key] : undefined };
	}

	private keep(key: string, value: unknown, nullMeansNull: boolean) {
		if (value === null && nullMeansNull) return;
		this.extra.push([key, value]);
	}

	str(key: string, nullMeansNull = false): string | null {
		const { has, value } = this.take(key, nullMeansNull);
		if (!has) return null;
		if (typeof value === "string") return value;
		this.keep(key, value, nullMeansNull);
		return null;
	}

	num(key: string, nullMeansNull = false): number | null {
		const { has, value } = this.take(key, nullMeansNull);
		if (!has) return null;
		if (typeof value === "number") return value;
		this.keep(key, value, nullMeansNull);
		return null;
	}

	bool(key: string): boolean | null {
		const { has, value } = this.take(key, false);
		if (!has) return null;
		if (typeof value === "boolean") return value;
		this.keep(key, value, false);
		return null;
	}

	/** A document column (any JSON but null, which has no column value of its own). */
	doc(key: string): unknown {
		const { has, value } = this.take(key, false);
		if (!has) return null;
		if (value !== null) return value;
		this.keep(key, value, false);
		return null;
	}

	/** A key read by the caller itself (a child list, the record's id). */
	skip(key: string) {
		this.seen.add(key);
	}

	/** A value kept in extra under `key` whatever the record holds there (the id differing from its key). */
	override(key: string, value: unknown) {
		this.seen.add(key);
		this.extra.push([key, value]);
	}

	done(): { absent: string[] | null; extra: Record<string, unknown> | null } {
		for (const [key, value] of Object.entries(this.r))
			if (!this.seen.has(key) && value !== undefined)
				this.extra.push([key, value]);
		return {
			absent: this.absent.length ? this.absent : null,
			// fromEntries: a key named "__proto__" stays a key of the record
			extra: this.extra.length ? Object.fromEntries(this.extra) : null,
		};
	}
}

/** Rebuilds one record from its columns, in its type's key order. */
class Decoder {
	private readonly out: [string, unknown][] = [];
	private readonly used = new Set<string>();
	private readonly absent: Set<string>;
	private readonly extra: Record<string, unknown> | null;
	constructor(extra: Record<string, unknown> | null, absent: string[] | null) {
		this.extra = extra;
		this.absent = new Set(absent ?? []);
	}

	/** A column: its value, null as null (nullMeansNull) or as no key, unless extra holds the key. */
	col(key: string, value: unknown, nullMeansNull = false) {
		if (this.extra && Object.hasOwn(this.extra, key)) {
			this.used.add(key);
			this.out.push([key, this.extra[key]]);
		} else if (this.absent.has(key)) return;
		else if (value !== null || nullMeansNull) this.out.push([key, value]);
	}

	/** A value the caller rebuilt (a child list). */
	put(key: string, value: unknown) {
		this.out.push([key, value]);
	}

	done(): Record<string, unknown> {
		if (this.extra)
			for (const [key, value] of Object.entries(this.extra))
				if (!this.used.has(key)) this.out.push([key, value]);
		return Object.fromEntries(this.out);
	}
}

// ---- encode ----

/** A workout (checked by the merge already) as rows. */
export function encodeWorkout(
	owner: string,
	rawKey: string,
	record: Workout,
): WorkoutRows {
	const key = dbText(rawKey);
	const w = toDb(record);
	if (!isWorkoutRecord(w)) throw new Error("logbook codec: workout shape");
	const r: Record<string, unknown> = { ...w };
	const e = new Encoder(r);
	if (r.id === key) e.skip("id");
	else e.override("id", r.id);
	const entries: EntryRow[] = [];
	const sets: SetRow[] = [];
	e.skip("entries");
	w.entries.forEach((entry, position) => {
		const ee = new Encoder({ ...entry });
		const entryId = ee.str("id");
		const ekey = ee.str("key");
		const name = ee.str("name");
		const swapped = ee.bool("swapped");
		const assisted = ee.bool("assisted");
		ee.skip("sets");
		const note = ee.str("note");
		entry.sets.forEach((s, setPosition) => {
			const se = new Encoder({ ...s });
			const setId = se.str("id");
			const weightKg = se.num("w", true);
			const reps = se.num("reps", true);
			const rir = se.num("rir", true);
			const done = se.bool("done");
			const warmUp = se.bool("warm");
			sets.push({
				owner,
				workoutId: key,
				entryPosition: position,
				position: setPosition,
				setId: required(setId, "set id"),
				weightKg,
				reps,
				rir,
				done,
				warmUp,
				...se.done(),
			});
		});
		entries.push({
			owner,
			workoutId: key,
			position,
			entryId,
			key: required(ekey, "exercise key"),
			name: required(name, "exercise name"),
			swapped,
			assisted,
			note,
			...ee.done(),
		});
	});
	const dayId = e.str("dayId");
	const day = e.str("date");
	const startedAtMs = e.num("startedAt");
	const endedAtMs = e.num("endedAt", true);
	const deload = e.bool("deload");
	const planId = e.str("planId", true);
	const note = e.str("note");
	const updatedAtMs = e.num("updatedAt");
	const deleted = e.bool("deleted");
	return {
		workout: {
			owner,
			id: key,
			day: required(day, "workout date"),
			dayId: required(dayId, "workout day"),
			startedAtMs: required(startedAtMs, "workout start"),
			endedAtMs,
			deload,
			planId,
			note,
			updatedAtMs: required(updatedAtMs, "workout updatedAt"),
			deleted,
			...e.done(),
		},
		entries,
		sets,
	};
}

export function encodeBody(
	owner: string,
	rawKey: string,
	record: BodyLog,
): BodyRow {
	const key = dbText(rawKey);
	const b = toDb(record);
	if (!isObj(b)) throw new Error("logbook codec: body shape");
	const r: Record<string, unknown> = { ...b };
	const e = new Encoder(r);
	if (r.id === key) e.skip("id");
	else e.override("id", r.id);
	const day = e.str("date");
	const weightKg = e.num("weight", true);
	const waistCm = e.num("waist", true);
	const updatedAtMs = e.num("updatedAt");
	const deleted = e.bool("deleted");
	return {
		owner,
		id: key,
		day: required(day, "body date"),
		weightKg,
		waistCm,
		updatedAtMs: required(updatedAtMs, "body updatedAt"),
		deleted,
		...e.done(),
	};
}

export function encodePlan(owner: string, key: string, p: StoredPlan): PlanRow {
	return { owner, id: dbText(key), updatedAtMs: p.updatedAt, doc: toDb(p) };
}

export function encodeSettings(owner: string, settings: Settings): SettingsRow {
	const s = toDb(settings);
	const e = new Encoder(isObj(s) ? { ...s } : {});
	const updatedAtMs = e.num("updatedAt");
	const deloadUntil = e.str("deloadUntil");
	const restSound = e.bool("restSound");
	const planId = e.str("planId");
	const planUpdatedAtMs = e.num("planUpdatedAt");
	const planLog = e.doc("planLog");
	return {
		owner,
		updatedAtMs,
		deloadUntil,
		restSound,
		planId,
		planUpdatedAtMs,
		planLog,
		...e.done(),
	};
}

/** A logbook (as the merge returns it: every record checked) as rows. */
export function encodeLogbook(owner: string, book: Logbook): LogbookRows {
	return {
		workouts: Object.entries(book.workouts).map(([k, w]) =>
			encodeWorkout(owner, k, w),
		),
		body: Object.entries(book.body).map(([k, b]) => encodeBody(owner, k, b)),
		plans: Object.entries(book.plans ?? {}).map(([k, p]) =>
			encodePlan(owner, k, p),
		),
		settings: encodeSettings(owner, book.settings),
	};
}

/** A value the merge's check guarantees: its absence is a bug, never a record to store half. */
function required<T>(value: T | null, what: string): T {
	if (value === null) throw new Error(`logbook codec: ${what} missing`);
	return value;
}

// ---- decode ----

export function decodeWorkout(rows: WorkoutRows): Workout | null {
	const w = rows.workout;
	const byEntry = new Map<number, SetRow[]>();
	for (const s of rows.sets)
		byEntry.set(s.entryPosition, [...(byEntry.get(s.entryPosition) ?? []), s]);
	const entries = [...rows.entries]
		.sort((a, b) => a.position - b.position)
		.map((entry) => {
			const sets = [...(byEntry.get(entry.position) ?? [])]
				.sort((a, b) => a.position - b.position)
				.map((s) => {
					const d = new Decoder(s.extra, s.absent);
					d.col("id", s.setId);
					d.col("w", s.weightKg, true);
					d.col("reps", s.reps, true);
					d.col("rir", s.rir, true);
					d.col("done", s.done);
					d.col("warm", s.warmUp);
					return d.done();
				});
			const d = new Decoder(entry.extra, entry.absent);
			d.col("id", entry.entryId);
			d.col("key", entry.key);
			d.col("name", entry.name);
			d.col("swapped", entry.swapped);
			d.col("assisted", entry.assisted);
			d.put("sets", sets);
			d.col("note", entry.note);
			return d.done();
		});
	const d = new Decoder(w.extra, w.absent);
	d.col("id", w.id);
	d.col("dayId", w.dayId);
	d.col("date", w.day);
	d.col("startedAt", w.startedAtMs);
	d.col("endedAt", w.endedAtMs, true);
	d.col("deload", w.deload);
	d.col("planId", w.planId, true);
	d.put("entries", entries);
	d.col("note", w.note);
	d.col("updatedAt", w.updatedAtMs);
	d.col("deleted", w.deleted);
	const out = fromDb(d.done());
	return isWorkoutRecord(out) ? out : null;
}

export function decodeBody(b: BodyRow): BodyLog | null {
	const d = new Decoder(b.extra, b.absent);
	d.col("id", b.id);
	d.col("date", b.day);
	d.col("weight", b.weightKg, true);
	d.col("waist", b.waistCm, true);
	d.col("updatedAt", b.updatedAtMs);
	d.col("deleted", b.deleted);
	const out = fromDb(d.done());
	return isBodyRecord(out) ? out : null;
}

export function decodePlan(p: PlanRow): StoredPlan | null {
	const doc = fromDb(p.doc);
	return isPlanRecord(doc) ? doc : null;
}

export function decodeSettings(s: SettingsRow): Settings {
	const d = new Decoder(s.extra, s.absent);
	d.col("updatedAt", s.updatedAtMs);
	d.col("deloadUntil", s.deloadUntil);
	d.col("restSound", s.restSound);
	d.col("planId", s.planId);
	d.col("planUpdatedAt", s.planUpdatedAtMs);
	d.col("planLog", s.planLog);
	return settingsOf(fromDb(d.done()));
}

/**
 * Settings as a device's copy gives them to the merge: any object, kept key for key (mergeSettings
 * checks each key where it reads it). Narrowing on more would rewrite a value the device sent.
 */
function settingsOf(x: unknown): Settings {
	return isSettingsObject(x) ? x : { updatedAt: 0 };
}

function isSettingsObject(x: unknown): x is Settings {
	return isObj(x);
}

/** The logbook the rows hold, before the merge's checks (readLogbook applies them). */
export function decodeLogbook(rows: LogbookRows): Logbook {
	const workoutsOut: Record<string, Workout> = {};
	for (const w of rows.workouts) {
		const r = decodeWorkout(w);
		if (r) workoutsOut[fromDbText(w.workout.id)] = r;
	}
	const body: Record<string, BodyLog> = {};
	for (const b of rows.body) {
		const r = decodeBody(b);
		if (r) body[fromDbText(b.id)] = r;
	}
	const plansOut: Record<string, StoredPlan> = {};
	for (const p of rows.plans) {
		const r = decodePlan(p);
		if (r) plansOut[fromDbText(p.id)] = r;
	}
	return {
		v: 1,
		workouts: workoutsOut,
		body,
		plans: plansOut,
		settings: rows.settings
			? decodeSettings(rows.settings)
			: { updatedAt: 0, restSound: true },
	};
}
