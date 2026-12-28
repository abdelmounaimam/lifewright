// Two copies of one workout made one, set by set, so the phone and the assistant (the MCP server) can both
// write to the same open session: a set ticked on the phone and a set logged by the assistant at the same
// time are both kept, whichever copy reaches the server last.
//
// Each part of a workout carries when it last changed: a set (`at`), an exercise's own fields (`at`:
// its name, note, assisted), the session's own fields (`metaAt`: finished, deleted, note). A set or an
// exercise that was removed leaves its id in `gone` with the time, so a copy that still has it drops
// it instead of bringing it back. The merge takes, part by part, the most recent change. A finished
// workout holds only the sets done: the sets Finish drops are not remembered as removed, the merge
// drops them from any copy, and a set ticked elsewhere before the finish is kept.
//
// A copy last changed by a version of the app from before these stamps (`stampedAt` behind
// `updatedAt`) says nothing about which part changed: everything in it counts as changed at its
// `updatedAt`, and what it lacks as removed then. Two such copies merge as they always did (the
// most recent copy wins whole), and `legacyAt` records that an old version wrote to the workout.
//
// The merge depends only on the two copies, never on which one is "mine": the phone and the server
// reach the same workout whatever the order of their exchanges.

import type { EntryLog, SetLog, Workout } from "./types";

const num = (x: unknown) =>
	typeof x === "number" && Number.isFinite(x) ? x : 0;
const isObj = (x: unknown): x is Record<string, unknown> =>
	Boolean(x) && typeof x === "object" && !Array.isArray(x);

/**
 * When a change made now counts as made: after everything this copy has already seen, so that it wins
 * over what it changes even when the clock of this device is behind the one that wrote it.
 */
export const later = (now: number, ...seen: (number | undefined)[]) =>
	Math.max(now, ...seen.map((t) => num(t) + 1));

const goneOf = (w: Workout): Record<string, number> =>
	isObj(w.gone) ? (w.gone as Record<string, number>) : {};

/** True when the last change of this copy was made by a version that stamps nothing. */
export const unstamped = (w: Workout) => num(w.stampedAt) < w.updatedAt;

/**
 * When a version that cannot merge set by set last wrote to this workout, as long as nothing shows
 * it has been updated since (0: never, or a stamped change came after it: the app was updated, or
 * its write arrived late and was merged under newer parts).
 */
export const legacyWriteAt = (w: Workout) =>
	unstamped(w)
		? w.updatedAt
		: num(w.legacyAt) >= num(w.stampedAt)
			? num(w.legacyAt)
			: 0;

/** The same value, whatever the order of the keys (a key set to undefined is not there). */
function same(x: unknown, y: unknown): boolean {
	if (x === y) return true;
	if (Array.isArray(x) || Array.isArray(y)) {
		if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length)
			return false;
		return x.every((v, i) => same(v, y[i]));
	}
	if (!isObj(x) || !isObj(y)) return false;
	const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
	for (const k of keys) if (!same(x[k], y[k])) return false;
	return true;
}

/** A value as text with its keys sorted: only to settle a tie the same way on every device. */
function canon(x: unknown): string {
	if (Array.isArray(x)) return `[${x.map(canon).join(",")}]`;
	if (isObj(x))
		return `{${Object.keys(x)
			.filter((k) => x[k] !== undefined)
			.sort()
			.map((k) => `${JSON.stringify(k)}:${canon(x[k])}`)
			.join(",")}}`;
	return JSON.stringify(x) ?? "null";
}

/** The most recently changed of two; a tie goes to the same one on every device. */
function newer<T>(a: T, at: number, b: T, bt: number): T {
	if (at !== bt) return at > bt ? a : b;
	return canon(a) >= canon(b) ? a : b;
}

/** A workout's bookkeeping and children: everything else is the session's own fields. */
const NOT_META = new Set([
	"id",
	"entries",
	"updatedAt",
	"stampedAt",
	"metaAt",
	"gone",
	"legacyAt",
]);
function metaOf(w: Workout): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(w).filter(([k, v]) => !NOT_META.has(k) && v !== undefined),
	);
}
const fieldsOf = (e: EntryLog): Record<string, unknown> =>
	Object.fromEntries(
		Object.entries(e).filter(
			([k, v]) => k !== "sets" && k !== "at" && v !== undefined,
		),
	);
const valuesOf = (s: SetLog): Record<string, unknown> =>
	Object.fromEntries(
		Object.entries(s).filter(([k, v]) => k !== "at" && v !== undefined),
	);

/** The same session, exercises and sets, whenever each was written. */
export const sameContent = (a: Workout, b: Workout) => {
	const content = (w: Workout) => [
		metaOf(w),
		w.entries.map((e) => [fieldsOf(e), e.sets.map(valuesOf)]),
	];
	return same(content(a), content(b));
};

/**
 * A copy from a version without stamps, with the stamps its `updatedAt` stands for: every part
 * changed then. A stamped copy is returned as it is.
 */
export function adopt(w: Workout): Workout {
	if (!unstamped(w)) return w;
	const t = w.updatedAt;
	return {
		...w,
		entries: w.entries.map((e) => ({
			...e,
			at: t,
			sets: e.sets.map((s) => ({ ...s, at: t })),
		})),
		metaAt: t,
		stampedAt: t,
		legacyAt: t,
	};
}

/**
 * A set left undone that a finished workout drops: only an older version of it stays out (a copy
 * where it was ticked before it was unticked); ticked later on another copy, it is kept.
 */
function forget(gone: Record<string, number>, s: SetLog) {
	if (num(s.at) > num(gone[s.id])) gone[s.id] = num(s.at);
}

/**
 * `after` (a workout an action built from `before`) with every part that differs stamped `now`, and
 * what it no longer has recorded as removed. The bookkeeping always comes from `before`: `after` may
 * be an older snapshot put back (Undo).
 */
export function stampChanges(
	before: Workout,
	after: Workout,
	now: number,
): Workout {
	const gone = { ...goneOf(before) };
	// finishing drops the sets never done: not a removal to remember, a finished workout simply holds
	// none (the merge applies the same rule), so a set ticked on another copy before the finish stays
	const unfinished = (s: SetLog) => after.endedAt != null && !s.done;
	const drop = (s: SetLog) => {
		if (!unfinished(s)) gone[s.id] = now;
		else forget(gone, s);
	};
	const was = new Map(before.entries.map((e) => [e.id, e]));
	const entries = after.entries.map((e) => {
		const old = was.get(e.id);
		const oldSets = new Map((old?.sets ?? []).map((s) => [s.id, s]));
		const kept = new Set(e.sets.map((s) => s.id));
		const sets = e.sets.map((s) => {
			const o = oldSets.get(s.id);
			if (o && same(valuesOf(o), valuesOf(s))) return { ...s, at: o.at };
			// back after a removal (Undo): it is there again, as of now
			delete gone[s.id];
			return { ...s, at: now };
		});
		for (const o of old?.sets ?? []) if (!kept.has(o.id)) drop(o);
		if (old && same(fieldsOf(old), fieldsOf(e)))
			return { ...e, at: old.at, sets };
		delete gone[e.id];
		return { ...e, at: now, sets };
	});
	const left = new Set(after.entries.map((e) => e.id));
	for (const o of before.entries)
		if (!left.has(o.id)) {
			if (!o.sets.every(unfinished)) gone[o.id] = now;
			for (const s of o.sets) drop(s);
		}
	const out: Workout = {
		...after,
		entries,
		updatedAt: now,
		stampedAt: now,
		metaAt: same(metaOf(before), metaOf(after)) ? before.metaAt : now,
		gone: Object.keys(gone).length ? gone : undefined,
		legacyAt: before.legacyAt,
	};
	return out;
}

/** A short text that differs when two copies with the same `updatedAt` do not hold the same parts. */
export function workoutRev(w: Workout): string {
	let sets = 0;
	let done = 0;
	let sum = num(w.metaAt);
	for (const e of w.entries) {
		sum += num(e.at);
		for (const s of e.sets) {
			sets++;
			if (s.done) done++;
			sum += num(s.at);
		}
	}
	return `${num(w.stampedAt)}.${w.entries.length}.${sets}.${done}.${Object.keys(goneOf(w)).length}.${sum % 1_000_000_007}`;
}

/**
 * `base` in its order, then the other copy's own parts, each right after the one it followed there.
 * The order is the only thing that can depend on which copies met first (three devices): every
 * device ends on the server's once it has synced.
 */
function inOrder<T extends { id: string }>(
	base: T[],
	other: T[],
	kept: Map<string, T>,
): T[] {
	const out: T[] = [];
	const placed = new Set<string>();
	for (const x of base) {
		const k = kept.get(x.id);
		if (k && !placed.has(x.id)) {
			out.push(k);
			placed.add(x.id);
		}
	}
	other.forEach((x, i) => {
		const k = kept.get(x.id);
		if (!k || placed.has(x.id)) return;
		const where = (id: string) => out.findIndex((o) => o.id === id);
		let at = -1;
		for (let j = i - 1; j >= 0 && at < 0; j--) {
			const p = where(other[j].id);
			if (p >= 0) at = p + 1;
		}
		// nothing it followed is here: before the first one it preceded, else last
		for (let j = i + 1; j < other.length && at < 0; j++)
			at = where(other[j].id);
		out.splice(at < 0 ? out.length : at, 0, k);
		placed.add(x.id);
	});
	return out;
}

/** Two copies of the same workout, merged part by part (see the header). */
export function mergeWorkouts(a: Workout, b: Workout): Workout {
	if (a === b) return a;
	const ua = unstamped(a);
	const ub = unstamped(b);
	// two copies from before the stamps: the most recent wins whole, as it always did
	if (ua && ub) return b.updatedAt > a.updatedAt ? b : a;
	if (
		!ua &&
		!ub &&
		a.updatedAt === b.updatedAt &&
		workoutRev(a) === workoutRev(b)
	)
		return a;
	const x = adopt(a);
	const y = adopt(b);
	const gx = goneOf(x);
	const gy = goneOf(y);
	const gone: Record<string, number> = {};
	for (const g of [gx, gy])
		for (const [id, t] of Object.entries(g))
			if (num(t) > num(gone[id])) gone[id] = num(t);
	// what an unstamped copy lacks, it removed (or never had) as of its last change
	const lacksAt = { x: ua ? a.updatedAt : 0, y: ub ? b.updatedAt : 0 };
	const removed = (id: string, inX: boolean, inY: boolean) => {
		const t = Math.max(num(gone[id]), inX ? 0 : lacksAt.x, inY ? 0 : lacksAt.y);
		if (t > num(gone[id])) gone[id] = t;
		return t;
	};
	// the copy whose order the exercises and sets follow: the most recently changed
	const xFirst =
		x.updatedAt !== y.updatedAt
			? x.updatedAt > y.updatedAt
			: canon(x.entries.map((e) => e.id)) >= canon(y.entries.map((e) => e.id));

	const ex = new Map(x.entries.map((e) => [e.id, e]));
	const ey = new Map(y.entries.map((e) => [e.id, e]));
	const keptEntries = new Map<string, EntryLog>();
	for (const id of new Set([...ex.keys(), ...ey.keys()])) {
		const p = ex.get(id);
		const q = ey.get(id);
		const sx = new Map((p?.sets ?? []).map((s) => [s.id, s]));
		const sy = new Map((q?.sets ?? []).map((s) => [s.id, s]));
		const goneAt = removed(id, Boolean(p), Boolean(q));
		const keptSets = new Map<string, SetLog>();
		for (const sid of new Set([...sx.keys(), ...sy.keys()])) {
			const s = sx.get(sid);
			const t = sy.get(sid);
			const win = s && t ? newer(s, num(s.at), t, num(t.at)) : (s ?? t);
			if (!win) continue;
			// a set of an exercise the other copy lacks counts as lacking there too, and a removed
			// exercise took every set it had with it, those the copy that removed it never saw included
			const setGone = Math.max(removed(sid, Boolean(s), Boolean(t)), goneAt);
			if (!setGone || num(win.at) > setGone) keptSets.set(sid, win);
		}
		const own = p && q ? newer(p, num(p.at), q, num(q.at)) : (p ?? q);
		if (!own) continue;
		// a set changed after its exercise was removed brings the exercise back
		const alive =
			!goneAt ||
			num(own.at) > goneAt ||
			[...keptSets.values()].some((s) => num(s.at) > goneAt);
		if (!alive) continue;
		const first = (xFirst ? p : q) ?? p ?? q;
		const second = first === p ? q : p;
		keptEntries.set(id, {
			...own,
			sets: inOrder(first?.sets ?? [], second?.sets ?? [], keptSets),
		});
	}
	const meta = newer(x, num(x.metaAt), y, num(y.metaAt));
	// joined to another workout (joinOpen): whatever else was done to it, it stays joined
	const into =
		x.into && y.into ? (x.into < y.into ? x.into : y.into) : (x.into ?? y.into);
	const updatedAt = Math.max(x.updatedAt, y.updatedAt);
	const legacyAt = Math.max(num(x.legacyAt), num(y.legacyAt));
	const metaAt = Math.max(num(x.metaAt), num(y.metaAt));
	let entries = inOrder(
		xFirst ? x.entries : y.entries,
		xFirst ? y.entries : x.entries,
		keptEntries,
	);
	// a finished workout holds only what was done (the rule of Finish), whichever copy finished it
	if (meta.endedAt != null)
		entries = entries
			.map((e) => {
				if (e.sets.every((s) => s.done)) return e;
				for (const s of e.sets) if (!s.done) forget(gone, s);
				return { ...e, sets: e.sets.filter((s) => s.done) };
			})
			.filter((e) => e.sets.length);
	const out = {
		...metaOf(meta),
		...(into ? { deleted: true, into } : {}),
		id: a.id,
		entries,
		updatedAt,
		stampedAt: updatedAt,
		...(metaAt ? { metaAt } : {}),
		...(Object.keys(gone).length ? { gone } : {}),
		...(legacyAt ? { legacyAt } : {}),
	} as Workout;
	// the same object when one copy already holds it all: the caller writes only what changed
	if (same(out, a)) return a;
	if (same(out, b)) return b;
	return out;
}

// ---- Undo ----

/** `now` with the fields a change took from `was` to `became` as they were, unless changed again since. */
function putBack<T extends object>(now: T, was: object, became: object): T {
	const out = { ...now } as Record<string, unknown>;
	const [a, b] = [was, became] as Record<string, unknown>[];
	for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
		if (!same(a[k], b[k]) && same(out[k], b[k])) out[k] = a[k];
	return out as T;
}

/** A finished workout with the sets Finish dropped, as `seen` had them: an untick can still be undone. */
function beforeFinish(now: Workout, seen: Workout): Workout {
	if (now.endedAt == null) return now;
	const here = new Set(now.entries.flatMap((e) => e.sets.map((s) => s.id)));
	const kept = new Map(now.entries.map((e) => [e.id, e]));
	for (const e of seen.entries) {
		const own = kept.get(e.id) ?? { ...e, sets: [] };
		const all = new Map(own.sets.map((s) => [s.id, s]));
		for (const s of e.sets)
			// one removed on purpose was removed after its last change
			if (!s.done && !here.has(s.id) && num(goneOf(now)[s.id]) <= num(s.at))
				all.set(s.id, s);
		if (all.size > own.sets.length)
			kept.set(e.id, { ...own, sets: inOrder(own.sets, e.sets, all) });
	}
	return { ...now, entries: inOrder(now.entries, seen.entries, kept) };
}

/**
 * `current` without one change, the one that made `after` out of `before`. What was done since, here or by
 * the assistant, stays: a set ticked in an exercise that the change brought stays with that exercise.
 */
export function undoChange(
	current: Workout,
	before: Workout,
	after: Workout,
): Workout {
	const now = beforeFinish(current, after);
	/** the parts as they were, `each` for one that is there before, after and now */
	const parts = <T extends { id: string }>(
		n: T[],
		b: T[],
		a: T[],
		each: (now: T, before: T, after: T) => T,
		/** what stays of a part the change brought */
		since: (now: T, after: T) => T | null,
	) => {
		const was = new Map(b.map((x) => [x.id, x]));
		const became = new Map(a.map((x) => [x.id, x]));
		const kept = new Map<string, T>();
		for (const x of n) {
			const [p, q] = [was.get(x.id), became.get(x.id)];
			const stays = q ? (p ? each(x, p, q) : since(x, q)) : x;
			if (stays) kept.set(x.id, stays);
		}
		const here = new Set(n.map((x) => x.id));
		for (const x of b)
			if (!became.has(x.id) && !here.has(x.id)) kept.set(x.id, x);
		return inOrder(n, b, kept);
	};
	const setSince = (n: SetLog, a: SetLog) =>
		same(valuesOf(n), valuesOf(a)) ? null : n;
	const out = putBack(now, metaOf(before), metaOf(after));
	out.entries = parts(
		now.entries,
		before.entries,
		after.entries,
		(n, b, a) => ({
			...putBack(n, fieldsOf(b), fieldsOf(a)),
			sets: parts(n.sets, b.sets, a.sets, putBack, setSince),
		}),
		(n, a) => {
			const sets = parts(n.sets, [], a.sets, putBack, setSince);
			if (sets.length) return { ...n, sets };
			return same(fieldsOf(n), fieldsOf(a)) ? null : n;
		},
	);
	// finished meanwhile: it holds only what was done
	if (out.endedAt != null)
		out.entries = out.entries
			.map((e) => ({ ...e, sets: e.sets.filter((s) => s.done) }))
			.filter((e) => e.sets.length);
	return out;
}

// ---- the same day started on two devices ----

/** The workout `id` stands for: the one it was joined to, when it was started twice. */
export function joinedTo(workouts: Record<string, Workout>, id: string) {
	let w: Workout | undefined = workouts[id];
	const seen = new Set<string>();
	while (w?.into && !seen.has(w.id)) {
		seen.add(w.id);
		w = workouts[w.into];
	}
	return w;
}

const isEmpty = (s: SetLog) =>
	!s.done && s.w == null && s.reps == null && s.rir == null;

/** `w` with what was done in `other`, a second start of the same session. Nothing new: `w` itself. */
function withSetsOf(w: Workout, other: Workout): Workout {
	const holder = new Map(
		w.entries.flatMap((e) => e.sets.map((s) => [s.id, e] as const)),
	);
	const gone: Record<string, number> = {};
	for (const [id, t] of Object.entries(goneOf(other)))
		if (holder.has(id)) gone[id] = t;
	const removed = goneOf(w);
	const brought = new Map<string, EntryLog>();
	const news = new Map<string, number>();
	for (const e of other.entries) {
		const alike =
			w.entries.find((x) => x.id === e.id) ??
			w.entries.find((x) => x.key === e.key && x.name === e.name);
		for (const s of e.sets) {
			const held = holder.get(s.id);
			if (!held && (!s.done || num(s.at) <= num(removed[s.id]))) continue;
			const to = held ?? alike ?? e;
			const part = brought.get(to.id) ?? { ...to, sets: [] };
			part.sets.push(s);
			brought.set(to.id, part);
			if (!held) news.set(to.id, (news.get(to.id) ?? 0) + 1);
		}
		const part = alike && e.note && (brought.get(alike.id) ?? { ...alike });
		if (part) {
			// the note written there, unless this one was written after it
			brought.set(part.id, { ...part, note: e.note, at: e.at });
		}
	}
	// a set done there takes the place of one still empty here
	for (const e of w.entries)
		for (const s of e.sets.filter(isEmpty).slice(0, news.get(e.id) ?? 0))
			gone[s.id] = Math.max(1, num(s.at));
	const finished = other.endedAt != null && num(other.metaAt) > num(w.metaAt);
	const merged = mergeWorkouts(w, {
		...w,
		...(finished ? { endedAt: other.endedAt, metaAt: other.metaAt } : {}),
		entries: w.entries
			.map((e) => brought.get(e.id) ?? { ...e, sets: [] })
			.concat(
				[...brought.values()].filter(
					(e) => !w.entries.some((x) => x.id === e.id),
				),
			),
		gone,
		updatedAt: Math.max(w.updatedAt, other.updatedAt),
		stampedAt: Math.max(w.updatedAt, other.updatedAt),
	});
	if (merged === w || sameContent(merged, w)) return w;
	const at = Math.max(w.updatedAt, other.updatedAt) + 1;
	return {
		...merged,
		entries: merged.entries.map((e) =>
			news.has(e.id)
				? {
						...e,
						sets: [...e.sets].sort(
							(a, b) => +b.done - +a.done || num(a.at) - num(b.at),
						),
					}
				: e,
		),
		updatedAt: at,
		stampedAt: at,
	};
}

/**
 * The same plan day started on two devices that did not know of each other: one workout, the first one
 * started, with the sets of both. The other stays as a deleted workout that says where it went (`into`),
 * so a set ticked there by a device still offline arrives too.
 */
export function joinOpen(
	workouts: Record<string, Workout>,
): Record<string, Workout> {
	const first = (a: Workout, b: Workout) =>
		a.startedAt - b.startedAt || (a.id < b.id ? -1 : 1);
	const open = Object.values(workouts)
		.filter((w) => !w.deleted && w.endedAt == null)
		.sort(first);
	let out = workouts;
	const put = (w: Workout) => {
		out = { ...out, [w.id]: w };
	};
	for (const [i, w] of open.entries()) {
		const winner = open
			.slice(0, i)
			.find((x) => x.date === w.date && x.dayId === w.dayId);
		if (!winner) continue;
		const at = w.updatedAt + 1;
		put({
			...adopt(w),
			deleted: true,
			into: winner.id,
			metaAt: at,
			updatedAt: at,
			stampedAt: at,
		});
	}
	for (const w of Object.values(out)
		.filter((x) => x.into)
		.sort(first)) {
		const winner = joinedTo(out, w.id);
		if (!winner || winner.id === w.id || winner.into) continue;
		const all = withSetsOf(adopt(winner), w);
		if (all !== winner && !sameContent(all, winner)) put(all);
	}
	return out;
}
