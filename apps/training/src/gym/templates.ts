// Starting points: two ordinary weeks, for a person who has no plan yet. Common practice, signed by nobody,
// and said to be so on the screen and in the rules of the plan. The days, the equipment and the length of
// a session come from the person's answers. Once one is used it is a plan like any other: changed
// with the assistant, or replaced by the plan the person builds.

import { toKg, unit } from "./measure";
import type { Muscle, PlanDay, PlanExercise, StoredPlan } from "./program";

export type Equipment = "gym" | "dumbbells" | "bar" | "none";
export type StartAnswers = {
	daysPerWeek: number | null;
	equipment: Equipment;
	/** minutes a session may last */
	minutes: number | null;
	/** what they refuse to do, in their words */
	excluded: string[];
};

/** One movement of the week, done with what there is. */
type Movement = {
	muscles: Muscle[];
	/** the exercise, then what replaces it when it cannot be done, the nearest first */
	gym: string[];
	dumbbells: string[];
	none: string[];
	/** with a bar to hang from, when it changes something */
	bar?: string[];
	cue: string;
};

/** Counted in seconds. */
const HOLDS = ["Plank", "Side Plank", "Hollow Hold", "Dead Bug Hold"];

const MOVEMENTS = {
	squat: {
		muscles: ["quads", "glutes"],
		gym: ["Back Squat", "Leg Press", "Leg Extension"],
		dumbbells: [
			"Goblet Squat",
			"Dumbbell Split Squat",
			"Dumbbell Step-Up",
			"Step-Down",
		],
		none: ["Split Squat", "Bodyweight Squat", "Step-Up", "Step-Down"],
		cue: "Feet flat, as deep as you can with your back still.",
	},
	legs: {
		muscles: ["quads"],
		gym: ["Leg Press", "Goblet Squat", "Leg Extension"],
		dumbbells: ["Dumbbell Step-Up", "Dumbbell Split Squat", "Step-Down"],
		none: ["Step-Up", "Split Squat", "Step-Down"],
		cue: "Lower under control, push through the whole foot.",
	},
	hinge: {
		muscles: ["hamstrings", "glutes"],
		gym: ["Romanian Deadlift", "Back Extension", "Glute Bridge"],
		dumbbells: [
			"Dumbbell Romanian Deadlift",
			"Single-Leg Deadlift",
			"Dumbbell Glute Bridge",
		],
		none: ["Single-Leg Deadlift", "Glute Bridge", "Sliding Leg Curl"],
		cue: "Push the hips back, the weight close to the legs.",
	},
	curlLeg: {
		muscles: ["hamstrings"],
		gym: ["Leg Curl", "Glute Bridge", "Back Extension"],
		dumbbells: [
			"Dumbbell Glute Bridge",
			"Sliding Leg Curl",
			"Single-Leg Deadlift",
		],
		none: ["Sliding Leg Curl", "Glute Bridge", "Single-Leg Deadlift"],
		cue: "Pause a second where it is hardest.",
	},
	press: {
		muscles: ["chest", "triceps"],
		gym: ["Barbell Bench Press", "Machine Chest Press", "Cable Fly"],
		dumbbells: ["Dumbbell Floor Press", "Push-Up", "Dumbbell Fly"],
		none: ["Push-Up", "Incline Push-Up", "Chair Dip"],
		cue: "Shoulder blades back and still, elbows not flared out.",
	},
	incline: {
		muscles: ["chest", "shoulders"],
		gym: ["Incline Dumbbell Press", "Incline Machine Press", "Cable Fly"],
		dumbbells: ["Push-Up", "Dumbbell Floor Press", "Dumbbell Fly"],
		none: ["Feet-Up Push-Up", "Push-Up", "Chair Dip"],
		cue: "All the way down, no bounce.",
	},
	overhead: {
		muscles: ["shoulders", "triceps"],
		gym: [
			"Seated Dumbbell Shoulder Press",
			"Machine Shoulder Press",
			"Dumbbell Front Raise",
		],
		dumbbells: [
			"Dumbbell Shoulder Press",
			"Pike Push-Up",
			"Dumbbell Front Raise",
		],
		none: ["Pike Push-Up", "Push-Up", "Bottle Lateral Raise"],
		cue: "Ribs down, press up and slightly back.",
	},
	row: {
		muscles: ["back", "biceps"],
		gym: ["Seated Cable Row", "One-Arm Dumbbell Row", "Lat Pulldown"],
		dumbbells: [
			"One-Arm Dumbbell Row",
			"Dumbbell Bent-Over Row",
			"Dumbbell Pullover",
		],
		none: ["Table Row", "Towel Row", "Prone Y Raise"],
		bar: ["Table Row", "Chin-Up", "Prone Y Raise"],
		cue: "Pull with the elbow, let the shoulder go forward at the end.",
	},
	pull: {
		muscles: ["back", "biceps"],
		gym: ["Lat Pulldown", "Assisted Pull-Up", "One-Arm Dumbbell Row"],
		dumbbells: [
			"Dumbbell Pullover",
			"One-Arm Dumbbell Row",
			"Dumbbell Bent-Over Row",
		],
		none: ["Towel Row", "Prone Y Raise", "Table Row"],
		bar: ["Pull-Up", "Chin-Up", "Table Row"],
		cue: "Start from straight arms, chest up.",
	},
	side: {
		muscles: ["shoulders"],
		gym: ["Dumbbell Lateral Raise", "Cable Lateral Raise", "Face Pull"],
		dumbbells: [
			"Dumbbell Lateral Raise",
			"Dumbbell Front Raise",
			"Pike Push-Up",
		],
		none: ["Bottle Lateral Raise", "Prone Y Raise", "Pike Push-Up"],
		cue: "Light, no swing.",
	},
	biceps: {
		muscles: ["biceps"],
		gym: ["Dumbbell Curl", "Cable Curl", "Hammer Curl"],
		dumbbells: ["Dumbbell Curl", "Hammer Curl", "One-Arm Dumbbell Row"],
		none: ["Towel Curl", "Towel Row", "Table Row"],
		bar: ["Chin-Up", "Towel Curl", "Towel Row"],
		cue: "Elbows still, lower slowly.",
	},
	triceps: {
		muscles: ["triceps"],
		gym: ["Cable Pushdown", "Overhead Dumbbell Extension", "Bench Dip"],
		dumbbells: [
			"Overhead Dumbbell Extension",
			"Bench Dip",
			"Close-Hands Push-Up",
		],
		none: ["Chair Dip", "Close-Hands Push-Up", "Push-Up"],
		cue: "Elbows still, all the way straight.",
	},
	calves: {
		muscles: ["calves"],
		gym: ["Standing Calf Raise", "Seated Calf Raise", "Leg Press Calf Raise"],
		dumbbells: ["Dumbbell Calf Raise", "Single-Leg Calf Raise"],
		none: ["Single-Leg Calf Raise", "Calf Raise"],
		cue: "Stretch at the bottom, pause at the top.",
	},
	core: {
		muscles: ["abs"],
		gym: HOLDS,
		dumbbells: HOLDS,
		none: HOLDS,
		cue: "One straight line, keep breathing.",
	},
} satisfies Record<string, Movement>;
type MovementId = keyof typeof MOVEMENTS;

/** Done with the body, and the harder variant that follows when there is one. */
const BODY: Record<string, string | undefined> = {
	"Split Squat": "Rear-Foot-Up Split Squat",
	"Bodyweight Squat": "Split Squat",
	"Step-Up": "High Step-Up",
	"Step-Down": "High Step-Down",
	"Single-Leg Deadlift": undefined,
	"Glute Bridge": "Single-Leg Glute Bridge",
	"Back Extension": undefined,
	"Sliding Leg Curl": "Single-Leg Sliding Curl",
	"Push-Up": "Feet-Up Push-Up",
	"Incline Push-Up": "Push-Up",
	"Feet-Up Push-Up": "One-Side Push-Up",
	"Pike Push-Up": "Feet-Up Pike Push-Up",
	"Close-Hands Push-Up": "Feet-Up Push-Up",
	"Chair Dip": "Feet-Up Dip",
	"Bench Dip": "Feet-Up Dip",
	"Table Row": "Feet-Up Table Row",
	"Towel Row": "Table Row",
	"Prone Y Raise": undefined,
	"Pull-Up": undefined,
	"Chin-Up": "Pull-Up",
	"Assisted Pull-Up": undefined,
	"Towel Curl": undefined,
	"Single-Leg Calf Raise": undefined,
	"Calf Raise": "Single-Leg Calf Raise",
	"Bottle Lateral Raise": undefined,
};
/** Of those, the ones that take a weight in the hands, on the hips or on a machine. */
const LOADABLE =
	/^(Step-Up|Single-Leg Deadlift|Glute Bridge|Back Extension|Assisted Pull-Up|Single-Leg Calf Raise)$/;
/** Every set reached this many: the harder variant is worth more than more repetitions. */
const BODY_TOP = 20;

/** [the movement, sets, the bottom and the top of the range] */
type Slot = [MovementId, number, number, number];
type Day = { name: string; weekday: number; focus: string; slots: Slot[] };

/** One session a week holds one of everything big. */
const ONE_DAY: Day[] = [
	{
		name: "Full body",
		weekday: 6,
		focus: "Legs, chest, back, shoulders",
		slots: [
			["squat", 3, 8, 12],
			["press", 3, 8, 12],
			["row", 3, 8, 12],
			["hinge", 3, 8, 12],
			["overhead", 2, 8, 12],
			["core", 2, 30, 60],
		],
	},
];

const FULL_BODY: Day[] = [
	{
		name: "Full body A",
		weekday: 1,
		focus: "Legs, chest, back",
		slots: [
			["squat", 3, 6, 10],
			["press", 3, 6, 10],
			["row", 3, 8, 12],
			["curlLeg", 2, 10, 15],
			["side", 2, 12, 20],
			["core", 2, 30, 60],
		],
	},
	{
		name: "Full body B",
		weekday: 4,
		focus: "Hamstrings, shoulders, back",
		slots: [
			["hinge", 3, 8, 12],
			["overhead", 3, 8, 12],
			["pull", 3, 8, 12],
			["legs", 2, 10, 15],
			["biceps", 2, 10, 15],
			["calves", 2, 10, 20],
		],
	},
	{
		name: "Full body C",
		weekday: 6,
		focus: "Quads, chest, back",
		slots: [
			["legs", 3, 10, 15],
			["incline", 3, 8, 12],
			["row", 3, 10, 15],
			["curlLeg", 2, 10, 15],
			["triceps", 2, 10, 15],
			["core", 2, 30, 60],
		],
	},
];

const UPPER_LOWER: Day[] = [
	{
		name: "Upper A",
		weekday: 1,
		focus: "Chest and back first",
		slots: [
			["press", 3, 6, 10],
			["row", 3, 6, 10],
			["overhead", 2, 8, 12],
			["pull", 2, 8, 12],
			["side", 2, 12, 20],
			["biceps", 2, 10, 15],
		],
	},
	{
		name: "Lower A",
		weekday: 2,
		focus: "Quads first",
		slots: [
			["squat", 3, 6, 10],
			["hinge", 2, 8, 12],
			["legs", 2, 10, 15],
			["calves", 3, 10, 20],
			["core", 2, 30, 60],
		],
	},
	{
		name: "Upper B",
		weekday: 4,
		focus: "Back and chest first",
		slots: [
			["pull", 3, 6, 10],
			["incline", 3, 8, 12],
			["row", 2, 10, 15],
			["overhead", 2, 10, 15],
			["triceps", 2, 10, 15],
			["biceps", 2, 10, 15],
		],
	},
	{
		name: "Lower B",
		weekday: 5,
		focus: "Hamstrings first",
		slots: [
			["hinge", 3, 6, 10],
			["legs", 3, 10, 15],
			["curlLeg", 2, 10, 15],
			["calves", 3, 10, 20],
			["core", 2, 30, 60],
		],
	},
];

/** From how many sets in a row a short session is over. */
const SETS_SHORT = 11;
const SHORT_MINUTES = 45;

const slug = (s: string) =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");

const optionsOf = (id: MovementId, equipment: Equipment): string[] => {
	const m: Movement = MOVEMENTS[id];
	return equipment === "bar" ? (m.bar ?? m.none) : m[equipment];
};

/** How one exercise goes up: in seconds, in weight, or in repetitions and then a harder variant. */
function growth(
	name: string,
	equipment: Equipment,
	allowed: (name: string) => boolean,
): Pick<PlanExercise, "progression" | "step" | "harder"> {
	if (HOLDS.includes(name)) return { progression: "time", step: 0 };
	// a pair of dumbbells goes up by one notch, a bar by a small plate on each side
	const step = toKg(
		unit() === "lb" ? 5 : /dumbbell|goblet|hammer/i.test(name) ? 2 : 2.5,
	);
	if (!Object.hasOwn(BODY, name)) return { progression: "double", step };
	const weights = equipment === "gym" || equipment === "dumbbells";
	if (weights && LOADABLE.test(name))
		return { progression: "bodyweight", step };
	const harder = BODY[name];
	return {
		progression: "bodyweight",
		step: 0,
		...(harder && allowed(harder) ? { harder } : {}),
	};
}

function exerciseOf(
	[id, sets, repMin, repMax]: Slot,
	[name, alt]: [string, string],
	day: string,
	equipment: Equipment,
	allowed: (name: string) => boolean,
): PlanExercise {
	const m: Movement = MOVEMENTS[id];
	const heavy = repMin < 8;
	const hold = HOLDS.includes(name);
	const own = growth(name, equipment, allowed);
	const other = growth(alt, equipment, allowed);
	return {
		key: `${slug(day)}-${slug(name)}`,
		name,
		muscles: m.muscles,
		sets,
		repMin,
		repMax: own.step || hold ? repMax : BODY_TOP,
		unit: hold ? "secs" : undefined,
		effort: heavy
			? "Stop 2 reps before failure"
			: "Stop 1 or 2 reps before failure",
		rir: 2,
		rest: heavy ? [120, 180] : hold ? [60, 60] : [60, 120],
		...own,
		cue: m.cue,
		alt: { name: alt, progression: other.progression, step: other.step },
	};
}

// ---- what they refuse ----

const STEPS = /\b(pull|push|chin|step|sit)[- ]?up(s?)\b/g;
/** Other names of the same exercises. */
const SAYS: [RegExp, string][] = [
	[/\b(?:overhead|military|strict) press(es)?\b/g, "shoulder press"],
	[/\b(?:side|lat) raise(s?)\b/g, "lateral raise"],
	[/\blunges?\b/g, "split squat"],
	[/\brdls?\b/g, "romanian deadlift"],
	[/\bhip thrusts?\b/g, "glute bridge"],
	[/^bench(?:ing)?$/g, "bench press"],
];
/** What an exercise is done with, when its name does not say it. */
const WITH: Record<string, string> = {
	"Back Squat": "barbell",
	"Romanian Deadlift": "barbell",
	"Goblet Squat": "dumbbell",
	"Hammer Curl": "dumbbell",
	"Lat Pulldown": "cable",
	"Face Pull": "cable",
	"Leg Press": "machine",
	"Leg Extension": "machine",
	"Leg Curl": "machine",
};

/** "Squats", "squatting" and "Squat" are one word; "press" keeps its end. */
function stem(word: string) {
	let w = word;
	if (w.length > 5 && w.endsWith("ing"))
		w = w.slice(0, -3).replace(/([^aeiouls])\1$/, "$1");
	else if (/(?:ch|sh|ss|x)es$/.test(w)) w = w.slice(0, -2);
	else if (/[^s]s$/.test(w)) w = w.slice(0, -1);
	return w.replace(/e$/, "");
}
const stems = (text: string) => {
	let t = text.toLowerCase().trim();
	for (const [from, to] of SAYS) t = t.replace(from, to);
	return (
		t
			.replace(STEPS, "$1up$2")
			.match(/[\p{L}\p{N}]+/gu)
			?.map(stem) ?? []
	);
};
const inName = (name: string) => new Set(stems(`${name} ${WITH[name] ?? ""}`));

const NAMES = [
	...new Set(
		Object.values(MOVEMENTS)
			.flatMap((m: Movement) => [
				...m.gym,
				...m.dumbbells,
				...m.none,
				...(m.bar ?? []),
			])
			.concat(Object.values(BODY).filter((x) => x !== undefined)),
	),
];
const WORDS = new Set(NAMES.flatMap((n) => [...inName(n)]));
/** The words that name a movement or a tool. "Back" and "shoulder" alone name a place that hurts. */
const TELLING = new Set([
	...NAMES.map((n) => stems(n).at(-1) ?? ""),
	...["barbell", "cable", "dumbbell", "machine"].map(stem),
]);

/** What a refusal leaves out: the exercises that have all its words. Empty when it names none. */
function refused(item: string): (name: string) => boolean {
	const asked = stems(item).filter((w) => WORDS.has(w));
	if (!asked.some((w) => TELLING.has(w))) return () => false;
	return (name) => {
		const has = inName(name);
		return asked.every((w) => has.has(w));
	};
}

/** One refusal an item: "squats, lunges and dips" is three. */
const itemsOf = (excluded: string[]) =>
	excluded
		.flatMap((x) => x.split(/[,;\n/&]|\b(?:and|or)\b/i))
		.map((x) => x.replace(/^\s*(?:no|not|never)\s+/i, "").trim())
		.filter(Boolean);

/** What they refuse that names no exercise of the starting points ("my left knee"): for them to look at. */
export const unknownRefusals = (excluded: string[]) =>
	itemsOf(excluded).filter((x) => !NAMES.some(refused(x)));

/** The exercises of a plan that they refuse, by name. */
export function refusedIn(names: string[], excluded: string[]) {
	const rules = itemsOf(excluded).map(refused);
	return [...new Set(names)].filter((n) => rules.some((no) => no(n)));
}

/** The slots a short session has time for: the first ones, which are the big movements. */
function fitting(slots: Slot[], minutes: number | null) {
	if (minutes === null || minutes >= SHORT_MINUTES) return slots;
	let sets = 0;
	return slots.filter(([, n]) => {
		sets += n;
		return sets <= SETS_SHORT;
	});
}

export type StartingPlan = Omit<StoredPlan, "createdAt" | "updatedAt"> & {
	/** the one that fits the days they said they have */
	suggested: boolean;
	/** the exercises it would hold, had they not refused them */
	leftOut: string[];
};

/** A starting point as the logbook keeps it. */
export const asPlan = (
	{ suggested: _suggested, leftOut: _leftOut, ...plan }: StartingPlan,
	now: number,
): StoredPlan => ({ ...plan, createdAt: now, updatedAt: now });

export const isStartingPlan = (id: string) => id.startsWith("start-");

/** The starting points for this person, the one that fits their week first. */
export function startingPlans({
	daysPerWeek,
	equipment,
	minutes,
	excluded,
}: StartAnswers): StartingPlan[] {
	const weights = equipment === "gym" || equipment === "dumbbells";
	const no = new Set(refusedIn(NAMES, excluded));
	const allowed = (name: string) => !no.has(name);
	const build = (
		id: string,
		name: string,
		summary: string,
		days: (Day & { optional?: boolean })[],
	): Omit<StartingPlan, "suggested"> => {
		const leftOut = new Set<string>();
		const dayOf = (d: Day & { optional?: boolean }): PlanDay => {
			const taken = new Set<string>();
			const exercises = fitting(d.slots, minutes).flatMap((slot) => {
				const all = optionsOf(slot[0], equipment);
				for (const x of all.slice(0, 2)) if (!allowed(x)) leftOut.add(x);
				const left = all.filter(allowed);
				const main = left.find((x) => !taken.has(x));
				const alt = left.find((x) => x !== main);
				// nothing left for this movement: the day goes without it
				if (!main || !alt) return [];
				taken.add(main);
				return [exerciseOf(slot, [main, alt], d.name, equipment, allowed)];
			});
			return {
				id: `start-${slug(d.name)}`,
				name: d.name,
				short: d.name.replace("Full body ", "Full "),
				weekday: d.weekday,
				focus: d.focus,
				optional: d.optional,
				exercises,
			};
		};
		return {
			id: `start-${id}`,
			name,
			summary,
			days: days.map(dayOf).filter((d) => d.exercises.length),
			leftOut: [...leftOut],
			rules: [
				weights
					? {
							title: "When to add weight",
							body: "Every set reached the top of the range: add the smallest step next time, and build the reps back up.",
						}
					: {
							title: "When it gets easy",
							body: "Every set reached the top of the range: take a harder variant, or go slower, and build the reps back up.",
						},
				{
					title: "How hard",
					body: "End a set when you could do one or two more reps with the same form.",
				},
				{
					title: "Where this comes from",
					body: "Common practice, an ordinary starting point. Nobody signs it: change it, or make your own with your assistant.",
				},
			],
		};
	};
	const full =
		daysPerWeek === 1
			? build(
					"full-body",
					"Full body",
					"The whole body in one session a week.",
					ONE_DAY,
				)
			: build(
					"full-body",
					"Full body",
					`The whole body each time, ${daysPerWeek === 2 ? "twice" : daysPerWeek === 3 ? "three times" : "two or three times"} a week.`,
					daysPerWeek === 2
						? FULL_BODY.slice(0, 2)
						: daysPerWeek === 3
							? FULL_BODY.map((d, i) => ({ ...d, weekday: [1, 3, 5][i] }))
							: FULL_BODY.map((d, i) =>
									i === 2 ? { ...d, optional: true } : d,
								),
				);
	const split = build(
		"upper-lower",
		"Upper and lower",
		"Upper body twice, lower body twice, four days a week.",
		UPPER_LOWER,
	);
	const four = (daysPerWeek ?? 0) >= 4;
	return four
		? [
				{ ...split, suggested: true },
				{ ...full, suggested: false },
			]
		: [
				{ ...full, suggested: daysPerWeek !== null },
				{ ...split, suggested: false },
			];
}

/** The answers of module.json, as this file reads them. */
export function startAnswers(answers: Record<string, unknown>): StartAnswers {
	const n = (x: unknown) => (typeof x === "number" ? x : null);
	const e = answers.equipment;
	return {
		daysPerWeek: n(answers.daysPerWeek),
		equipment: e === "dumbbells" || e === "bar" || e === "none" ? e : "gym",
		minutes: n(answers.sessionMinutes),
		excluded: Array.isArray(answers.excluded)
			? answers.excluded.filter((x) => typeof x === "string")
			: [],
	};
}
