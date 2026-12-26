// The leaderboards between the people who joined them, as pure functions: the week's discipline of one
// member (sessions done out of sessions planned), DOTS points, the ranking, who may be listed, and the
// answer the screen reads. Two boards, both "for fun between mates": nobody is ever shown last, and
// body weight, kilos and reps never leave the server (src/server/board.server.ts builds the answer for
// one viewer from these functions).

import { addDays, sessionsOf, weekOffset, workSets } from "./logic";
import { planFor } from "./program";
import { type Logbook, planOf, planOnDate } from "./types";

/** The DOTS curve that applies to a member: men's or women's. */
export type Sex = "m" | "f";

// ---- the answer of GET /api/board ----

export type DisciplineRow = {
	rank: number;
	name: string;
	/** sessions done and planned in the week */
	done: number;
	planned: number;
	/** hard sets ticked in the week */
	sets: number;
	/** the viewer's own row */
	you: boolean;
};

export type DisciplinePage = {
	/** the first day of the week, YYYY-MM-DD */
	week: string;
	/** someone is ranked that week. Never how many: the count would tell a person they are last */
	ranked: boolean;
	/** the rows anyone may see (top places, never the last) */
	rows: DisciplineRow[];
	/** the viewer's own row, null when nothing was planned for them that week */
	you: DisciplineRow | null;
};

export type StrengthRow = {
	rank: number;
	name: string;
	/** DOTS points on a lift page, a percentage on the Overall page (an integer) */
	points: number;
	you: boolean;
};

export type StrengthPage = {
	/** "overall", or the lift's name */
	id: string;
	kind: "overall" | "lift";
	title: string;
	/** someone is ranked on this page (never how many) */
	ranked: boolean;
	rows: StrengthRow[];
	you: StrengthRow | null;
};

/** What the viewer still needs to be on the strength board (null: they are on it). */
export type StrengthNeed = "curve" | "weight" | null;

export type BoardMember = { name: string; sex: Sex | null };

export type BoardView =
	| { member: null; suggestedName: string }
	| {
			member: BoardMember;
			/** today in the app's time zone, YYYY-MM-DD */
			today: string;
			/** the current week and the 7 before it, oldest first */
			discipline: DisciplinePage[];
			strength: { needs: StrengthNeed; pages: StrengthPage[] };
	  };

// ---- the week's discipline of one member ----

export type WeekDiscipline = { planned: number; done: number; sets: number };

/**
 * Sessions done out of sessions planned in the week starting `start`, and the hard sets ticked
 * in it. The plan of the week is the one in use on its last day (today for the current week).
 * Nothing is owed before the first finished workout, in its own week too, nor without a plan. A day the
 * plan calls optional only counts once done.
 */
export function weekDiscipline(
	book: Logbook,
	start: string,
	today: string,
): WeekDiscipline {
	const end = addDays(start, 6);
	const ref = today >= start && today <= end ? today : end;
	const id = planOnDate(book.settings, ref);
	const days =
		id === undefined
			? (planOf(book)?.days ?? [])
			: id === null
				? []
				: (book.plans?.[id]?.days ?? []);
	const live = Object.values(book.workouts).filter((w) => !w.deleted);
	const inWeek = live.filter((w) => w.date >= start && w.date <= end);
	const sets = inWeek.reduce(
		(n, w) => n + w.entries.reduce((m, e) => m + workSets(e).length, 0),
		0,
	);
	const finished = live.filter((w) => w.endedAt);
	const first = finished.reduce<string | null>(
		(m, w) => (m == null || w.date < m ? w.date : m),
		null,
	);
	if (first == null || end < first || !days.length)
		return { planned: 0, done: 0, sets };
	// the week of the first workout only owes the plan days from that workout on, and never less than
	// that workout itself; every day of a later week is after it
	const owed = days.filter(
		(d) => addDays(start, weekOffset(d.weekday)) >= first,
	);
	const bonus = owed.filter((d) => d.optional).length;
	const required = Math.max(1, owed.length - bonus);
	const trained = new Set(
		finished.filter((w) => w.date >= start && w.date <= end).map((w) => w.date),
	).size;
	const planned = required + Math.min(bonus, Math.max(0, trained - required));
	return { planned, done: Math.min(trained, planned), sets };
}

// ---- DOTS ----

// The DOTS coefficients, as OpenPowerlifting computes them (crates/coefficients/src/dots.rs): a
// polynomial of the body weight, clamped to the range each curve was fitted on.
const DOTS = {
	m: {
		a: -0.000001093,
		b: 0.0007391293,
		c: -0.1918759221,
		d: 24.0900756,
		e: -307.75076,
		min: 40,
		max: 210,
	},
	f: {
		a: -0.0000010706,
		b: 0.0005158568,
		c: -0.1126655495,
		d: 13.6175032,
		e: -57.96288,
		min: 40,
		max: 150,
	},
} as const;

/** The DOTS denominator for a body weight (kg), clamped to the curve's range. */
export function dotsDenominator(bodyweight: number, sex: Sex) {
	const k = DOTS[sex];
	const x = Math.min(Math.max(bodyweight, k.min), k.max);
	return k.a * x ** 4 + k.b * x ** 3 + k.c * x ** 2 + k.d * x + k.e;
}

/** DOTS points of a weight lifted (kg) at a body weight (kg): lifted * 500 / denominator. */
export function dots(lifted: number, bodyweight: number, sex: Sex) {
	return (lifted * 500) / dotsDenominator(bodyweight, sex);
}

// ---- ranking and who may be listed ----

/**
 * Best score first; equal scores share a rank (1, 1, 3). Inside a tie, `tie` orders the rows (it
 * changes nothing to the ranks).
 */
export function rankBy<T extends { score: number }>(
	items: T[],
	tie: (a: T, b: T) => number,
): (T & { rank: number })[] {
	const sorted = [...items].sort((a, b) => b.score - a.score || tie(a, b));
	return sorted.map((x) => ({
		...x,
		rank: 1 + sorted.filter((y) => y.score > x.score).length,
	}));
}

/**
 * The rows anyone may see: the top 3 ranks, but never a row holding the last rank when there are at
 * least two different ranks (everyone tied first all show).
 */
export function publicRows<T extends { rank: number }>(ranked: T[]): T[] {
	const ranks = new Set(ranked.map((r) => r.rank));
	const last = Math.max(...ranks);
	return ranked.filter(
		(r) => r.rank <= 3 && !(ranks.size >= 2 && r.rank === last),
	);
}

/** One board page for one viewer: the public rows, and the viewer's own row wherever it ranks. */
function pageFor<T extends { key: string; rank: number }, R>(
	ranked: T[],
	viewer: string,
	row: (x: T, you: boolean) => R,
): { ranked: boolean; rows: R[]; you: R | null } {
	const mine = ranked.find((x) => x.key === viewer);
	return {
		ranked: ranked.length > 0,
		rows: publicRows(ranked).map((x) => row(x, x.key === viewer)),
		you: mine ? row(mine, true) : null,
	};
}

// ---- the discipline board ----

/** One member's week: `key` is their access label, used here only to find the viewer. */
export type DisciplineEntry = { key: string; name: string } & WeekDiscipline;

/**
 * The discipline page of a week for one viewer. Members with nothing planned are not ranked, and nobody
 * is while no session is done (the first morning of the week would put everyone first).
 */
export function disciplinePage(
	week: string,
	entries: DisciplineEntry[],
	viewer: string,
): DisciplinePage {
	const started = entries.some((e) => e.done > 0);
	const ranked = rankBy(
		entries
			.filter((e) => started && e.planned > 0)
			.map((e) => ({ ...e, score: e.done / e.planned })),
		(a, b) => b.done - a.done || a.name.localeCompare(b.name),
	);
	return {
		week,
		...pageFor(ranked, viewer, (x, you) => ({
			rank: x.rank,
			name: x.name,
			done: x.done,
			planned: x.planned,
			sets: x.sets,
			you,
		})),
	};
}

// ---- the strength board ----

/** A member's best estimated 1-rep max per lift (kg), with the body weight and curve to score it. */
export type StrengthEntry = {
	key: string;
	name: string;
	sex: Sex;
	bodyweight: number;
	lifts: Record<string, number>;
};

/** The days of training the strength board looks at. */
export const STRENGTH_DAYS = 56;
/** The most lift pages after Overall. */
export const MAX_LIFT_PAGES = 12;

/**
 * Each lift's best estimated 1-rep max over the last 56 days, deload sessions and holds left out. Reads
 * the plan through program.ts's module state: the caller points it at this member's book first
 * (withPlan of src/server/app-tools.server.ts) and calls this with no await in between.
 */
export function liftBests(book: Logbook, today: string) {
	const since = addDays(today, -(STRENGTH_DAYS - 1));
	const names = new Map<string, string>();
	for (const w of Object.values(book.workouts)) {
		if (w.deleted || !w.endedAt || w.date < since || w.date > today) continue;
		for (const e of w.entries)
			if (!names.has(e.name) && workSets(e).length) names.set(e.name, e.key);
	}
	const out: Record<string, number> = {};
	for (const [name, key] of names) {
		if (planFor(key, name)?.unit === "secs") continue;
		let best = 0;
		for (const s of sessionsOf(book, name))
			if (!s.deload && s.date >= since && s.date <= today && s.best != null)
				best = Math.max(best, s.best);
		if (best > 0) out[name] = best;
	}
	return out;
}

/** The strength pages for one viewer: Overall first, then the lifts at least two members share. */
export function strengthPages(
	entries: StrengthEntry[],
	viewer: string,
): StrengthPage[] {
	const count = new Map<string, number>();
	for (const e of entries)
		for (const lift of Object.keys(e.lifts))
			count.set(lift, (count.get(lift) ?? 0) + 1);
	const lifts = [...count]
		.filter(([, n]) => n >= 2)
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.slice(0, MAX_LIFT_PAGES)
		.map(([lift]) => lift);
	const byName = (a: { name: string }, b: { name: string }) =>
		a.name.localeCompare(b.name);
	const row = (
		x: { rank: number; name: string; score: number },
		you: boolean,
	) => ({
		rank: x.rank,
		name: x.name,
		points: x.score,
		you,
	});
	const liftRanks = lifts.map((lift) =>
		rankBy(
			entries
				.filter((e) => e.lifts[lift] != null)
				.map((e) => ({
					key: e.key,
					name: e.name,
					score: Math.round(dots(e.lifts[lift], e.bodyweight, e.sex)),
				})),
			byName,
		),
	);
	// Overall: each member's points against the best on each lift page they are on, averaged
	const need = Math.min(3, lifts.length);
	const shares = new Map<string, number[]>();
	for (const ranked of liftRanks) {
		const top = Math.max(...ranked.map((x) => x.score));
		if (!(top > 0)) continue;
		for (const x of ranked)
			shares.set(x.key, [...(shares.get(x.key) ?? []), (x.score / top) * 100]);
	}
	const overall = rankBy(
		need > 0
			? entries.flatMap((e) => {
					const list = shares.get(e.key) ?? [];
					if (list.length < need) return [];
					const mean = list.reduce((s, v) => s + v, 0) / list.length;
					return [{ key: e.key, name: e.name, score: Math.round(mean) }];
				})
			: [],
		byName,
	);
	return [
		{
			id: "overall",
			kind: "overall",
			title: "Overall",
			...pageFor(overall, viewer, row),
		},
		...lifts.map((lift, i): StrengthPage => ({
			id: lift,
			kind: "lift",
			title: lift,
			...pageFor(liftRanks[i], viewer, row),
		})),
	];
}

// ---- membership ----

/** The longest display name, in characters. */
export const NAME_MAX = 20;

/**
 * A display name as stored: trimmed, inner spaces collapsed; null when it is empty, longer than 20
 * characters or holds a control or direction character.
 */
export function cleanBoardName(raw: string): string | null {
	const name = raw.trim().replace(/\s+/g, " ");
	if (!name || Array.from(name).length > NAME_MAX) return null;
	if (/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(name)) return null;
	return name;
}

/** The name suggested to someone joining: their access label with a capital. */
export function suggestName(label: string) {
	const name = cleanBoardName(label.replace(/[._-]+/g, " ")) ?? "";
	return name ? name[0].toLocaleUpperCase("en") + name.slice(1) : "";
}
