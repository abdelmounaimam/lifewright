// Pure functions over the logbook: what to lift next time (the plan's own progression), history,
// weekly volume, PRs, stalls. No React, no storage. Every weight here is in kilos; measure.ts writes it
// as the person counts.

import { daysBetween } from "@lifewright/app/dates";

import {
	bodyUnit,
	dayAt,
	fmtNum,
	fromKg,
	measure,
	snapKg,
	unit,
} from "./measure";
import {
	activePlan,
	dayById,
	days,
	exercises,
	isAssisted,
	lighterWeek,
	lighterWeekText,
	type Muscle,
	type PlanDay,
	type PlanExercise,
	planFor,
	plannedSets,
	stallRule,
	type StoredPlan,
} from "./program";
import {
	type EntryLog,
	type Logbook,
	planOnDate,
	type SetLog,
	type Workout,
} from "./types";

export type DayId = string;

/** A day no plan holds any more: a workout logged under it keeps its exercises, nothing else is known. */
const UNKNOWN_DAY: PlanDay = {
	id: "",
	name: "Workout",
	short: "Workout",
	weekday: 0,
	focus: "",
	exercises: [],
};
export const dayPlan = (id: DayId): PlanDay =>
	dayById(id) ?? days()[0] ?? UNKNOWN_DAY;

export const workSets = (e: EntryLog) =>
	e.sets.filter((s) => s.done && !s.warm && s.reps != null && s.reps > 0);

const finished = (b: Logbook) =>
	Object.values(b.workouts)
		.filter((w) => !w.deleted && w.endedAt)
		.sort((a, c) => a.startedAt - c.startedAt);

/** A weight as the person counts it, without its unit: "60", "62.5". */
export const fmtW = (w: number | null | undefined) =>
	w == null ? "–" : fmtNum(fromKg(w));
/** The same with its unit: "62.5 kg", "135 lb". */
export const fmtKg = (w: number | null | undefined) => `${fmtW(w)} ${unit()}`;
/** What they weigh, in the unit of their scale: "71.8 kg". */
export const fmtBody = (kg: number | null | undefined) =>
	`${kg == null ? "–" : fmtNum(fromKg(kg, bodyUnit()))} ${bodyUnit()}`;

/** "60 × 8" or "+10 × 6" (added load) or "45 s" */
export function fmtSet(s: Pick<SetLog, "w" | "reps">, ex?: PlanExercise) {
	if (ex?.unit === "secs") return `${s.reps ?? "–"} s`;
	const w =
		ex?.progression === "bodyweight"
			? s.w
				? `${s.w > 0 ? "+" : ""}${fmtW(s.w)}`
				: "BW"
			: fmtW(s.w);
	return `${w} × ${s.reps ?? "–"}`;
}

/** The latest body weight logged, if any (for bodyweight lifts). */
export function bodyweight(b: Logbook): number | null {
	const r = Object.values(b.body)
		.filter((x) => !x.deleted && x.weight)
		.sort((a, c) => c.date.localeCompare(a.date))[0];
	return r?.weight ?? null;
}

/** Estimated 1RM, Epley formula. */
export function e1rm(load: number, reps: number) {
	if (!(load > 0) || !(reps > 0)) return null;
	return reps === 1 ? load : load * (1 + reps / 30);
}

function loadOf(s: SetLog, ex: PlanExercise | undefined, bw: number | null) {
	if (s.w == null) return null;
	if (ex?.progression === "bodyweight") return bw ? bw + s.w : null;
	return s.w;
}

export type Session = {
	workoutId: string;
	date: string;
	sets: SetLog[];
	top: SetLog | null;
	best: number | null;
	volume: number;
	deload?: boolean;
};

/** Every finished session of an exercise (by the name actually done), oldest first. */
export function sessionsOf(
	b: Logbook,
	name: string,
	opts: { exclude?: string } = {},
): Session[] {
	const bw = bodyweight(b);
	const out: Session[] = [];
	for (const w of finished(b)) {
		if (w.id === opts.exclude) continue;
		for (const e of w.entries) {
			if (e.name !== name) continue;
			const sets = workSets(e);
			if (!sets.length) continue;
			const ex = planFor(e.key, e.name);
			let best: number | null = null;
			let top: SetLog | null = null;
			let volume = 0;
			for (const s of sets) {
				const load = loadOf(s, ex, bw);
				if (ex?.unit === "secs") {
					if (!top || (s.reps ?? 0) > (top.reps ?? 0)) top = s;
					best = Math.max(best ?? 0, s.reps ?? 0);
					continue;
				}
				const est = load != null ? e1rm(load, s.reps ?? 0) : null;
				if (est != null && (best == null || est > best)) best = est;
				if (
					!top ||
					(s.w ?? -999) > (top.w ?? -999) ||
					((s.w ?? 0) === (top.w ?? 0) && (s.reps ?? 0) > (top.reps ?? 0))
				)
					top = s;
				volume += (load ?? 0) * (s.reps ?? 0);
			}
			out.push({
				workoutId: w.id,
				date: w.date,
				sets,
				top,
				best,
				volume,
				deload: w.deload,
			});
		}
	}
	return out;
}

/** The last session that says what the person lifts: one of a lighter week only when there is no other. */
export function lastSession(b: Logbook, name: string, exclude?: string) {
	const all = sessionsOf(b, name, { exclude });
	return all.filter((s) => !s.deload).at(-1) ?? all.at(-1) ?? null;
}

export type Suggestion = {
	weight: number | null;
	target: string;
	reason: string;
	kind: "first" | "up" | "same" | "deload" | "assist" | "stalled";
	/** the exercise to switch to: a harder variant, or the alternative of a stalled lift */
	swapTo?: string;
};

/** What to put on the bar this session, from the last one and the plan's progression for this exercise. */
export function suggestFor(
	b: Logbook,
	key: string,
	name: string,
	opts: { deload?: boolean; exclude?: string; day?: PlanDay },
): Suggestion {
	const ex = planFor(key, name, opts.day);
	if (!ex) return { weight: null, target: "", reason: "", kind: "first" };
	const range =
		ex.unit === "secs"
			? "as long as you can"
			: `${ex.repMin}–${ex.repMax} reps`;
	const last = lastSession(b, name, opts.exclude);
	if (!last || !last.top) {
		return {
			weight: ex.progression === "bodyweight" ? 0 : null,
			target: range,
			reason: isAssisted(name)
				? `First session: enough assistance to get ${ex.repMin} clean reps.`
				: ex.progression === "bodyweight" && !ex.step
					? "First session: as many clean reps as the range asks."
					: "First session: ramp up with a few lighter sets (don’t log them) to find the weight for the hard sets.",
			kind: "first",
		};
	}
	const W = last.top.w ?? 0;
	const atTop = last.sets.filter((s) => (s.w ?? 0) === W);
	if (opts.deload) {
		const { load } = lighterWeek();
		return {
			weight: W > 0 ? snapKg((W * load) / 100) : W,
			target: range,
			reason: `A lighter week: ${lighterWeekText()}.`,
			kind: "deload",
		};
	}
	// the plan wants a stalled lift switched: said here, where the decision is made
	if (
		stallRule().swap &&
		!ex.main &&
		ex.progression !== "time" &&
		isStalled(sessionsOf(b, name, { exclude: opts.exclude }))
	) {
		return {
			weight: W,
			target: `stalled at ${fmtSet(last.top, ex)}`,
			reason: `No better in ${stallRule().after} sessions: your plan then switches the exercise.`,
			kind: "stalled",
			swapTo: planFor(key)?.alt.name,
		};
	}
	if (ex.progression === "time") {
		return {
			weight: null,
			target: `beat ${last.top.reps} s`,
			reason: "Hold one second longer than last time.",
			kind: "up",
		};
	}
	if (ex.progression === "bodyweight") {
		if (atTop.every((s) => (s.reps ?? 0) >= ex.repMax)) {
			// from assistance to the body alone, then to added weight: never both in one step
			const less = W < 0 ? Math.min(-W, ex.step) : 0;
			if (ex.step)
				return {
					weight: less ? snapKg(W + less) : snapKg(W + ex.step),
					target: range,
					reason: `All sets hit ${ex.repMax}: ${less ? `${fmtKg(less)} less assistance` : `add ${fmtKg(ex.step)}`}.`,
					kind: "up",
				};
			return {
				weight: W,
				target: ex.harder ? range : "slower, with a pause where it is hardest",
				reason: `All sets hit ${ex.repMax}: ${ex.harder ? `time for a harder one, ${ex.harder}` : "nothing to add, so make each rep harder"}.`,
				kind: "up",
				swapTo: ex.harder,
			};
		}
		if (W <= 0 && atTop.some((s) => (s.reps ?? 0) < ex.repMin))
			return {
				weight: W,
				target: range,
				reason: `Under ${ex.repMin} reps: ${ex.step ? (W < 0 ? "a little more assistance" : "use assistance") : "an easier variant"} until you get ${ex.repMin} clean reps.`,
				kind: "assist",
			};
		return {
			weight: W,
			target: `beat ${fmtSet(last.top, ex)}`,
			reason: "Same load: one more rep on one set.",
			kind: "same",
		};
	}
	if (ex.progression === "linear") {
		if (atTop.every((s) => (s.reps ?? 0) >= ex.repMin))
			return {
				weight: snapKg(W + ex.step),
				target: range,
				reason: `Every set reached ${ex.repMin}: a little more weight (+${fmtKg(ex.step)}).`,
				kind: "up",
			};
		return {
			weight: W,
			target: `${ex.repMin}+ on every set`,
			reason: `Same weight until every set gets ${ex.repMin} reps.`,
			kind: "same",
		};
	}
	// double progression
	if (atTop.every((s) => (s.reps ?? 0) >= ex.repMax))
		return {
			weight: snapKg(W + ex.step),
			target: `${ex.repMin}+ reps`,
			reason: `Top of the range on every set: add ${fmtKg(ex.step)} and build the reps back up.`,
			kind: "up",
		};
	// every set under the range: the weight is too heavy for this rep range
	if (W > ex.step && atTop.every((s) => (s.reps ?? 0) < ex.repMin))
		return {
			weight: snapKg(W - ex.step),
			target: `${ex.repMin}–${ex.repMax} reps`,
			reason: `Last time was under ${ex.repMin} reps: take ${fmtKg(ex.step)} off to get back in the range.`,
			kind: "same",
		};
	return {
		weight: W,
		target: "+1 rep on one set",
		reason: `Same weight as last time (best ${fmtSet(last.top, ex)}). One more rep on one set is enough.`,
		kind: "same",
	};
}

// ---- dates and weeks ----

export const iso = (d: Date) =>
	`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const parse = (s: string) => {
	const [y, m, d] = s.split("-").map(Number);
	return new Date(y, m - 1, d);
};
export const addDays = (s: string, n: number) => {
	const d = parse(s);
	d.setDate(d.getDate() + n);
	return iso(d);
};
/** How far a weekday (0 = Sunday) is from the start of the person's week: 0 on its first day. */
export const weekOffset = (weekday: number) =>
	(weekday - (measure().weekStartsOn % 7) + 7) % 7;
/** The first day of the week of `date`: the person's own week. */
export const weekStart = (date: string) =>
	addDays(date, -weekOffset(parse(date).getDay()));

export function workoutsInWeek(b: Logbook, start: string) {
	const end = addDays(start, 7);
	return Object.values(b.workouts).filter(
		(w) => !w.deleted && w.date >= start && w.date < end,
	);
}

/** Hard sets done per muscle in the week starting `start`. */
export function weeklySets(b: Logbook, start: string) {
	const out = Object.fromEntries(
		Object.keys(plannedSets()).map((m) => [m, 0]),
	) as Record<Muscle, number>;
	for (const w of workoutsInWeek(b, start))
		for (const e of w.entries) {
			const ex = planFor(e.key, e.name);
			if (!ex) continue;
			const n = workSets(e).length;
			for (const m of ex.muscles) out[m] = (out[m] ?? 0) + n;
		}
	return out;
}

/**
 * The workout that fills a plan day this week: logged for that day, or, when it was logged under a
 * day the plan no longer has (the plan changed mid-week), on the same weekday.
 */
export function workoutForDay(list: Workout[], d: PlanDay) {
	const ids = new Set(days().map((x) => x.id));
	return (
		list.find((w) => w.dayId === d.id) ??
		list.find((w) => !ids.has(w.dayId) && parse(w.date).getDay() === d.weekday)
	);
}

/**
 * The last workout before the week starting `start`, when it stands for its day in that week: it was done
 * nearer to that day than to the same day of its own week. The plan goes on from where it is: Monday's
 * session done on Saturday is not proposed again on Monday. A plan of one day has nothing else to propose.
 */
export function doneAhead(
	workouts: Workout[],
	list: PlanDay[],
	start: string,
): Workout | undefined {
	if (list.length < 2) return undefined;
	const last = workouts
		.filter((w) => !w.deleted && w.endedAt && w.date < start)
		.reduce<Workout | undefined>(
			(a, w) =>
				a &&
				(a.date > w.date || (a.date === w.date && a.startedAt > w.startedAt))
					? a
					: w,
			undefined,
		);
	const day = last && list.find((d) => d.id === last.dayId);
	if (!day) return undefined;
	const slot = addDays(start, weekOffset(day.weekday));
	return daysBetween(last.date, slot) <
		daysBetween(addDays(slot, -7), last.date)
		? last
		: undefined;
}

/**
 * The day to train today: today's slot if it is not done yet, else the next one in the week. Null
 * without a plan.
 */
export function nextDay(
	b: Logbook,
	todayIso: string,
): { day: PlanDay; when: "today" | "next"; date: string } | null {
	const start = weekStart(todayIso);
	const all = Object.values(b.workouts);
	const week = workoutsInWeek(b, start);
	const ahead = doneAhead(all, days(), start);
	if (ahead) week.push(ahead);
	const nextWeek = addDays(start, 7);
	const aheadOfNext = doneAhead(all, days(), nextWeek)?.dayId;
	for (let i = 0; i < 14; i++) {
		const date = addDays(todayIso, i);
		const wd = parse(date).getDay();
		const day = days().find((d) => d.weekday === wd);
		if (!day) continue;
		if (date >= nextWeek ? day.id !== aheadOfNext : !workoutForDay(week, day))
			return { day, when: i === 0 ? "today" : "next", date };
	}
	const first = days()[0];
	return first ? { day: first, when: "next", date: todayIso } : null;
}

/**
 * The first deload week of a plan. One that only says how often starts counting the week it was made:
 * the date is written in its next version, which would otherwise start counting again.
 */
export const firstDeloadOf = (p: Partial<StoredPlan> | null | undefined) =>
	p?.firstDeload ??
	(p?.deloadEveryWeeks && p.createdAt
		? addDays(weekStart(dayAt(p.createdAt)), p.deloadEveryWeeks * 7)
		: undefined);

/** Another interval, counted from the last deload week (or from the start of the plan before the first). */
export function moveDeload(
	first: string | undefined,
	from: number | undefined,
	to: number,
	todayIso: string,
) {
	if (!first || !from) return first;
	let last = addDays(first, -7 * from);
	while (addDays(last, 7 * from) <= todayIso) last = addDays(last, 7 * from);
	return addDays(last, 7 * to);
}

/** The deload week under way or the next one planned; null when the plan plans none. */
export function deloadInfo(todayIso: string) {
	const plan = activePlan();
	let next = firstDeloadOf(plan);
	if (!plan?.deloadEveryWeeks || !next) return null;
	// a broken interval never loops: at least one week between deloads
	const every = Math.max(1, Math.round(plan.deloadEveryWeeks) || 1);
	while (addDays(next, 7) <= todayIso) next = addDays(next, every * 7);
	const days = Math.round(
		(parse(next).getTime() - parse(todayIso).getTime()) / 86400000,
	);
	return { next, days, now: days <= 0 && days > -7 };
}

// ---- analysis ----

export type ExerciseSummary = {
	name: string;
	ex: PlanExercise;
	sessions: Session[];
	last: Session | null;
	change: number | null;
	stalled: boolean;
	/** same best for the last 3 sessions */
	flat: boolean;
	/** a slot of the plan in use (false: logged lately under another plan) */
	inPlan: boolean;
};

const flatOf = (sessions: Session[]) => {
	const last = sessions.slice(-3).map((s) => s.best);
	return last.length === 3 && last.every((v) => v != null && v === last[0]);
};

/** One row per exercise of the plan (the main names, plus alternatives that were logged). */
export function summaries(b: Logbook): ExerciseSummary[] {
	const seen = new Set<string>();
	const out: ExerciseSummary[] = [];
	for (const ex of exercises()) {
		for (const name of [ex.name, ex.alt.name]) {
			if (seen.has(name)) continue;
			const sessions = sessionsOf(b, name);
			if (name !== ex.name && !sessions.length) continue;
			seen.add(name);
			const last = sessions.at(-1) ?? null;
			out.push({
				name,
				// an alternative is formatted with its own rule (a lat pulldown is not added bodyweight)
				ex: name === ex.name ? ex : (planFor(ex.key, name) ?? ex),
				sessions,
				last,
				change: changeOf(sessions),
				stalled: isStalled(sessions),
				flat: flatOf(sessions),
				inPlan: true,
			});
		}
	}
	// lifts logged in the last 4 weeks that the plan in use does not have: their history stays visible
	const recent = addDays(
		Object.values(b.workouts).reduce(
			(m, w) => (w.date > m ? w.date : m),
			"0000-01-01",
		),
		-28,
	);
	const others = new Map<string, string>();
	for (const w of Object.values(b.workouts)) {
		if (w.deleted || !w.endedAt || w.date < recent) continue;
		for (const e of w.entries)
			if (!seen.has(e.name) && workSets(e).length) others.set(e.name, e.key);
	}
	for (const [name, key] of others) {
		const ex = planFor(key, name);
		if (!ex) continue;
		const sessions = sessionsOf(b, name);
		seen.add(name);
		out.push({
			name,
			ex,
			sessions,
			last: sessions.at(-1) ?? null,
			change: changeOf(sessions),
			stalled: isStalled(sessions),
			flat: flatOf(sessions),
			inPlan: false,
		});
	}
	return out;
}

/** Change over the last 4 weeks: against the first session in that window (not counting the last). */
function changeOf(sessions: Session[]) {
	const last = sessions.at(-1) ?? null;
	const since = addDays(last?.date ?? "0000-01-01", -28);
	const base = sessions.find(
		(s) => s.best != null && s.date >= since && s !== last,
	);
	return last?.best != null && base?.best
		? (last.best - base.best) / base.best
		: null;
}

/** Stalled: as many sessions as the plan says did not beat the best before them. Never when it does not say. */
export function isStalled(sessions: Session[]) {
	const { after } = stallRule();
	const s = sessions.filter((x) => x.best != null && !x.deload);
	if (!after || s.length <= after) return false;
	const before = Math.max(...s.slice(0, -after).map((x) => x.best as number));
	return s.slice(-after).every((x) => (x.best as number) <= before);
}

/** PRs set in a workout: entries whose best estimated 1RM beats every earlier session. */
export function prsIn(b: Logbook, w: Workout) {
	const out: { name: string; set: SetLog }[] = [];
	for (const e of w.entries) {
		const ex = planFor(e.key, e.name);
		const before = sessionsOf(b, e.name).filter(
			(s) => s.date < w.date || (s.date === w.date && s.workoutId !== w.id),
		);
		if (!before.length) continue;
		const prev = Math.max(...before.map((s) => s.best ?? 0));
		const bw = bodyweight(b);
		for (const s of workSets(e)) {
			const v =
				ex?.unit === "secs"
					? s.reps
					: (() => {
							const l = loadOf(s, ex, bw);
							return l != null ? e1rm(l, s.reps ?? 0) : null;
						})();
			if (v != null && v > prev + 0.01) {
				out.push({ name: e.name, set: s });
				break;
			}
		}
	}
	return out;
}

/** 7-day moving average of the body weight, one point per logged day. */
export function weightTrend(b: Logbook) {
	const pts = Object.values(b.body)
		.filter((x) => !x.deleted && x.weight)
		.sort((a, c) => a.date.localeCompare(c.date));
	return pts.map((p) => {
		const win = pts.filter(
			(q) => q.date <= p.date && q.date > addDays(p.date, -7),
		);
		return {
			date: p.date,
			weight: p.weight as number,
			avg: win.reduce((s, q) => s + (q.weight as number), 0) / win.length,
		};
	});
}

/** Strength trend across all lifts: median change of each lift's best between the last 2 sessions. */
/** How many lifts went up, down or stayed flat over the last 4 weeks (same basis as the lift list). */
export function strengthSignal(list: ExerciseSummary[]) {
	// a lift flat for its last 3 sessions counts as flat, whatever its 4-week change says
	const deltas = list
		.filter((x) => x.change != null)
		.map((x) => (x.flat ? 0 : (x.change as number)));
	if (deltas.length < 3) return null;
	const down = deltas.filter((d) => Math.round(d * 100) < 0).length;
	const up = deltas.filter((d) => Math.round(d * 100) > 0).length;
	return { down, up, flat: deltas.length - down - up, n: deltas.length };
}

/** Body weight change per week, from the 7-day average now against 7 days earlier. */
export function weightRate(b: Logbook) {
	const t = weightTrend(b);
	const last = t.at(-1);
	if (!last) return null;
	const ref = [...t].reverse().find((p) => p.date <= addDays(last.date, -7));
	if (!ref) return null;
	const days =
		(parse(last.date).getTime() - parse(ref.date).getTime()) / 86400000;
	const perWeek = ((last.avg - ref.avg) / days) * 7;
	return { perWeek, pct: (perWeek / ref.avg) * 100 };
}

/**
 * Planned training days from `from` to `to`, each counted under the plan in use that day (a day
 * trained counts under its own workout's plan). Nothing before the first logged workout.
 */
export function plannedDaysBetween(b: Logbook, from: string, to: string) {
	const workouts = Object.values(b.workouts).filter(
		(w) => !w.deleted && w.endedAt,
	);
	const first = workouts.reduce<string | null>(
		(m, w) => (m == null || w.date < m ? w.date : m),
		null,
	);
	if (!first) return 0;
	const current = b.settings.planId ?? null;
	let n = 0;
	for (
		let date = first > from ? first : from;
		date <= to;
		date = addDays(date, 1)
	) {
		const trained = workouts.find(
			(w) => w.date === date && w.planId !== undefined,
		);
		const owner = trained ? trained.planId : planOnDate(b.settings, date);
		const list =
			owner === undefined || owner === current
				? days()
				: owner === null
					? []
					: (b.plans?.[owner]?.days ?? []);
		const day = list.find((d) => d.weekday === parse(date).getDay());
		if (!day) continue;
		// today's session counts once it is done, as in expectedSoFar
		if (
			date === to &&
			!workoutForDay(
				workouts.filter((w) => w.date === to),
				day,
			)
		)
			continue;
		n++;
	}
	return n;
}

/** Hard sets the plan expects by the end of `todayIso` in the week starting `start`. */
export function expectedSoFar(b: Logbook, start: string, todayIso: string) {
	const out: Partial<Record<Muscle, number>> = {};
	const workouts = Object.values(b.workouts).filter(
		(w) => !w.deleted && w.endedAt,
	);
	// nothing is owed before the person started logging: a new user is never "behind"
	const firstLogged = workouts.reduce<string | null>(
		(min, w) => (min == null || w.date < min ? w.date : min),
		null,
	);
	if (!firstLogged) return out;
	const current = b.settings.planId ?? null;
	const ahead = doneAhead(workouts, days(), start)?.dayId;
	// each day of the week is owed under the plan in use THAT day: a mid-week switch keeps the
	// sessions the old plan asked for, and the new plan only counts from its first day
	for (let i = 0; i < 7; i++) {
		const date = addDays(start, i);
		if (date > todayIso || date < firstLogged) continue;
		// a day already trained belongs to the plan it was trained under (approving a plan in the
		// evening never changes what the morning's session was owed)
		const trained = workouts.find(
			(w) => w.date === date && w.planId !== undefined,
		);
		const owner = trained ? trained.planId : planOnDate(b.settings, date);
		const planDays =
			owner === undefined || owner === current
				? days()
				: owner === null
					? []
					: (b.plans?.[owner]?.days ?? []);
		const wd = parse(date).getDay();
		const day = planDays.find((d) => d.weekday === wd);
		// done ahead, at the end of the week before: it is not owed again
		if (!day || day.id === ahead) continue;
		// today's session only counts once it is done: no "behind" on the morning of a training day
		if (
			date === todayIso &&
			!workoutForDay(
				workouts.filter((w) => w.date === todayIso),
				day,
			)
		)
			continue;
		for (const e of day.exercises)
			for (const m of e.muscles) out[m] = (out[m] ?? 0) + e.sets;
	}
	// the week is shown against the plan in use: after a switch to a lighter plan, the old plan's
	// days never make more due than the new plan asks for in the whole week
	const total = plannedSets();
	for (const m of Object.keys(out) as Muscle[])
		out[m] = Math.min(out[m] ?? 0, total[m] ?? 0);
	return out;
}

/**
 * What ticking a set saves when a field was left empty: the weight of the set above (or today's
 * target, or last time's), last time's reps for this set (or the bottom of the range), and the
 * planned effort (the plan's reps in reserve, and those of the last set when it goes further).
 */
// Same load as last time: the first set's hint is last time's reps plus one, the rep the progression
// asks for, within the range.
function beatBy(
	i: number,
	ex: PlanExercise,
	sug: Suggestion,
	prev: SetLog | null,
	lastSets: SetLog[],
) {
	if (sug.kind !== "same" || prev?.reps == null) return null;
	if (sug.weight != null && prev.w != null && sug.weight !== prev.w)
		return null;
	if (!/^(?:\+1 rep|beat )/.test(sug.target)) return null;
	// the first set of last time still below the top of the range takes the extra rep
	const j = lastSets.findIndex((s) => s.reps != null && s.reps < ex.repMax);
	return j === i ? prev.reps + 1 : null;
}

/** The reps left in reserve when a plan does not say. */
const PLAN_RIR = 2;

export function hintsFor(
	e: EntryLog,
	i: number,
	ex: PlanExercise,
	sug: Suggestion,
	prev: SetLog | null,
	lastSets: SetLog[] = prev ? [prev] : [],
) {
	const secs = ex.unit === "secs";
	// a new weight (heavier or lighter): last time's reps no longer apply, the range does
	const newWeight =
		!secs && sug.weight != null && prev?.w != null && sug.weight !== prev.w;
	const above = e.sets
		.slice(0, i)
		.reverse()
		.find((x) => x.w != null)?.w;
	return {
		w: secs
			? null
			: (above ??
				sug.weight ??
				prev?.w ??
				(ex.progression === "bodyweight" ? 0 : null)),
		reps: newWeight
			? ex.repMin
			: (beatBy(i, ex, sug, prev, lastSets) ??
				Math.min(prev?.reps ?? ex.repMin, ex.repMax)),
		rir: secs
			? null
			: ((i === e.sets.length - 1 ? ex.rirLast : undefined) ??
				ex.rir ??
				PLAN_RIR),
	};
}

/**
 * What one tap on "done" saves: what was typed, and the hints for the rest. When there is nothing to
 * save yet, the field to fill first.
 */
export function tickSet(
	e: EntryLog,
	i: number,
	ex: PlanExercise,
	sug: Suggestion,
	lastSets?: SetLog[],
): Pick<SetLog, "done" | "w" | "reps" | "rir"> | "reps" | "weight" {
	const s = e.sets[i];
	const h = hintsFor(e, i, ex, sug, lastSets?.[i] ?? null, lastSets);
	const w = s.w ?? h.w;
	const reps = s.reps ?? h.reps;
	if (reps == null) return "reps";
	// a loaded lift needs a weight: on a first session there is nothing to fall back on
	if (w == null && ex.unit !== "secs" && ex.progression !== "bodyweight")
		return "weight";
	return { done: true, w, reps, rir: s.rir ?? h.rir };
}
