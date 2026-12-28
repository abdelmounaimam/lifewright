// What a plan is, and the plan in use. A plan lives in the person's logbook and nowhere else: it was
// made with the assistant, or from a starting point of templates.ts. A new account has none, and every screen
// and tool works without one.

import { snapKg } from "./measure";

export type Muscle =
	| "shoulders"
	| "chest"
	| "back"
	| "biceps"
	| "triceps"
	| "quads"
	| "hamstrings"
	| "glutes"
	| "calves"
	| "abs"
	| "grip";

export const MUSCLE_LABEL: Record<Muscle, string> = {
	shoulders: "Shoulders",
	chest: "Chest",
	back: "Back",
	biceps: "Biceps",
	triceps: "Triceps",
	quads: "Quads",
	hamstrings: "Hamstrings",
	glutes: "Glutes",
	calves: "Calves",
	abs: "Abs",
	grip: "Grip",
};

/**
 * How the next session's target is set. Plain arithmetic, its numbers are in the plan:
 * - linear: every set reached the bottom of the range, so one step more weight
 * - double: every set reached the top of the range, so one step more weight and the reps start again
 * - bodyweight: assistance until the bottom of the range, then the top, then added weight
 * - time: hold as long as possible, beat the time
 */
export type Progression = "linear" | "double" | "bodyweight" | "time";

/** What a choice rests on: a statement of the people the person trusts (its id in the knowledge the app
 * holds), and what it says in a few words. */
export type Ref = { id: string; label: string };

export type PlanExercise = {
	/** stable key: logs point at it */
	key: string;
	name: string;
	muscles: Muscle[];
	sets: number;
	repMin: number;
	repMax: number;
	/** 'secs' for holds */
	unit?: "reps" | "secs";
	/** how hard, in words */
	effort: string;
	/** the reps left in reserve a set aims at (unset: 2) */
	rir?: number;
	/** the same for the last set, when it goes further than the others (0: to failure) */
	rirLast?: number;
	/** rest in seconds: [min, max] */
	rest: [number, number];
	progression: Progression;
	/** smallest weight jump, kg (0: nothing to add, a harder variant comes next) */
	step: number;
	cue: string;
	alt: {
		name: string;
		/** when it differs from the main exercise (a bodyweight lift's machine alternative) */
		progression?: Progression;
		step?: number;
	};
	/** the harder variant that comes when the reps are there and no weight can be added */
	harder?: string;
	/** set on the alternative: the main exercise it stands in for */
	main?: string;
	/** where the choice comes from, when it comes from someone */
	why?: Ref;
};

export type PlanDay = {
	id: string;
	name: string;
	short: string;
	/** 0 = Sunday ... 6 = Saturday */
	weekday: number;
	focus: string;
	/** a day that is a bonus: never missed, never owed */
	optional?: boolean;
	exercises: PlanExercise[];
};

export type PlanRule = {
	title: string;
	body: string;
	ref?: Ref;
	/** the app's check of the rule against the plan's numbers, when they differ */
	check?: string;
};

export const GOAL_LABEL = {
	build: "build muscle",
	cut: "cut fat",
	maintain: "maintain",
} as const;

/** A plan, stored in the logbook. */
export type StoredPlan = {
	id: string;
	name: string;
	summary?: string;
	days: PlanDay[];
	rules?: PlanRule[];
	/** weeks between lighter weeks (unset: none is planned) */
	deloadEveryWeeks?: number;
	/** the first one (YYYY-MM-DD): kept from one version of the plan to the next */
	firstDeload?: string;
	/** sets taken off each exercise during one (unset: none) */
	deloadSetsLess?: number;
	/** the part of the usual weight lifted during one, in percent (unset: 80) */
	deloadLoad?: number;
	/** sessions without beating the best before them after which a lift is called stalled (unset: never) */
	stallAfter?: number;
	/** a stalled lift is offered its alternative (unset: it is only said) */
	stallSwap?: boolean;
	createdAt: number;
	updatedAt: number;
	/** the coach conversation it came from, and its version there */
	threadId?: string;
	version?: number;
	/** the goal the person chose when building it */
	goal?: "build" | "cut" | "maintain";
	/** the muscles they chose to prioritise */
	priority?: Muscle[];
	/** made by a change applied in one call through the assistant (see useNow in mcp.server.ts) */
	direct?: boolean;
	deleted?: boolean;
};

// The plan in use, plus every plan known (so a workout logged under an older plan keeps its labels).
let active: StoredPlan | null = null;
let known: StoredPlan[] = [];

// which plan was in use on a date (from the person's plan history), for workouts saved without one
let onDate: (date: string) => string | null | undefined = () => undefined;
/** Set by the store (browser) or the tools (server) from the logbook. Null: no plan. */
export function setActivePlan(
	plan: StoredPlan | null,
	all: StoredPlan[] = [],
	planOn?: (date: string) => string | null | undefined,
) {
	active = plan;
	known = all;
	if (planOn) onDate = planOn;
}
export const activePlan = () => active;

/** What stands for the plan while there is none. */
export const NO_PLAN = "No plan";
/** A plan's name without the "(v2) (2)" suffixes a copy may carry. */
export const cleanName = (name: string) =>
	name.replace(/(?:\s*\((?:v\d+|\d+)\))+\s*$/, "");
/**
 * How a plan is named wherever two may share a name: "Name, version 2" and, seen from another
 * conversation, "(another conversation)".
 */
export function planLabel(
	p?: { name: string; version?: number; threadId?: string } | null,
	fromThread?: string,
) {
	if (!p) return NO_PLAN;
	// a version carried in the name ("(v2)") is kept, as a version
	const version = p.version ?? Number(/\(v(\d+)\)/.exec(p.name)?.[1] ?? 0);
	return `${cleanName(p.name)}${version ? `, version ${version}` : ""}${fromThread && p.threadId && p.threadId !== fromThread ? " (another conversation)" : ""}`;
}
export const planName = () => planLabel(active);
export const days = (): PlanDay[] => active?.days ?? [];
export const exercises = (): PlanExercise[] =>
	days().flatMap((d) => d.exercises);
// the plan in use, then the older ones
const allDays = () => [
	...days(),
	...known.filter((p) => p !== active).flatMap((p) => p.days),
];
/** The exercise of a plan slot: the plan in use first, then older plans. */
export const byKey = (key: string) =>
	exercises().find((e) => e.key === key) ??
	allDays()
		.flatMap((d) => d.exercises)
		.find((e) => e.key === key);

/** "Assisted Pull-Up": its weight is what is taken off the body. */
export const isAssisted = (name: string) => /^assisted\b/i.test(name);

/**
 * The exercise as actually done in a plan slot: the main one, or its alternative with its own
 * progression (a pull-up's lat pulldown is loaded like a machine, not like bodyweight).
 */
export function planFor(
	key: string,
	name?: string,
	/** the day the workout was logged under: its own version of the slot wins */
	day?: PlanDay,
): PlanExercise | undefined {
	const ex = day?.exercises.find((e) => e.key === key) ?? byKey(key);
	if (!ex || !name || name === ex.name) return ex;
	// lifted like the main one: the harder variant, and any other when there is nothing to load
	const alike = name === ex.harder || ex.step === 0;
	const alt: PlanExercise["alt"] = name === ex.alt.name ? ex.alt : { name };
	const progression =
		alt.progression ??
		(isAssisted(name)
			? "bodyweight"
			: ex.progression === "bodyweight" && !alike
				? "double"
				: ex.progression);
	return {
		...ex,
		name,
		harder: undefined,
		progression,
		step:
			alt.step ??
			(progression !== ex.progression || (isAssisted(name) && !ex.step)
				? snapKg(2.5)
				: ex.step),
		cue: `Stands in for ${ex.name}: same sets, reps and effort.`,
		main: ex.name,
		// what was said of the main exercise says nothing of this one
		why: undefined,
	};
}
export const dayById = (id: string) => allDays().find((d) => d.id === id);
/**
 * The day a workout was logged under: its own plan when it recorded one, else, among every plan's
 * day with that id, the one whose exercises match what was logged best (day ids repeat across plans).
 */
export function dayOfWorkout(w: {
	dayId: string;
	date?: string;
	planId?: string | null;
	entries: { key: string; name: string }[];
}): PlanDay | undefined {
	const all: { id: string | null; days: PlanDay[] }[] = [
		{ id: active?.id ?? null, days: days() },
		...known
			.filter((p) => p !== active)
			.map((p) => ({ id: p.id, days: p.days })),
	];
	// a tie goes to the plan in use on the workout's date, then to the plan in use now
	const then = w.planId === undefined && w.date ? onDate(w.date) : undefined;
	const plans =
		then === undefined
			? all
			: [
					...all.filter((p) => p.id === then),
					...all.filter((p) => p.id !== then),
				];
	if (w.planId !== undefined) {
		const own = plans
			.find((p) => p.id === w.planId)
			?.days.find((d) => d.id === w.dayId);
		if (own) return own;
	}
	let best: PlanDay | undefined;
	let score = -1;
	for (const p of plans)
		for (const d of p.days) {
			if (d.id !== w.dayId) continue;
			const s = w.entries.filter((e) =>
				d.exercises.some(
					(x) => x.key === e.key || x.name === e.name || x.alt.name === e.name,
				),
			).length;
			if (s > score) {
				best = d;
				score = s;
			}
		}
	return best;
}

/** Exercise names of the plans other than the one in use. */
export const namesBefore = () =>
	new Set(
		known
			.filter((p) => p !== active)
			.flatMap((p) => p.days)
			.flatMap((d) => d.exercises.flatMap((e) => [e.name, e.alt.name])),
	);
/** A day as it was in the plans used before the one in use (for a workout logged before the switch). */
export const dayBefore = (id: string) =>
	known
		.filter((p) => p !== active)
		.flatMap((p) => p.days)
		.find((d) => d.id === id);

/** Planned hard sets per muscle per week (every day of the plan). */
export function plannedSets(list = days()) {
	const out: Partial<Record<Muscle, number>> = {};
	for (const d of list)
		for (const e of d.exercises)
			for (const m of e.muscles) out[m] = (out[m] ?? 0) + e.sets;
	return out as Record<Muscle, number>;
}

/** How often a lighter week comes back, when the plan says so. */
export const deloadEveryWeeks = () => active?.deloadEveryWeeks ?? null;
/** What a lighter week of the plan takes off: sets, and weight (the percent that stays). */
export const lighterWeek = (p: Partial<StoredPlan> | null = active) => ({
	setsLess: p?.deloadSetsLess ?? 0,
	load: p?.deloadLoad ?? 80,
});
/** The same in words: "80 % of the usual weight, 1 set less on each exercise". */
export function lighterWeekText(p: Partial<StoredPlan> | null = active) {
	const { setsLess, load } = lighterWeek(p);
	return (
		[
			load < 100 ? `${load} % of the usual weight` : "",
			setsLess
				? `${setsLess} set${setsLess === 1 ? "" : "s"} less on each exercise`
				: "",
		]
			.filter(Boolean)
			.join(", ") || "the usual weights and sets"
	);
}
/** What a plan asks besides its days: every version of a plan keeps it. */
export const planSettings = (p: Partial<StoredPlan> | null | undefined) => ({
	deloadEveryWeeks: p?.deloadEveryWeeks,
	firstDeload: p?.firstDeload,
	deloadSetsLess: p?.deloadSetsLess,
	deloadLoad: p?.deloadLoad,
	stallAfter: p?.stallAfter,
	stallSwap: p?.stallSwap,
	goal: p?.goal,
	priority: p?.priority,
});
/** Its lighter weeks and its stalled lifts, in a sentence each. */
export const settingsText = (p: Partial<StoredPlan> | null | undefined) =>
	[
		p?.deloadEveryWeeks
			? `Deload every ${p.deloadEveryWeeks} weeks (${lighterWeekText(p)}).`
			: "No deload planned.",
		p?.stallAfter
			? `A lift is stalled after ${p.stallAfter} sessions without a better one${p.stallSwap ? ", then switched for its alternative" : ""}.`
			: "",
	]
		.filter(Boolean)
		.join(" ");
/** When the plan calls a lift stalled, and what it then offers. After 0: never. */
export const stallRule = () => ({
	after: active?.stallAfter ?? 0,
	swap: active?.stallSwap ?? false,
});
/** The rules of the plan in use. */
export const rules = (): PlanRule[] => active?.rules ?? [];
