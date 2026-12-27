// The app tools: what the coach can read in the person's logbook, show as charts and cards, ask with
// tappable options, and propose as a new plan. They run on the logbook they are given (in the
// conversation, the copy on screen, synced or not). Each display tool returns the numbers it shows as text
// (for the model) and a UI block (for the person).
//
// What a plan rests on comes from the coach the person chose (coach.server.ts). With none, plans are made
// all the same, and nothing in them is said to come from anyone.

import { loggable } from "@lifewright/platform/http";
import { z } from "zod";

import {
	addDays,
	expectedSoFar,
	firstDeloadOf,
	fmtBody,
	fmtKg,
	fmtSet,
	fmtW,
	isStalled,
	moveDeload,
	plannedDaysBetween,
	prsIn,
	sessionsOf,
	strengthSignal,
	suggestFor,
	summaries,
	weeklySets,
	weekOffset,
	weekStart,
	weightRate,
	weightTrend,
	workoutForDay,
	workoutsInWeek,
	workSets,
} from "#/gym/logic";
import {
	bodyUnit,
	dayAt,
	fromKg,
	type Measure,
	toKg,
	unit,
} from "#/gym/measure";
import {
	activePlan,
	dayOfWorkout,
	GOAL_LABEL,
	MUSCLE_LABEL,
	type Muscle,
	NO_PLAN,
	namesBefore,
	type PlanDay,
	type PlanExercise,
	type PlanRule,
	type Progression,
	days as planDays,
	exercises as planExercises,
	planFor,
	planName,
	plannedSets,
	planSettings,
	type Ref,
	rules,
	settingsText,
	stallRule,
	type StoredPlan,
} from "#/gym/program";
import {
	emptyLogbook,
	isPlanShape,
	type Logbook,
	mergeLogbooks,
	type Workout,
} from "#/gym/types";
import type { PlanBlock, UiBlock } from "#/lib/genui";
import { restText, versionDiff, WD } from "#/lib/plan-diff";
import { isTime, youtubeId } from "#/lib/youtube";

import { type Coach, labelOf, type Said } from "./coach.server";
import { withBook } from "./person.server";
import { type AppOutcome, type LogTool, tool } from "./tool";

const MUSCLES = Object.keys(MUSCLE_LABEL) as [Muscle, ...Muscle[]];
const DAY = [
	"Sunday",
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday",
];
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const pct = (x: number) => `${x > 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;
const r1 = (x: number) => Math.round(x * 10) / 10;

/** A logbook from the request body, or an empty one: never trust its shape. */
export function readBook(x: unknown): Logbook {
	if (!x || typeof x !== "object") return emptyLogbook();
	const b = x as Logbook;
	if (
		typeof b.workouts !== "object" ||
		typeof b.body !== "object" ||
		typeof b.settings !== "object"
	)
		return emptyLogbook();
	return mergeLogbooks(emptyLogbook(), b);
}

const finished = (b: Logbook) =>
	Object.values(b.workouts)
		.filter((w) => !w.deleted && w.endedAt)
		.sort((a, c) => a.startedAt - c.startedAt);

/** Every exercise name logged or planned, for fuzzy matching what the model asks for. */
function knownNames(b: Logbook) {
	const names = new Set<string>();
	for (const w of finished(b))
		for (const e of w.entries) if (workSets(e).length) names.add(e.name);
	for (const e of planExercises()) names.add(e.name);
	return [...names];
}
const norm = (s: string) =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, " ")
		.replace(/\b(\w+?)s\b/g, "$1")
		.trim();
// Names matched loosely in this request: the tool text says so, so the coach never presents one lift
// as another ("front squat" is not "squat").
let approx: string[] = [];
function matchName(b: Logbook, q: string) {
	const names = knownNames(b);
	const n = norm(q);
	const exact = names.find((x) => norm(x) === n);
	if (exact) return exact;
	const logged = (x: string) => sessionsOf(b, x).length;
	// the words asked for, in order, inside a longer name ("bench" -> "Bench Press")
	const contains = names
		.filter((x) => ` ${norm(x)} `.includes(` ${n} `))
		.sort((a, c) => logged(c) - logged(a));
	let found: string | null = contains[0] ?? null;
	if (!found) {
		const qt = new Set(n.split(" "));
		let best: { name: string; score: number } | null = null;
		for (const x of names) {
			const t = norm(x).split(" ");
			const score =
				t.filter((w) => qt.has(w)).length / Math.max(qt.size, t.length);
			if (score >= 0.67 && (!best || score > best.score))
				best = { name: x, score };
		}
		found = best?.name ?? null;
	}
	if (found)
		approx.push(
			`“${q}” read as “${found}”, the closest name in the log. Say so if it is not what they meant.`,
		);
	return found;
}
const approxNote = () => (approx.length ? `\nNOTE: ${approx.join(" ")}` : "");

function setsText(w: Workout) {
	const lines: string[] = [];
	for (const e of w.entries) {
		const sets = workSets(e);
		if (!sets.length) continue;
		const ex = planFor(e.key, e.name);
		lines.push(
			`  ${e.name}${e.swapped ? " (swapped in)" : ""}: ${sets.map((s) => `${fmtSet(s, ex)}${s.rir != null ? ` @${s.rir} RIR` : ""}`).join(", ")}${e.note ? ` [note: ${e.note}]` : ""}`,
		);
	}
	return lines;
}
/** "77.5 kg × 8": the unit on loaded sets, never on bodyweight or holds. */
const withUnit = (set: string) =>
	set.replace(/^(\d+(?:[.,]\d+)?) × /, `$1 ${unit()} × `);
const dayName = (w: Workout) => dayOfWorkout(w)?.name ?? w.dayId;
const minutes = (w: Workout) =>
	w.endedAt ? Math.round((w.endedAt - w.startedAt) / 60000) : null;

const slug = (s: string) =>
	s
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "")
		.slice(0, 60) || "exercise";

/** The source of a choice: its statement, and the token that cites it. */
const sourceText = (ref: Ref | undefined, coach: Coach | null) => {
	const s = ref && coach?.statement(ref.id);
	if (!s) return "";
	const now = coach?.today(s.id);
	return ` Source: ${s.id} ${s.token} ${ref.label}${now && s.replacedBy ? `. ${viewChanged(now)}` : ""}`;
};
/** A choice rests on words that the same voice has since replaced. */
const viewChanged = (now: Said) =>
	`THEIR VIEW CHANGED, it no longer backs this. What they say since (${now.date === "unknown" ? "no date" : now.date}): “${now.says.replace(/\s+/g, " ")}” (${now.id} ${now.token})`;
/** The same for a rule: said on its line of the plan. */
export const ruleText = (r: PlanRule, coach: Coach | null) =>
	`${r.title}: ${r.body}${sourceText(r.ref, coach)}`;
/** The choices of a plan that rest on replaced words, one line each. */
export const viewsChanged = (
	p: { days: PlanDay[]; rules?: PlanRule[] },
	coach: Coach | null,
) => {
	const lines = new Map<string, string>();
	for (const [name, ref] of [
		...p.days.flatMap((d) => d.exercises.map((e) => [e.name, e.why] as const)),
		...(p.rules ?? []).map((r) => [`Rule “${r.title}”`, r.ref] as const),
	]) {
		const now =
			ref && coach?.statement(ref.id)?.replacedBy && coach.today(ref.id);
		if (now) lines.set(name, `${name}: ${viewChanged(now)}.`);
	}
	return [...lines.values()];
};

export function planText(days: PlanDay[], coach: Coach | null) {
	return days
		.map(
			(d) =>
				`${DAY[d.weekday]} · ${d.name} (${d.focus})${d.optional ? ", optional" : ""}\n${d.exercises
					.map(
						(e) =>
							`  - ${e.name}: ${e.sets} sets × ${e.repMin}-${e.repMax}${e.unit === "secs" ? " s" : ""}, ${e.effort}, rest ${e.rest[0] / 60}-${e.rest[1] / 60} min, ${e.progression} progression (${e.step ? `step ${fmtKg(e.step)}` : e.progression === "time" ? "seconds" : `no weight to add${e.harder ? `, then ${e.harder}` : ""}`}), muscles ${e.muscles.join("/")}, alternative ${e.alt.name}. Cue: ${e.cue}${sourceText(e.why, coach)}`,
					)
					.join("\n")}`,
		)
		.join("\n");
}

/** The name of an exercise without a setup note in brackets. */
const bareName = (name: string) => name.replace(/\s*\([^)]*\)\s*/g, " ").trim();

// ---- building plans: one set of checks for a first proposal and for each revision ----

const SOURCE = z.object({
	statement: z
		.string()
		.min(3)
		.max(200)
		.describe("the id of a statement, as the knowledge tools give it"),
	label: z
		.string()
		.min(3)
		.max(100)
		.describe("what is said there, in a few words"),
});
/** What a lighter week takes off. */
const DELOAD = {
	sets_less: z
		.number()
		.int()
		.min(0)
		.max(3)
		.optional()
		.describe("sets taken off each exercise in a deload week (default 0)"),
	load_percent: z
		.number()
		.int()
		.min(40)
		.max(100)
		.optional()
		.describe("the part of the usual weight lifted in one (default 80)"),
};
/** When a lift is called stalled: never, unless the plan says it. */
const STALL = {
	stalled_after: z
		.number()
		.int()
		.min(2)
		.max(12)
		.optional()
		.describe(
			"sessions without a better one after which a lift is called stalled. Left out: never. Only when the person or their coach wants it",
		),
	stalled_switch: z
		.boolean()
		.optional()
		.describe("true: a stalled lift is then switched for its alternative"),
};
const EX_SPEC = z.object({
	name: z.string().min(2).max(60),
	muscles: z.array(z.enum(MUSCLES)).min(1).max(3),
	sets: z.number().int().min(1).max(6),
	rep_min: z.number().int().min(1).max(100),
	rep_max: z.number().int().min(1).max(120),
	unit: z.enum(["reps", "secs"]).optional(),
	effort: z
		.string()
		.min(2)
		.max(60)
		.describe('e.g. "1-2 RIR, last set to failure"'),
	rest_min: z.number().int().min(30).max(600).describe("seconds"),
	rest_max: z.number().int().min(30).max(600).describe("seconds"),
	progression: z.enum(["linear", "double", "bodyweight", "time"]),
	step: z
		.number()
		.min(0)
		.max(25)
		.describe(
			"smallest weight jump, in the person's own unit (kg or lb). 0 for a bodyweight exercise that nothing can be added to",
		),
	harder: z
		.string()
		.min(2)
		.max(60)
		.optional()
		.describe(
			"for a step of 0: the harder variant that comes once every set reached the top of the range",
		),
	rir: z
		.number()
		.int()
		.min(0)
		.max(6)
		.optional()
		.describe("the reps in reserve a set aims at, as one number"),
	rir_last: z
		.number()
		.int()
		.min(0)
		.max(6)
		.optional()
		.describe(
			"the same for the last set only, when it goes further than the others: 0 for a last set to failure",
		),
	cue: z.string().min(2).max(160),
	alternative: z.string().min(2).max(60),
	source: SOURCE.optional().describe(
		"Where the coach speaks of it. Left out: the app looks for what they said of this exercise. With no knowledge in the app: leave it out.",
	),
});
type ExSpec = z.infer<typeof EX_SPEC>;
// An exercise named in a revision: only what differs has to be said. The rest comes from the
// exercise it replaces, or from the same exercise elsewhere in the plan (fillExercise).
const EX_LOOSE = EX_SPEC.partial()
	.required({ name: true })
	.describe(
		"Only `name` is required. Anything left out is taken from the exercise it replaces (replace) or from the same exercise elsewhere in the plan (add), and its source from what the coach said of it. Give a field only to set it.",
	);
type ExLoose = z.infer<typeof EX_LOOSE>;
const DAY_SPEC = z.object({
	name: z.string().min(2).max(30),
	weekday: z
		.number()
		.int()
		.min(0)
		.max(6)
		.describe("0 = Sunday ... 6 = Saturday"),
	focus: z.string().min(2).max(40),
	optional: z
		.boolean()
		.optional()
		.describe("true: a bonus day, never missed and never owed"),
	exercises: z.array(EX_SPEC).min(1).max(10),
});
type DaySpec = z.infer<typeof DAY_SPEC>;
const RULE_SPEC = z.object({
	title: z.string().min(2).max(40),
	body: z.string().min(5).max(200),
	source: SOURCE.optional().describe(
		"the statement that says it. Left out when nobody the person follows said it: the rule is then plain practice, and says so",
	),
});
type RuleSpec = z.infer<typeof RULE_SPEC>;

const GENERIC = new Set([
	"machine",
	"cable",
	"dumbbell",
	"barbell",
	"seated",
	"standing",
	"with",
	"the",
	"and",
	"one",
	"arm",
	"single",
	"smith",
	"grip",
	"close",
	"wide",
	"neutral",
	"high",
	"low",
	"your",
	"every",
	"about",
	"each",
	"week",
	"sets",
	"reps",
]);
const words = (text: string, min: number) => {
	const all = bareName(text)
		.toLowerCase()
		.replace(/[^\p{L} ]+/gu, " ")
		.split(/\s+/)
		.filter((w) => w.length >= 3);
	const strong = all.filter((w) => w.length >= min && !GENERIC.has(w));
	// a name made only of common words ("Seated Cable Row") is still compared, on all of them
	return strong.length ? strong : all;
};

/**
 * What an exercise rests on: the statement given when it speaks of the exercise, else the best the app
 * finds. Null when nothing speaks of it. One that a plan already has stays when it was replaced since: the
 * plan says that their view changed, and only the person moves the choice.
 */
function sourceFor(
	coach: Coach,
	name: string,
	given?: Ref,
): { why: Ref; moved: boolean } | null {
	if (given && coach.speaksOf(given.id, name))
		return { why: given, moved: false };
	const best = coach.best(name);
	return best
		? { why: { id: best.id, label: labelOf(best) }, moved: true }
		: null;
}

type Build = {
	problems: string[];
	/** what the server corrected on its own, told to the model */
	fixed: string[];
	/** things the coach should look at (a day whose label no longer fits) */
	hints: string[];
	/** what a loosely given exercise took from the slot or from the plan */
	kept: string[];
	keys: Set<string>;
	tag: string;
	/** exercises of the plan in use and of the version being revised: same name keeps the same key */
	known: PlanExercise[];
	coach: Coach | null;
};

function buildExercise(e: ExSpec, b: Build): PlanExercise {
	if (e.rep_min > e.rep_max)
		b.problems.push(`${e.name}: rep_min above rep_max.`);
	if (e.rest_min > e.rest_max)
		b.problems.push(`${e.name}: rest_min above rest_max.`);
	if (/^(linear|double)$/.test(e.progression) && !(e.step > 0))
		b.problems.push(
			`${e.name}: step must be above 0 for ${e.progression} progression, or the weight target never goes up.`,
		);
	const twin = b.known.find(
		(x) => x.name.toLowerCase() === e.name.toLowerCase(),
	);
	let why: Ref | undefined;
	if (!b.coach) {
		if (e.source)
			b.fixed.push(
				`${e.name}: the app holds nobody's words, so its source was left out.`,
			);
	} else {
		// a source given now is what they say today; one the plan had is kept
		const now = e.source && b.coach.today(e.source.statement);
		const given = !e.source
			? twin?.why
			: now && now.id !== e.source.statement
				? { id: now.id, label: labelOf(now) }
				: { id: e.source.statement, label: e.source.label };
		if (e.source && !b.coach.statement(e.source.statement))
			b.problems.push(
				`${e.name}: “${e.source.statement}” is not a statement of the knowledge tools. Leave the source out, or give the id of one that speaks of it.`,
			);
		const found = sourceFor(b.coach, e.name, given);
		why = found?.why;
		if (e.source && found && found.why.id !== e.source.statement)
			b.fixed.push(
				`${e.name}: the statement you gave does not speak of it (or was replaced since), so the card uses ${found.why.id}.`,
			);
		if (!found) {
			b.hints.push(
				`${b.coach.name} said nothing about ${e.name} in what the app holds: it carries no source. Say so if you kept it, or take one they speak of (knowledge_exercise).`,
			);
		}
	}
	const prior = b.known.find(
		(x) => x.name.toLowerCase() === e.name.toLowerCase() && !b.keys.has(x.key),
	);
	let key = prior?.key ?? slug(e.name);
	while (b.keys.has(key)) key = `${key}-${b.tag}`;
	b.keys.add(key);
	return {
		key,
		name: e.name,
		muscles: e.muscles,
		sets: e.sets,
		repMin: e.rep_min,
		repMax: e.rep_max,
		unit: e.unit === "secs" ? "secs" : undefined,
		// "1-2 RIR" and "1–2 RIR" read as two styles: one dash everywhere
		effort: e.effort.replace(/(\d)\s*-\s*(\d)/g, "$1–$2"),
		rest: [e.rest_min, e.rest_max],
		progression: e.progression as Progression,
		rir: e.rir,
		...(e.rir_last === undefined ? {} : { rirLast: e.rir_last }),
		step: toKg(e.step),
		...(e.harder ? { harder: e.harder } : {}),
		cue: e.cue,
		alt: twin?.alt.name === e.alternative ? twin.alt : { name: e.alternative },
		why,
	};
}

/**
 * A loosely given exercise made complete: what was left out comes from `from` (the exercise it
 * replaces) or from the same exercise elsewhere in the plan. Null, with the reason in the problems,
 * when something is still missing. `filled` collects what the app chose, to be told to the person.
 */
function fillExercise(
	e: ExLoose,
	from: PlanExercise | undefined,
	b: Build,
	filled: string[],
): ExSpec | null {
	const same = (x: PlanExercise) =>
		x.name.toLowerCase() === e.name.toLowerCase();
	const twin = b.known.find(same);
	const like = from ?? twin;
	const missing: string[] = [];
	const need = <T>(key: string, given: T | undefined, taken: T | undefined) => {
		if (given !== undefined) return given;
		if (taken === undefined) missing.push(key);
		return taken;
	};
	const muscles = need("muscles", e.muscles, like?.muscles);
	const sets = need("sets", e.sets, like?.sets);
	const repMin = need("rep_min", e.rep_min, like?.repMin);
	const repMax = need("rep_max", e.rep_max, like?.repMax);
	const effort = need("effort", e.effort, like?.effort);
	const restMin = need("rest_min", e.rest_min, like?.rest[0]);
	const restMax = need("rest_max", e.rest_max, like?.rest[1]);
	// another exercise in a bodyweight slot is loaded like a machine (the rule of a swap in the app)
	const other = from && !same(from);
	const progression =
		e.progression ??
		(twin && !from
			? twin.progression
			: from
				? other && from.progression === "bodyweight"
					? (twin?.progression ?? "double")
					: from.progression
				: undefined);
	if (!progression) missing.push("progression");
	const kept =
		(progression === like?.progression ? like?.step : undefined) ?? twin?.step;
	const step =
		e.step ??
		(kept !== undefined ? fromKg(kept) : undefined) ??
		(progression === "time"
			? 0
			: progression
				? unit() === "lb"
					? 5
					: 2.5
				: undefined);
	const cue =
		e.cue ??
		twin?.cue ??
		(from
			? `Stands in for ${from.name}: same sets, reps and effort.`
			: undefined);
	if (cue === undefined) missing.push("cue");
	// the exercise it replaces is the natural fallback, unless the plan already had another
	const alternative =
		e.alternative ??
		twin?.alt.name ??
		(from
			? from.alt.name.toLowerCase() === e.name.toLowerCase()
				? from.name
				: from.alt.name
			: undefined);
	if (alternative === undefined) missing.push("alternative");
	if (
		missing.length ||
		muscles === undefined ||
		sets === undefined ||
		repMin === undefined ||
		repMax === undefined ||
		effort === undefined ||
		restMin === undefined ||
		restMax === undefined ||
		progression === undefined ||
		step === undefined ||
		cue === undefined ||
		alternative === undefined
	) {
		b.problems.push(
			`${e.name}: it is new to the plan, so give ${missing.join(", ")} (nothing to take ${missing.length === 1 ? "it" : "them"} from).`,
		);
		return null;
	}
	const took = [
		e.sets === undefined || e.rep_min === undefined || e.rep_max === undefined
			? `${sets} × ${repMin}–${repMax}`
			: null,
		e.effort === undefined ? effort : null,
		e.rest_min === undefined || e.rest_max === undefined
			? `rest ${restMin === restMax ? restMin : `${restMin}–${restMax}`} s`
			: null,
		e.progression === undefined ? `${progression} progression` : null,
		e.alternative === undefined ? `alternative ${alternative}` : null,
	].filter(Boolean);
	if (took.length && like)
		filled.push(
			`${e.name}: ${took.join(", ")} (kept from ${same(like) ? "the plan" : like.name})`,
		);
	return {
		name: e.name,
		muscles,
		sets,
		rep_min: repMin,
		rep_max: repMax,
		unit: e.unit ?? (like?.unit === "secs" ? "secs" : undefined),
		effort,
		rest_min: restMin,
		rest_max: restMax,
		progression,
		step,
		harder: e.harder ?? (step ? undefined : twin?.harder),
		rir: e.rir ?? (e.effort === undefined ? like?.rir : undefined),
		rir_last:
			e.rir_last ?? (e.effort === undefined ? like?.rirLast : undefined),
		cue,
		alternative,
		source: e.source,
	};
}

function buildDay(
	d: DaySpec,
	b: Build,
	current: PlanDay[],
	used: Set<string>,
): PlanDay {
	const same = current.find(
		(c) => c.name.toLowerCase() === d.name.toLowerCase() && !used.has(c.id),
	);
	const id = same?.id ?? `${slug(d.name)}-${b.tag}`;
	used.add(id);
	return {
		id,
		name: d.name,
		short: d.name,
		weekday: d.weekday,
		focus: d.focus,
		optional: d.optional || undefined,
		exercises: d.exercises.map((e) => buildExercise(e, b)),
	};
}

function buildRules(list: RuleSpec[], b: Build): PlanRule[] {
	const seen = new Map<string, string>();
	return list.map((r) => {
		const rule = { title: r.title, body: r.body };
		if (!r.source) return rule;
		if (!b.coach) {
			b.fixed.push(
				`Rule “${r.title}”: the app holds nobody's words, so its source was left out.`,
			);
			return rule;
		}
		const said = b.coach.today(r.source.statement);
		if (!said) {
			b.problems.push(
				`Rule “${r.title}”: “${r.source.statement}” is not a statement of the knowledge tools.`,
			);
			return rule;
		}
		const other = seen.get(said.id);
		if (other)
			b.problems.push(
				`Rules “${other}” and “${r.title}” cite the same statement: each rule needs the one that says it.`,
			);
		seen.set(said.id, r.title);
		if (said.id !== r.source.statement)
			b.fixed.push(
				`Rule “${r.title}”: its statement was replaced since, the card uses ${said.id}: “${said.says}”. Check that the rule still says that.`,
			);
		return { ...rule, ref: { id: said.id, label: r.source.label } };
	});
}

/** How an exercise's prescription differs, in the card's own units. */
function exDelta(a: PlanExercise, b: PlanExercise) {
	const out: string[] = [];
	if (a.sets !== b.sets) out.push(`${a.sets} → ${b.sets} sets`);
	if (a.repMin !== b.repMin || a.repMax !== b.repMax)
		out.push(`${a.repMin}–${a.repMax} → ${b.repMin}–${b.repMax} reps`);
	if (a.rest[0] !== b.rest[0] || a.rest[1] !== b.rest[1])
		out.push(`rest ${restText(a.rest)} → ${restText(b.rest)}`);
	// "1–2 RIR, last set to failure" and "1-2 RIR, then last set to failure" say the same thing
	const gist = (x: string) =>
		x.toLowerCase().replace(/\bthen\b|[^a-z0-9]+/g, "");
	if (gist(a.effort) !== gist(b.effort)) out.push(`effort “${b.effort}”`);
	if (a.progression !== b.progression)
		out.push(`${a.progression} → ${b.progression} progression`);
	if (a.step !== b.step) out.push(`step ${fmtW(a.step)} → ${fmtKg(b.step)}`);
	if ([...a.muscles].sort().join() !== [...b.muscles].sort().join())
		out.push(`muscles ${b.muscles.join("/")}`);
	if (a.alt.name !== b.alt.name) out.push(`alternative ${b.alt.name}`);
	if (a.cue !== b.cue && a.name === b.name) out.push("new cue");
	return out;
}

/** The name an exercise is compared by on choice cards ("Lat Pulldown (wide grip)" = "lat pulldown"). */
const pickKey = (name: string) =>
	bareName(name).toLowerCase().replace(/\s+/g, " ").trim();

/** A plan sent back by the browser (the last version proposed), checked enough to be edited. */
function readPlan(x: unknown): PlanBlock["plan"] | null {
	if (!x || typeof x !== "object") return null;
	// the same check as a plan from another copy: one wrong field and the version on screen is
	// not used (the coach proposes the plan again)
	if (!isPlanShape(x)) return null;
	const p = structuredClone(x as PlanBlock["plan"]);
	p.rules ??= [];
	return p;
}

/**
 * The logbook tools, shared by the conversation in the app (agent.server.ts) and the connector
 * (mcp.server.ts). `lastPlan`: the version proposed last (on screen in the conversation, the draft for
 * the connector).
 */
export function appTools({
	book,
	today,
	lastPlan,
	choices,
	coach,
	measure,
}: {
	book: Logbook;
	today: string;
	lastPlan?: unknown;
	choices?: unknown;
	coach: Coach | null;
	measure: Measure;
}): LogTool[] {
	const run = async (fn: () => AppOutcome): Promise<AppOutcome> => {
		withBook(book, measure);
		approx = [];
		try {
			const o = fn();
			return { ...o, text: o.text + approxNote() };
		} catch (err) {
			console.error("[app-tool]", loggable(err));
			// the error's own text stays in the server log: the person and the model get a plain reason
			return {
				text: "The tool could not read this data. If a plan was being changed, propose the plan again in full with propose_plan.",
				summary: "Failed",
				error: true,
			};
		}
	};
	// the version on screen; a successful plan call in this turn becomes the new one
	let last = readPlan(lastPlan);
	// exercises offered on a choice card and not picked: kept out of the plan unless asked for
	const excluded = new Set<string>();
	if (Array.isArray(choices)) {
		const picked = new Set<string>();
		for (const c of choices as { offered?: unknown; picked?: unknown }[]) {
			if (Array.isArray(c?.picked))
				for (const n of c.picked)
					if (typeof n === "string") picked.add(pickKey(n));
			if (Array.isArray(c?.offered))
				for (const n of c.offered)
					if (typeof n === "string") excluded.add(pickKey(n));
		}
		for (const n of picked) excluded.delete(n);
	}
	const newBuild = (): Build => {
		const id = `coach-${Date.now().toString(36)}`;
		return {
			problems: [],
			fixed: [],
			hints: [],
			kept: [],
			keys: new Set(),
			tag: id.slice(-4),
			known: [...planExercises()],
			coach,
		};
	};
	/** Validate, then put the plan on screen with what changed (against the plan in use and the last version). */
	const finish = (
		b: Build,
		p: Omit<StoredPlan, "id" | "createdAt" | "updatedAt">,
		requested?: string[],
		strictPicks = false,
	): AppOutcome => {
		// every moment is checked again, including ones carried over from an older version of the plan
		for (const d of p.days)
			for (const e of d.exercises) {
				e.muscles = e.muscles.filter((m) => Object.hasOwn(MUSCLE_LABEL, m));
				if (!e.muscles.length) b.problems.push(`${e.name}: no valid muscle.`);
				// a source carried over is kept up to date, never a reason to refuse. With nothing in the app to
				// check it against, it stays as it is
				if (!coach || !e.why) continue;
				const src = sourceFor(coach, e.name, e.why);
				if (src?.moved && !b.fixed.some((x) => x.startsWith(`${e.name}:`)))
					b.fixed.push(
						`${e.name}: its source is now ${src.why.id}, the one it had does not speak of it.`,
					);
				e.why = src?.why;
			}
		const changed = viewsChanged(p, coach);
		if (changed.length)
			b.hints.push(
				`${changed.join(" ")} Nothing was moved: tell the person, and change the plan only if they want to (to keep an exercise on what they say today, replace it with itself and give that source).`,
			);
		// a day label naming an exercise the day no longer has ("Incline press") is rewritten from its muscles
		const exerciseWords = new Set(
			[
				...p.days.flatMap((d) => d.exercises),
				...planExercises(),
				...(last?.days.flatMap((d) => d.exercises) ?? []),
				...Object.values(book.plans ?? {}).flatMap((x) =>
					x.days.flatMap((d) => d.exercises),
				),
			]
				.flatMap((e) => words(e.name, 4))
				.filter((w) => !MUSCLES.some((m) => m.startsWith(w.slice(0, 5)))),
		);
		for (const d of p.days) {
			const own = new Set(d.exercises.flatMap((e) => words(e.name, 4)));
			const stale = words(d.focus, 4).some(
				(w) => exerciseWords.has(w) && !own.has(w),
			);
			if (!stale) continue;
			const tally = new Map<Muscle, number>();
			for (const e of d.exercises)
				for (const m of e.muscles) tally.set(m, (tally.get(m) ?? 0) + e.sets);
			const was = d.focus;
			d.focus = [...tally]
				.sort((x, y) => y[1] - x[1])
				.slice(0, 3)
				.map(([m]) => MUSCLE_LABEL[m])
				.join(", ")
				.replace(/^./, (c) => c.toUpperCase());
			b.fixed.push(
				`${d.name}: its label “${was}” named an exercise it no longer has, so it now reads “${d.focus}”.`,
			);
		}
		// a rule that gives a muscle's sets or days a week must match the plan
		const setsOf = plannedSets(p.days);
		for (const r of p.rules ?? []) {
			// the check is recomputed each version, in its own field: the rule's words never change
			r.body = r.body.replace(/\s*\(This plan: [^)]*\)/g, "");
			const checks: string[] = [];
			for (const sentence of r.body.split(/(?<=[.;])\s+/)) {
				const named = MUSCLES.filter((m) =>
					new RegExp(`\\b${MUSCLE_LABEL[m].toLowerCase().slice(0, 5)}`).test(
						sentence.toLowerCase(),
					),
				);
				if (named.length !== 1) continue;
				const m = named[0];
				// a figure per session or per workout is not a weekly figure
				const sets = /per (session|workout|day)\b/i.test(sentence)
					? null
					: /\babout (\d+)\b|\b(\d+)\s*(?:hard\s*)?sets?\b/i.exec(sentence);
				const n = sets ? Number(sets[1] ?? sets[2]) : null;
				if (n != null && Math.abs(n - (setsOf[m] ?? 0)) > 2) {
					checks.push(
						`${MUSCLE_LABEL[m]} ${setsOf[m] ?? 0} sets a week, not about ${n}`,
					);
					b.hints.push(
						`Rule “${r.title}” says ${n} ${MUSCLE_LABEL[m].toLowerCase()} sets; the plan has ${setsOf[m] ?? 0}. Say so, or fix it with set_rules.`,
					);
				}
				const times =
					/\b(\d|two|three|four|five)\s+times a week\b/i.exec(sentence) ??
					/\bover (\d|two|three|four|five)\s+days\b/i.exec(sentence);
				if (times) {
					const want =
						Number(times[1]) ||
						["", "", "two", "three", "four", "five"].indexOf(
							times[1].toLowerCase(),
						);
					const daysWith = p.days.filter((d) =>
						d.exercises.some((e) => e.muscles.includes(m)),
					).length;
					if (want && want !== daysWith) {
						checks.push(
							`${MUSCLE_LABEL[m]} on ${daysWith} day${daysWith === 1 ? "" : "s"} a week, not ${want}`,
						);
						b.hints.push(
							`Rule “${r.title}” says ${m} ${want} times a week; the plan trains it on ${daysWith} days.`,
						);
					}
				}
			}
			r.check = checks.length ? `This plan: ${checks.join("; ")}.` : undefined;
		}
		for (const r of p.rules ?? [])
			if (coach && r.ref && !coach.statement(r.ref.id)) {
				r.ref = undefined;
				b.hints.push(
					`Rule “${r.title}” lost its source (the app no longer holds that statement): give it one with set_rules.`,
				);
			}
		const altBack = p.days
			.flatMap((d) => d.exercises)
			.filter((e) => excluded.has(pickKey(e.alt.name)))
			.map((e) => `${e.alt.name} (alternative to ${e.name})`);
		if (altBack.length)
			b.hints.push(
				`Alternatives they did not pick: ${altBack.join(", ")}. Prefer other alternatives, or say why these are the fallback.`,
			);
		if (strictPicks) {
			const back = p.days
				.flatMap((d) => d.exercises)
				.filter((e) => excluded.has(pickKey(e.name)));
			if (back.length)
				b.problems.push(
					`${back.map((e) => e.name).join(", ")} ${back.length === 1 ? "was" : "were"} offered on the choice card and not picked: leave ${back.length === 1 ? "it" : "them"} out, or ask the person first.`,
				);
		}
		// every version, first ones included: one day per weekday, at least one day
		const seen = new Map<number, string>();
		for (const d of p.days) {
			if (seen.has(d.weekday))
				b.problems.push(
					`${seen.get(d.weekday)} and ${d.name} are both on ${DAY[d.weekday]}: move the other day in the same call (one move_day each), or take a free weekday (${
						DAY.filter((_x, i) => !p.days.some((y) => y.weekday === i)).join(
							", ",
						) || "none left"
					}).`,
				);
			seen.set(d.weekday, d.name);
		}
		if (!p.days.length) b.problems.push("The plan would have no day left.");
		// the same check the logbook applies when the plan is saved: a plan shown here is a plan
		// that can be kept once approved
		if (!b.problems.length && !isPlanShape(p))
			b.problems.push(
				"The plan has a value out of range (sets 1 to 6, reps 1 to 120, rest 15 to 900 s, deload every 4 to 12 weeks, a lift stalled after 2 to 12 sessions).",
			);
		if (b.problems.length)
			return {
				text: `The plan was NOT shown. Fix these and call the tool again:\n- ${b.problems.join("\n- ")}`,
				summary: "Plan needs fixing",
				error: true,
			};
		const days = [...p.days].sort(
			(a, c) => weekOffset(a.weekday) - weekOffset(c.weekday),
		);
		const plan: Omit<StoredPlan, "createdAt" | "updatedAt"> = {
			...p,
			id: `coach-${Date.now().toString(36)}`,
			days,
		};
		const before = new Set(planExercises().map((e) => e.name));
		const after = new Set(days.flatMap((d) => d.exercises.map((e) => e.name)));
		const added = [...after].filter((n) => !before.has(n));
		const removed = [...before].filter((n) => !after.has(n));
		const oldSets = plannedSets();
		const newSets = plannedSets(days);
		const setMoves = (Object.keys({ ...oldSets, ...newSets }) as Muscle[])
			.filter((m) => (oldSets[m] ?? 0) !== (newSets[m] ?? 0))
			.map((m) => ({ muscle: m, from: oldSets[m] ?? 0, to: newSets[m] ?? 0 }));
		const changes: string[] = [];
		if (planDays().length !== days.length)
			changes.push(
				`${planDays().length} → ${days.length} training days a week`,
			);
		if (added.length) changes.push(`New: ${added.join(", ")}`);
		if (removed.length) changes.push(`Dropped: ${removed.join(", ")}`);
		if (setMoves.length)
			changes.push(
				`Sets a week: ${setMoves.map((x) => `${MUSCLE_LABEL[x.muscle]} ${x.from} → ${x.to}`).join(", ")}`,
			);
		const since = last ? versionDiff(last, plan) : { lines: [], wording: [] };
		const prio = new Set(p.priority ?? []);
		const prioLoss = setMoves
			.filter((x) => x.to < x.from && prio.has(x.muscle))
			.map((x) => `${MUSCLE_LABEL[x.muscle]} ${x.from} → ${x.to}`);
		const fewer = setMoves
			.filter((x) => x.to < x.from && !prio.has(x.muscle))
			.map((x) => `${MUSCLE_LABEL[x.muscle]} ${x.from} → ${x.to}`);
		const had = last;
		last = plan;
		return {
			text: `${prioLoss.length ? `PRIORITY MUSCLE LOSES SETS: ${prioLoss.join(", ")}. Say this first, in your opening sentence.\n` : ""}The plan is on screen with “Use this plan” and “Ask for changes”.${requested ? `\nApplied: ${requested.join("; ")}.` : ""}${had ? `\nChanged since the previous version (shown to the person): ${since.lines.join("; ") || "nothing"}${since.wording.length ? ` (also ${since.wording.join(", ")})` : ""}.` : ""}${b.kept.length ? `\nLeft out, so filled in by the app: ${b.kept.join("; ")}.` : ""}${b.fixed.length ? `\nCorrected by the app: ${b.fixed.join(" ")}` : ""}${b.hints.length ? `\nTo mention: ${b.hints.join(" ")}` : ""}${fewer.length ? `\nFewer weekly sets than the plan in use: ${fewer.join(", ")}. Name these in your sentence.` : ""}\nWeekly hard sets: ${(Object.keys(newSets) as Muscle[]).map((m) => `${MUSCLE_LABEL[m]} ${newSets[m]}`).join(", ")}. Stop now: end your turn with one short sentence.`,
			summary: `Plan “${plan.name}”`,
			ui: {
				kind: "plan",
				plan,
				changes,
				requested,
				diff: {
					days: [planDays().length, days.length],
					added,
					removed,
					sets: setMoves,
				},
				planned: newSets,
			},
		};
	};
	let askedThisTurn = false;
	const unknown = (q: string) => ({
		text: `No exercise matches “${q}” in the log or the plan. Known names: ${knownNames(book).join(", ") || "none yet"}.`,
		summary: `Nothing logged for “${q}”`,
	});

	return [
		tool(
			"get_plan",
			"The plan in use, in full: each day (weekday, name, focus) and each exercise with sets, rep range, effort, rest, progression rule, muscles, alternative and the source it rests on, when it has one. Also lists the other plans stored. Read it before proposing changes to the plan.",
			{},
			async () =>
				run(() => {
					const p = activePlan();
					const onScreen = last
						? `\n\nLAST VERSION PROPOSED IN THIS CONVERSATION (on screen, not in use yet; revise_plan edits this one):\n${last.name}${last.summary ? ` (${last.summary})` : ""}\n${settingsText(last)}\n${planText(last.days, coach)}\nRules: ${(last.rules ?? []).map((r) => ruleText(r, coach)).join(" | ")}`
						: "";
					const others = Object.values(book.plans ?? {}).filter(
						(x) => !x.deleted && x.id !== p?.id,
					);
					const stored = others.length
						? `\nOther stored plans: ${others.map((o) => o.name).join(", ")}`
						: "";
					if (!p)
						return {
							text: `NO PLAN IN USE. A workout is started from a day of the plan, so one comes first. It is made with the person (ask_questions when it is available, then propose_plan), or they start from a plain one on the Plan screen of the app.${stored}${onScreen}`,
							summary: NO_PLAN,
						};
					return {
						text: `PLAN IN USE: ${p.name}${p.summary ? ` (${p.summary})` : ""}\n${planDays().length} training days a week. ${settingsText(p)}\n${planText(planDays(), coach)}\nRules: ${
							rules()
								.map((r) => ruleText(r, coach))
								.join(" | ") || "none"
						}${stored}${onScreen}`,
						summary: p.name,
					};
				}),
		),
		tool(
			"query_log",
			"Read logged workouts in full (every set: weight × reps and reps in reserve, notes, duration), newest first. Filter by date range, by exercise (fuzzy name) or by plan day name. Use it for any question about what was actually done.",
			{
				since: DATE.optional(),
				until: DATE.optional(),
				exercise: z.string().min(2).optional(),
				day: z.string().min(2).optional(),
				limit: z.number().int().min(1).max(40).optional(),
			},
			async ({ since, until, exercise, day, limit }) =>
				run(() => {
					const all = finished(book).reverse();
					if (!all.length)
						return {
							text: "No finished workout in the log yet.",
							summary: "No workout logged yet",
						};
					const name = exercise ? matchName(book, exercise) : null;
					if (exercise && !name) return unknown(exercise);
					const rows = all.filter(
						(w) =>
							(!since || w.date >= since) &&
							(!until || w.date <= until) &&
							(!day || dayName(w).toLowerCase().includes(day.toLowerCase())) &&
							(!name ||
								w.entries.some((e) => e.name === name && workSets(e).length)),
					);
					const shown = rows.slice(0, limit ?? 12);
					const body = shown.map((w) => {
						const lines = setsText(w).filter(
							(l) => !name || l.startsWith(`  ${name}`),
						);
						return `${w.date} ${dayName(w)}${w.deload ? " (deload)" : ""}${minutes(w) ? `, ${minutes(w)} min` : ""}${w.note ? ` [note: ${w.note}]` : ""}\n${lines.join("\n")}`;
					});
					return {
						text: `${rows.length} workouts match (log from ${all.at(-1)?.date} to ${all[0].date}, ${all.length} in total). Newest ${shown.length}:\n${body.join("\n")}`,
						summary: `${rows.length} workout${rows.length === 1 ? "" : "s"}${name ? ` with ${name}` : ""}`,
					};
				}),
		),
		tool(
			"show_lift_progress",
			"Show the person a chart of one to three lifts over time, and get the numbers behind it: estimated 1RM per session (default), heaviest set, or volume (weight × reps). Includes best, change over 4 weeks, stall flag and the app’s target for next session. Use it whenever progress on a lift is the question.",
			{
				exercises: z.array(z.string().min(2)).min(1).max(3),
				metric: z.enum(["e1rm", "top_set", "volume"]).optional(),
				since: DATE.optional(),
			},
			async ({ exercises, metric = "e1rm", since }) =>
				run(() => {
					const sums = summaries(book);
					const series: Extract<UiBlock, { kind: "lift_chart" }>["series"] = [];
					const lines: string[] = [];
					const missing: string[] = [];
					for (const q of exercises) {
						const name = matchName(book, q);
						const sessions = name
							? sessionsOf(book, name).filter((s) => !since || s.date >= since)
							: [];
						if (!name || !sessions.length) {
							missing.push(q);
							continue;
						}
						const key =
							book.workouts[sessions.at(-1)?.workoutId ?? ""]?.entries.find(
								(e) => e.name === name,
							)?.key ?? "";
						const ex = planFor(key, name);
						const secs = ex?.unit === "secs";
						const points = sessions.map((s) => ({
							date: s.date,
							v: r1(
								metric === "volume"
									? secs
										? s.volume
										: fromKg(s.volume)
									: secs
										? metric === "top_set"
											? (s.top?.reps ?? 0)
											: (s.best ?? 0)
										: fromKg((metric === "top_set" ? s.top?.w : s.best) ?? 0),
							),
							label: s.top ? fmtSet(s.top, ex) : undefined,
						}));
						const sum = sums.find((x) => x.name === name);
						// with a start date, the change is read on the points shown, never on hidden ones
						const first = points.find((p) => p.v > 0);
						const lastP = points.at(-1);
						const change = since
							? first && lastP && first !== lastP
								? (lastP.v - first.v) / first.v
								: null
							: (sum?.change ?? null);
						const changeText = since
							? `Change since ${since}: ${change != null ? pct(change) : "one session only"}`
							: `Change over 4 weeks: ${change != null ? pct(change) : "not enough data"}`;
						const next = key ? suggestFor(book, key, name, {}) : null;
						const best = Math.max(...points.map((p) => p.v));
						series.push({
							name,
							points,
							best,
							change,
							changeSince: since && sessions[0] ? sessions[0].date : undefined,
							stalled: isStalled(sessionsOf(book, name)),
							last: sessions.at(-1)?.date ?? null,
							// "beat +7.5 × 8" already names the load: no weight in front of it
							next: next?.target
								? next.weight != null && !/^beat\b/i.test(next.target)
									? /^[+\d]/.test(next.target) &&
										/rep/.test(next.target) &&
										!/^\d+[–-]\d+ reps?$/.test(next.target)
										? `${fmtKg(next.weight)}, ${next.target}`
										: `${fmtKg(next.weight)} × ${next.target}`
									: next.target
								: undefined,
							bodyweight: ex?.progression === "bodyweight" || undefined,
						});
						lines.push(
							`${name}: ${sessions.length} sessions from ${sessions[0].date} to ${sessions.at(-1)?.date}. ${metric} per session: ${points.map((p) => `${p.date} ${p.v}${p.label ? ` (${p.label})` : ""}`).join("; ")}. Best ${best}. ${changeText}.${isStalled(sessionsOf(book, name)) ? ` STALLED: ${stallRule().after} sessions without beating the best before them.` : stallRule().after ? " Not stalled by the rule of the plan." : ""}${next?.reason ? ` Next session (app rule): ${next.weight != null ? `${fmtKg(next.weight)}, ` : ""}${next.target}. ${next.reason}` : ""}`,
						);
					}
					if (!series.length)
						return {
							text: `Nothing logged for ${missing.join(", ")}. Known names: ${knownNames(book).join(", ") || "none yet"}. Nothing was shown.`,
							summary: "No sessions to chart",
						};
					return {
						text: `Shown to the person as a chart.\n${lines.join("\n")}${missing.length ? `\nNot found: ${missing.join(", ")}.` : ""}\n(e1rm = estimated one-rep max with the Epley formula, the app's own calculation, nobody's words, in ${unit()}. Call a lift stalled only when it says STALLED above: the plan decides when, and this one ${stallRule().after ? `does after ${stallRule().after} sessions` : "has no such rule"}. The card shows every number: do not list them again.)`,
						summary: `Charted ${series.map((s) => s.name).join(", ")}`,
						ui: {
							kind: "lift_chart",
							title: series.length === 1 ? series[0].name : "Lift progress",
							metric,
							unit: unit(),
							series,
						},
					};
				}),
		),
		tool(
			"show_body_weight",
			"Show the body weight chart (each weigh-in and the 7-day average) and get the numbers: latest, average, weekly rate. No pace is judged: compare it with what the coach says, when the app holds it.",
			{ since: DATE.optional() },
			async ({ since }) =>
				run(() => {
					const t = weightTrend(book).filter((p) => !since || p.date >= since);
					if (!t.length)
						return {
							text: "No weigh-in logged yet. Nothing was shown.",
							summary: "No weigh-in yet",
						};
					const rate = weightRate(book);
					const goal = activePlan()?.goal;
					const verdict =
						rate == null
							? null
							: `${goal ? `Your plan’s goal is to ${GOAL_LABEL[goal]}: ` : ""}${rate.pct > 0.1 ? "weight going up" : rate.pct < -0.1 ? "weight going down" : "weight steady"}.`.replace(
									/^./,
									(c) => c.toUpperCase(),
								);
					const last = t.at(-1);
					return {
						text: `Shown to the person as a chart. ${t.length} weigh-ins from ${t[0].date} to ${last?.date}: ${t.map((p) => `${p.date} ${fmtBody(p.weight)} (avg ${r1(fromKg(p.avg, bodyUnit()))})`).join("; ")}. ${rate ? `Weekly rate: ${r1(fromKg(rate.perWeek, bodyUnit()))} ${bodyUnit()} (${rate.pct.toFixed(2)}% of body weight). ${verdict}` : "Not enough weigh-ins for a weekly rate (needs 8 days)."}`,
						summary: `${t.length} weigh-in${t.length === 1 ? "" : "s"}`,
						ui: {
							kind: "body_chart",
							title: "Body weight",
							unit: bodyUnit(),
							raw: t.map((p) => ({
								date: p.date,
								v: fromKg(p.weight, bodyUnit()),
							})),
							avg: t.map((p) => ({
								date: p.date,
								v: r1(fromKg(p.avg, bodyUnit())),
							})),
							rate: rate
								? {
										perWeek: r1(fromKg(rate.perWeek, bodyUnit())),
										pctPerWeek: Math.round(rate.pct * 100) / 100,
									}
								: null,
							verdict,
						},
					};
				}),
		),
		tool(
			"show_weekly_volume",
			"Show hard sets per muscle per week (the person's own week) against what the plan asks, and get the numbers. Default: the last 4 weeks including this one.",
			{ weeks: z.number().int().min(1).max(8).optional() },
			async ({ weeks = 4 }) =>
				run(() => {
					const start = weekStart(today);
					const list = Array.from({ length: weeks }, (_, i) =>
						addDays(start, -7 * (weeks - 1 - i)),
					);
					const data = list.map((s) => ({
						start: s,
						sets: weeklySets(book, s),
					}));
					const planned = plannedSets();
					if (!Object.keys(planned).length)
						return {
							text: "There is no plan in use, so there is nothing to count the sets against. Nothing was shown. query_log has what was done.",
							summary: NO_PLAN,
						};
					const muscles = (Object.keys(planned) as Muscle[]).sort(
						(a, c) => planned[c] - planned[a],
					);
					const end = addDays(start, 6);
					const daysLeft =
						Math.round((Date.parse(end) - Date.parse(today)) / 86400000) + 1;
					const counted = finished(book)
						.filter((w) => w.date >= start && w.date <= end)
						.map((w) => `${w.date} ${dayName(w)}`);
					// what the plan expects by today (the same pace mark as Progress)
					const due = expectedSoFar(book, start, today);
					// planned lifts with no logged set over these weeks: the first suspect for low volume
					// since the plan in use was chosen: a lift it did not have before cannot have been skipped
					// the last time the plan in use was chosen, from the history of choices
					const log = book.settings.planLog ?? [];
					const chosenMs =
						log.length &&
						log[log.length - 1].id === (book.settings.planId ?? null)
							? log[log.length - 1].at
							: undefined;
					const chosen = chosenMs ? dayAt(chosenMs) : null;
					// over the whole window; a lift new in a plan chosen inside it cannot have been
					// skipped before, so it is left out
					const since = list[0];
					const before = namesBefore();
					const isNew = (name: string) =>
						Boolean(activePlan()) &&
						Boolean(chosen && chosen > since) &&
						!before.has(name);
					// the plan's days still ahead this week, with what they hold: the coach quotes these
					const ahead = planDays()
						.map((d) => ({ d, date: addDays(start, weekOffset(d.weekday)) }))
						.filter((x) => x.date >= today && x.date <= end)
						// done this week by the same rule as Today (a day's session counts wherever it fell)
						.filter(
							(x) =>
								!workoutForDay(
									workoutsInWeek(book, start).filter((w) => w.endedAt),
									x.d,
								),
						)
						.map(
							(x) =>
								`${DAY[x.d.weekday]} ${x.d.name}: ${x.d.exercises.map((e) => `${e.name} ${e.sets} (${e.muscles.map((m) => MUSCLE_LABEL[m]).join("/")})`).join(", ")}`,
						);
					const neverLogged = planExercises()
						.filter(
							(e) =>
								!isNew(e.name) &&
								![e.name, e.alt.name].some((n) =>
									sessionsOf(book, n).some((x) => x.date >= since),
								),
						)
						.map(
							(e) =>
								`${e.name} (${e.muscles.map((m) => MUSCLE_LABEL[m]).join("/")})`,
						);
					return {
						text: `Shown to the person as a chart of THIS week's sets per muscle against the plan${weeks > 1 ? `, with the average of the last ${weeks} weeks` : ""}. This week runs ${start} to ${end}: ${daysLeft} day${daysLeft === 1 ? "" : "s"} left including today (${today}). Sessions counted this week: ${counted.join(", ") || "none"}.\nHard sets per week (done/planned):\n${data
							.map(
								(w) =>
									`Week of ${w.start}${w.start === start ? " (this week, not over)" : ""}: ${muscles.map((m) => `${MUSCLE_LABEL[m]} ${w.sets[m] ?? 0}/${planned[m]}`).join(", ")}`,
							)
							.join(
								"\n",
							)}\nDue by today under the plan (the card's pace mark): ${muscles.map((m) => `${MUSCLE_LABEL[m]} ${due[m] ?? 0}`).join(", ")}.${chosen && chosen > start ? ` The plan in use was chosen on ${chosen}: days before are not owed under it, so a low "due" does not mean nothing was missed.` : ""}\nPlan days still ahead this week (quote these, never reconstruct a day): ${ahead.join(" | ") || "none"}.${neverLogged.length ? `\nPlanned lifts with no logged set since ${since}: ${[...new Set(neverLogged)].join(", ")}. Mention these first when volume is low, and never say nothing was missed while this list has lifts.` : ""}\nQuote only figures shown here.`,
						summary: `${weeks} week${weeks === 1 ? "" : "s"} of sets per muscle`,
						ui: {
							kind: "volume",
							title: "Sets this week",
							plan: planName(),
							daysLeft,
							due,
							priority: activePlan()?.priority?.length
								? activePlan()?.priority
								: muscles.filter((m) => planned[m] >= 10),
							weeks: data,
							planned,
						},
					};
				}),
		),
		tool(
			"show_sessions",
			"Show one to three logged workouts as cards (every exercise and set, personal records flagged), by date or the latest ones, and get them as text.",
			{
				dates: z.array(DATE).min(1).max(3).optional(),
				last: z.number().int().min(1).max(3).optional(),
			},
			async ({ dates, last }) =>
				run(() => {
					const all = finished(book).reverse();
					const picked = dates?.length
						? all.filter((w) => dates.includes(w.date)).slice(0, 3)
						: all.slice(0, last ?? 1);
					if (!picked.length)
						return {
							text: `No finished workout ${dates?.length ? `on ${dates.join(", ")}` : "yet"}. Dates logged: ${
								all
									.slice(0, 12)
									.map((w) => w.date)
									.join(", ") || "none"
							}. Nothing was shown.`,
							summary: "No workout to show",
						};
					// what the app knows beyond the sets: each lift's planned range and next target, and the
					// planned lifts that were not done (the coach must not guess either)
					// each workout is read against the day it was logged under, not today's plan
					const dayOf = (w: Workout) => dayOfWorkout(w) ?? null;
					const sessionNotes = (w: Workout) => {
						const out: string[] = [];
						const day = dayOf(w);
						for (const e of w.entries) {
							if (!workSets(e).length) continue;
							const ex =
								day?.exercises.find((x) => x.key === e.key) ??
								planFor(e.key, e.name);
							if (!ex) continue;
							const nx = suggestFor(book, e.key, e.name, {});
							// sets past the top of the range are flagged: "inside the range" must be checked, not assumed
							const over = workSets(e)
								.map((x, k) =>
									x.reps != null && x.reps > ex.repMax
										? `set ${k + 1} (${x.reps})`
										: null,
								)
								.filter(Boolean);
							out.push(
								`  ${e.name}: plan ${ex.sets} × ${ex.repMin}–${ex.repMax}${ex.unit === "secs" ? " s" : " reps"}${over.length ? `; ABOVE the range: ${over.join(", ")}` : "; every set within or under the range"}${nx.target ? `; next time (app rule): ${nx.weight != null && !/^beat\b/i.test(nx.target) ? `${fmtKg(nx.weight)} × ` : ""}${nx.target}` : ""}`,
							);
						}
						const doneNames = new Set(
							w.entries
								.filter((e) => workSets(e).length)
								.flatMap((e) => [e.key, e.name]),
						);
						const skipped = (day?.exercises ?? []).filter(
							(x) =>
								!doneNames.has(x.key) &&
								!doneNames.has(x.name) &&
								!doneNames.has(x.alt.name),
						);
						if (skipped.length)
							out.push(
								`  Skipped from the plan that day: ${skipped.map((x) => x.name).join(", ")}`,
							);
						return out;
					};
					const sessions = picked.map((w) => {
						const prs = new Set(prsIn(book, w).map((p) => p.name));
						const skipped = sessionNotes(w)
							.find((l) => l.includes("Skipped from the plan"))
							?.split(": ")[1]
							?.split(", ");
						return {
							id: w.id,
							date: w.date,
							skipped,
							day: dayName(w),
							deload: w.deload,
							minutes: minutes(w),
							entries: w.entries
								.filter((e) => workSets(e).length)
								.map((e) => {
									const day = dayOf(w) ?? undefined;
									const ex = planFor(e.key, e.name, day);
									const above = workSets(e)
										.map((x, k) =>
											ex && x.reps != null && x.reps > ex.repMax ? k : -1,
										)
										.filter((k) => k >= 0);
									return {
										name: e.name,
										above: above.length ? above : undefined,
										sets: workSets(e).map(
											(s) =>
												`${withUnit(fmtSet(s, ex))}${s.rir != null ? ` @${s.rir}` : ""}`,
										),
										pr: prs.has(e.name) || undefined,
										note: e.note,
									};
								}),
						};
					});
					return {
						text: `Shown to the person as cards.\n${picked
							.map((w) => {
								const prs = prsIn(book, w).map((p) => p.name);
								return `${w.date} ${dayName(w)}${minutes(w) ? `, ${minutes(w)} min` : ""}${prs.length ? `, PRs: ${prs.join(", ")}` : ""}\n${setsText(w).join("\n")}\n${sessionNotes(w).join("\n")}`;
							})
							.join("\n")}`,
						summary: `${picked.length} workout${picked.length === 1 ? "" : "s"}`,
						ui: {
							kind: "sessions",
							title: picked.length === 1 ? "Workout" : "Workouts",
							sessions,
						},
					};
				}),
		),
		tool(
			"show_summary",
			"Show a row of headline numbers for a period (default: the last 28 days) and get them: workouts done against planned, hard sets, personal records, lifts up/down, stalled lifts, body weight change.",
			{ since: DATE.optional() },
			async ({ since }) =>
				run(() => {
					const from = since ?? addDays(today, -27);
					const ws = finished(book).filter(
						(w) => w.date >= from && w.date <= today,
					);
					const spanDays = Math.max(
						1,
						Math.round((Date.parse(today) - Date.parse(from)) / 86400000) + 1,
					);
					// day by day under the plan in use each day, from the first logged workout
					const plannedCount = plannedDaysBetween(book, from, today);
					const sets = ws.reduce(
						(n, w) => n + w.entries.reduce((k, e) => k + workSets(e).length, 0),
						0,
					);
					const prs = ws.reduce((n, w) => n + prsIn(book, w).length, 0);
					const sums = summaries(book).filter(
						(x) => x.last && x.last.date >= from,
					);
					const sig = strengthSignal(sums);
					const flatNames = sums
						.filter((x) => x.flat && x.change != null)
						.map((x) => x.name);
					const up =
						sig?.up ?? sums.filter((x) => (x.change ?? 0) > 0.005).length;
					const down =
						sig?.down ?? sums.filter((x) => (x.change ?? 0) < -0.005).length;
					const stalled = sums.filter((x) => x.stalled).map((x) => x.name);
					const trend = weightTrend(book).filter((p) => p.date >= from);
					const bw =
						trend.length > 1
							? r1(fromKg((trend.at(-1)?.avg ?? 0) - trend[0].avg, bodyUnit()))
							: null;
					const tiles: Extract<UiBlock, { kind: "stats" }>["tiles"] = [
						{
							label: "Workouts",
							value: `${ws.length}`,
							sub: `of about ${plannedCount} planned`,
						},
						{ label: "Hard sets", value: `${sets}` },
						{ label: "Records", value: `${prs}`, tone: prs ? "up" : "flat" },
						{
							label: "Lifts up / down",
							...(flatNames.length
								? {
										sub: `${flatNames.length} flat: ${flatNames.slice(0, 2).join(", ")}`,
									}
								: {}),
							value: `${up} / ${down}`,
							tone: up > down ? "up" : down > up ? "down" : "flat",
						},
					];
					if (stallRule().after)
						tiles.push({
							label: "Stalled",
							value: `${stalled.length}`,
							tone: stalled.length ? "down" : "flat",
							sub: stalled.slice(0, 2).join(", ") || undefined,
						});
					if (bw != null)
						tiles.push({
							label: "Body weight",
							value: `${bw > 0 ? "+" : ""}${bw} ${bodyUnit()}`,
							sub: "7-day average",
							tone: "flat",
						});
					return {
						text: `Shown to the person as number tiles. Since ${from} (${spanDays} days): ${ws.length} workouts done (about ${plannedCount} planned), ${sets} hard sets, ${prs} personal records, lifts up ${up} / down ${down} over 4 weeks${stallRule().after ? `, stalled: ${stalled.join(", ") || "none"}` : ""}${bw != null ? `, body weight average ${bw > 0 ? "+" : ""}${bw} ${bodyUnit()}` : ""}.`,
						summary: `Summary since ${from}`,
						ui: {
							kind: "stats",
							title: since ? `Since ${from}` : "Last 4 weeks",
							tiles,
						},
					};
				}),
		),
		tool(
			"ask_questions",
			"Ask the person one to four questions at once, each with 2 to 8 tappable options (single or multiple choice) and optionally a free answer. Use it instead of asking questions in text whenever the answers can be options. After calling it, end your turn with one short sentence: the answers arrive in their next message.",
			{
				title: z
					.string()
					.min(2)
					.max(80)
					.describe(
						'A short heading for the card, e.g. "A few questions first"',
					),
				questions: z
					.array(
						z.object({
							label: z.string().min(3).max(200),
							multi: z
								.boolean()
								.optional()
								.describe("true: several options can be picked"),
							max: z
								.number()
								.int()
								.min(2)
								.max(6)
								.optional()
								.describe(
									"for multiple choice: the most options that can be picked (the card enforces it); do not repeat the limit in the label",
								),
							options: z
								.array(
									z.object({
										label: z.string().min(1).max(80),
										detail: z.string().max(160).optional(),
									}),
								)
								.min(2)
								.max(8),
							other: z
								.boolean()
								.optional()
								.describe("true: also offer a free text answer"),
						}),
					)
					.min(1)
					.max(4),
			},
			async ({ title, questions }) =>
				run(() => {
					if (askedThisTurn)
						return {
							text: "A question card is already on screen this turn. Do not add another: end your turn now with one short sentence, and ask the rest after their answers.",
							summary: "One question card per turn",
							error: true,
						};
					askedThisTurn = true;
					return {
						text: "The questions are on screen, below your sentence, with tappable options. Stop now: end your turn with one short sentence that does not say where the card is (do not repeat the questions). Their answers come in the next message.",
						summary: `${questions.length} question${questions.length === 1 ? "" : "s"}`,
						ui: {
							kind: "questions",
							title,
							questions: questions.map((q, i) => ({
								id: `q${i + 1}`,
								label: q.label,
								multi: Boolean(q.multi),
								max: q.multi ? q.max : undefined,
								options: q.options,
								other: q.other ?? true,
							})),
						},
					};
				}),
		),
		tool(
			"offer_exercises",
			'Let the person choose exercises for one to six slots (e.g. "Chest, Upper A"), 2 to 4 options each. When the app holds what a coach said, offer exercises they speak of (knowledge_exercise, knowledge_search): the card shows next to each what they say of it, with the date and the link. After calling it, end your turn with one short sentence.',
			{
				title: z.string().min(2).max(80),
				groups: z
					.array(
						z.object({
							label: z.string().min(2).max(60),
							pick: z.number().int().min(1).max(3).optional(),
							options: z
								.array(
									z.object({
										name: z.string().min(2).max(60),
										note: z
											.string()
											.min(2)
											.max(140)
											.describe(
												"What it does for this slot, in a short plain sentence. Who says so and when is on the card next to it.",
											),
									}),
								)
								.min(2)
								.max(4),
						}),
					)
					.min(1)
					.max(6),
			},
			async ({ title, groups }) =>
				run(() => {
					const missing: string[] = [];
					const warned: string[] = [];
					const inPlan = new Set(
						planExercises().map((e) => e.name.toLowerCase()),
					);
					const out = groups.map((g, i) => ({
						id: `g${i + 1}`,
						label: g.label,
						pick: g.pick ?? 1,
						options: g.options.map((o) => {
							const s = coach?.best(o.name);
							if (coach && !s) missing.push(o.name);
							else if (s?.kind === "warning") warned.push(o.name);
							const video = s && youtubeId(s.link);
							return {
								name: o.name,
								note: o.note,
								inPlan: inPlan.has(o.name.toLowerCase()),
								ref: s
									? {
											id: s.id,
											kind: s.kind,
											voice: s.voice,
											title: s.title,
											date: s.date === "unknown" ? null : s.date,
											link: s.link,
											video:
												video && isTime(s.place)
													? { id: video, t: s.place }
													: undefined,
										}
									: undefined,
							};
						}),
					}));
					return {
						text: `The exercise choices are on screen, below your sentence. ${coach && missing.length ? `${coach.name} said nothing about: ${missing.join(", ")} (shown without a source; prefer exercises they speak of). ` : ""}${warned.length ? `They warn about: ${warned.join(", ")}; the card shows it next to your note, so the note must not call it a good pick. ` : ""}Stop now: end your turn with one short sentence that matches the card (each slot says how many to pick; do not say where the card is). Their picks come in the next message.`,
						summary: `${groups.length} slot${groups.length === 1 ? "" : "s"} to choose`,
						ui: { kind: "exercise_choice", title, groups: out },
					};
				}),
		),
		tool(
			"propose_plan",
			'Put a complete weekly plan on screen for the person to approve ("Use this plan"). Use it for the FIRST version only, or when the person asks to start over from scratch (start_over: true). For any change to a plan already on screen, or to the plan in use, call revise_plan instead. Every exercise needs its sets, rep range, effort, rest, progression rule, muscles and an alternative, and the statement of the coach it rests on when the app holds one. After calling it, end your turn with one short sentence.',
			{
				name: z.string().min(3).max(60),
				summary: z
					.string()
					.min(10)
					.max(240)
					.describe(
						"One or two sentences in words: the split, the goal, the priority. No set counts.",
					),
				days: z.array(DAY_SPEC).min(1).max(7),
				rules: z
					.array(RULE_SPEC)
					.min(1)
					.max(8)
					.describe(
						"The plan's training rules (effort, progression, volume, deload), each with the statement that says it when there is one. A deload rule must say the same interval as deload_every_weeks.",
					),
				deload_every_weeks: z
					.number()
					.int()
					.min(4)
					.max(12)
					.optional()
					.describe(
						"weeks between two lighter weeks. Left out: none is planned. Only when the person or their coach wants them",
					),
				...DELOAD,
				...STALL,
				goal: z
					.enum(["build", "cut", "maintain"])
					.optional()
					.describe(
						"the goal the person chose: build muscle, cut fat, maintain",
					),
				priority: z
					.array(z.enum(MUSCLES))
					.max(4)
					.optional()
					.describe("the muscles the person chose to prioritise"),
				start_over: z
					.boolean()
					.optional()
					.describe(
						"true only when the person asked for a new plan from scratch",
					),
			},
			async (input) =>
				run(() => {
					if (last && !input.start_over)
						return {
							text: "A plan is already on screen in this conversation. To change it, call revise_plan with only the changes asked for: everything else must stay exactly as it is. Use propose_plan again only if the person asked to start over from scratch (start_over: true).",
							summary: "Use revise_plan for changes",
							error: true,
						};
					const b = newBuild();
					if (/\b\d+\s*(hard\s+)?sets?\b/i.test(input.summary))
						b.problems.push(
							"The summary gives set counts: remove them (the card computes and shows the sets).",
						);
					const used = new Set<string>();
					const days = input.days.map((d) => buildDay(d, b, planDays(), used));
					const rules = buildRules(input.rules, b);
					return finish(
						b,
						{
							name: input.name,
							summary: input.summary,
							days,
							rules,
							deloadEveryWeeks: input.deload_every_weeks,
							deloadSetsLess: input.sets_less,
							deloadLoad: input.load_percent,
							stallAfter: input.stalled_after,
							stallSwap: input.stalled_switch,
							goal: input.goal,
							priority: input.priority,
						},
						undefined,
						true,
					);
				}),
		),
		tool(
			"revise_plan",
			"Change the plan on screen (the last version proposed in this conversation), or the plan in use when none is on screen, with a few operations. Everything the operations do not touch stays exactly as it is, word for word. Use it for every change the person asks for, one operation per change, and nothing they did not ask for. Days are named by their name or weekday, exercises by their name. After calling it, end your turn with one short sentence.",
			{
				operations: z
					.array(
						z.discriminatedUnion("op", [
							z.object({
								op: z.literal("replace"),
								day: z
									.string()
									.min(2)
									.describe(
										'a day, or "all" for every day that has this exercise',
									),
								exercise: z.string().min(2).describe("the exercise to replace"),
								with: EX_LOOSE,
							}),
							z.object({
								op: z.literal("add"),
								day: z.string().min(2),
								exercise: EX_LOOSE,
								after: z
									.string()
									.optional()
									.describe("put it after this exercise; default: last"),
							}),
							z.object({
								op: z.literal("move"),
								day: z.string().min(2),
								exercise: z.string().min(2),
								to_day: z
									.string()
									.min(2)
									.optional()
									.describe("another day to move it to; default: the same day"),
								position: z
									.enum(["first", "last"])
									.optional()
									.describe("where in the day; default: last, unless `after`"),
								after: z
									.string()
									.optional()
									.describe("put it right after this exercise of the day"),
							}),
							z.object({
								op: z.literal("remove"),
								day: z.string().min(2),
								exercise: z.string().min(2),
							}),
							z.object({
								op: z.literal("update"),
								day: z
									.string()
									.min(2)
									.describe(
										'a day, or "all" for every day that has this exercise',
									),
								exercise: z.string().min(2),
								set: z
									.object({
										sets: z.number().int().min(1).max(6),
										rep_min: z.number().int().min(1).max(100),
										rep_max: z.number().int().min(1).max(120),
										rest_min: z.number().int().min(30).max(600),
										rest_max: z.number().int().min(30).max(600),
										effort: z.string().min(2).max(60),
										cue: z.string().min(2).max(160),
										alternative: z.string().min(2).max(60),
										progression: z.enum([
											"linear",
											"double",
											"bodyweight",
											"time",
										]),
										step: z.number().min(0).max(25),
										harder: z.string().min(2).max(60),
										rir: z.number().int().min(0).max(6),
										rir_last: z.number().int().min(0).max(6),
										muscles: z.array(z.enum(MUSCLES)).min(1).max(3),
									})
									.partial()
									.describe("only the fields to change"),
							}),
							z.object({
								op: z.literal("move_day"),
								day: z.string().min(2),
								weekday: z
									.number()
									.int()
									.min(0)
									.max(6)
									.describe("0 = Sunday ... 6 = Saturday"),
							}),
							z.object({
								op: z.literal("edit_day"),
								day: z.string().min(2),
								name: z.string().min(2).max(30).optional(),
								focus: z.string().min(2).max(40).optional(),
								optional: z.boolean().optional(),
							}),
							z.object({ op: z.literal("add_day"), new_day: DAY_SPEC }),
							z.object({
								op: z.literal("remove_day"),
								day: z.string().min(2),
							}),
							z.object({
								op: z.literal("set_rules"),
								rules: z.array(RULE_SPEC).min(1).max(8),
							}),
							z.object({
								op: z.literal("set_deload"),
								every_weeks: z
									.number()
									.int()
									.min(0)
									.max(12)
									.optional()
									.describe("4 to 12, or 0: no deload any more"),
								...DELOAD,
							}),
							z.object({
								op: z.literal("set_stall"),
								stalled_after: z
									.number()
									.int()
									.min(0)
									.max(12)
									.describe(
										"sessions without a better one after which a lift is called stalled: 2 to 12, or 0: never",
									),
								stalled_switch: STALL.stalled_switch,
							}),
							z.object({
								op: z.literal("set_goal"),
								goal: z.enum(["build", "cut", "maintain"]).optional(),
								priority: z
									.array(z.enum(MUSCLES))
									.max(4)
									.optional()
									.describe("the muscles to prioritise (replaces the list)"),
							}),
						]),
					)
					.min(1)
					.max(20),
				name: z.string().min(3).max(60).optional(),
				summary: z
					.string()
					.min(10)
					.max(240)
					.optional()
					.describe("only if the split or priority changed; no set counts"),
			},
			async ({ operations, name, summary }) =>
				run(() => {
					const b = newBuild();
					const custom = activePlan();
					if (!last && !custom)
						return {
							text: "There is no plan to change: none is in use and none is on screen. Make one with propose_plan.",
							summary: NO_PLAN,
							error: true,
						};
					// a fresh copy each call: a rejected call must not leave its edits behind
					const base: PlanBlock["plan"] = last
						? structuredClone(last)
						: {
								id: custom?.id ?? "",
								name: custom?.name ?? "",
								summary: custom?.summary,
								days: structuredClone(planDays()),
								rules: structuredClone(rules()),
								...planSettings(custom),
							};
					// the date of the first deload stays when the plan gets another version
					base.firstDeload = firstDeloadOf(
						base.firstDeload ? base : (book.plans?.[base.id] ?? base),
					);
					for (const e of base.days.flatMap((d) => d.exercises))
						b.keys.add(e.key);
					b.known.push(...base.days.flatMap((d) => d.exercises));
					const used = new Set(base.days.map((d) => d.id));
					const done: string[] = [];
					const touched = new Set<PlanDay>();
					const edited = new Set<PlanDay>();
					const dayTag = (d: PlanDay) => `${WD[d.weekday]} ${d.name}`;
					const dayOf = (q: string) => {
						const n = q.toLowerCase().trim();
						const d =
							base.days.find((x) => x.name.toLowerCase() === n) ??
							base.days.find(
								(x) =>
									DAY[x.weekday].toLowerCase().startsWith(n.slice(0, 3)) &&
									n.length >= 3,
							) ??
							base.days.find((x) => x.name.toLowerCase().includes(n));
						if (!d)
							b.problems.push(
								`No day “${q}” in the plan. Days: ${base.days.map((x) => `${x.name} (${DAY[x.weekday]})`).join(", ")}.`,
							);
						return d;
					};
					const exOf = (d: PlanDay, q: string) => {
						const n = q.toLowerCase().trim();
						const i = d.exercises.findIndex((x) => x.name.toLowerCase() === n);
						const j =
							i >= 0
								? i
								: d.exercises.findIndex((x) =>
										x.name.toLowerCase().includes(n),
									);
						if (j < 0)
							b.problems.push(
								`No exercise “${q}” on ${d.name}. Its exercises: ${d.exercises.map((x) => x.name).join(", ")}.`,
							);
						return j;
					};
					const filled: string[] = [];
					for (const o of operations) {
						if (o.op === "replace") {
							const all = o.day.toLowerCase() === "all";
							const targets = all
								? base.days.filter((d) =>
										d.exercises.some(
											(x) => x.name.toLowerCase() === o.exercise.toLowerCase(),
										),
									)
								: [dayOf(o.day)].filter((d): d is PlanDay => Boolean(d));
							if (all && !targets.length)
								b.problems.push(`No day has “${o.exercise}”.`);
							for (const d of targets) {
								const i = exOf(d, o.exercise);
								if (i < 0) continue;
								const old = d.exercises[i];
								const spec = fillExercise(o.with, old, b, filled);
								if (!spec) continue;
								// the slot keeps its place in the day; its key is free for the new exercise
								b.keys.delete(old.key);
								d.exercises[i] = buildExercise(spec, b);
								if (excluded.has(pickKey(o.with.name)))
									b.hints.push(
										`${o.with.name} was not picked on the choice card: say you used it because they asked.`,
									);
								const delta = exDelta(old, d.exercises[i]);
								done.push(
									`${dayTag(d)}: ${old.name} → ${o.with.name}${delta.length ? ` (${delta.join(", ")})` : ""}`,
								);
								// like for like (a fly for a fly) leaves the day's label true
								if (old.muscles.join() !== d.exercises[i].muscles.join())
									touched.add(d);
							}
						} else if (o.op === "add") {
							const d = dayOf(o.day);
							if (!d) continue;
							const i = o.after ? exOf(d, o.after) : d.exercises.length - 1;
							if (o.after && i < 0) continue;
							const spec = fillExercise(o.exercise, undefined, b, filled);
							if (!spec) continue;
							d.exercises.splice(i + 1, 0, buildExercise(spec, b));
							done.push(`${dayTag(d)}: ${o.exercise.name} added`);
							if (excluded.has(pickKey(o.exercise.name)))
								b.hints.push(
									`${o.exercise.name} was not picked on the choice card: say you added it because they asked.`,
								);
							touched.add(d);
						} else if (o.op === "move") {
							const d = dayOf(o.day);
							if (!d) continue;
							const i = exOf(d, o.exercise);
							if (i < 0) continue;
							const to = o.to_day ? dayOf(o.to_day) : d;
							if (!to) continue;
							const [e] = d.exercises.splice(i, 1);
							let at = to.exercises.length;
							if (o.after) {
								const j = exOf(to, o.after);
								if (j < 0) {
									d.exercises.splice(i, 0, e);
									continue;
								}
								at = j + 1;
							} else if (o.position === "first") at = 0;
							to.exercises.splice(at, 0, e);
							done.push(
								to === d
									? `${dayTag(d)}: ${e.name} now ${at === 0 ? "first" : `after ${to.exercises[at - 1].name}`}`
									: `${e.name}: moves from ${dayTag(d)} to ${dayTag(to)}`,
							);
							if (to !== d) {
								touched.add(d);
								touched.add(to);
								if (!d.exercises.length)
									b.problems.push(
										`${d.name} would have no exercise left: remove the day instead.`,
									);
							}
						} else if (o.op === "remove") {
							const d = dayOf(o.day);
							if (!d) continue;
							const i = exOf(d, o.exercise);
							if (i < 0) continue;
							done.push(`${dayTag(d)}: ${d.exercises[i].name} removed`);
							touched.add(d);
							d.exercises.splice(i, 1);
							if (!d.exercises.length)
								b.problems.push(
									`${d.name} would have no exercise left: remove the day instead.`,
								);
						} else if (o.op === "update") {
							const targets =
								o.day.toLowerCase() === "all"
									? base.days.filter((d) =>
											d.exercises.some(
												(x) =>
													x.name.toLowerCase() === o.exercise.toLowerCase(),
											),
										)
									: [dayOf(o.day)].filter((d): d is PlanDay => Boolean(d));
							if (!targets.length && o.day.toLowerCase() === "all")
								b.problems.push(`No day has “${o.exercise}”.`);
							for (const d of targets) {
								const i = exOf(d, o.exercise);
								if (i < 0) continue;
								const e = d.exercises[i];
								const f = o.set;
								const next: PlanExercise = {
									...e,
									sets: f.sets ?? e.sets,
									repMin: f.rep_min ?? e.repMin,
									repMax: f.rep_max ?? e.repMax,
									rest: [f.rest_min ?? e.rest[0], f.rest_max ?? e.rest[1]],
									effort: f.effort ?? e.effort,
									cue: f.cue ?? e.cue,
									progression:
										(f.progression as Progression | undefined) ?? e.progression,
									step: f.step === undefined ? e.step : toKg(f.step),
									harder: f.harder ?? e.harder,
									// other words for the effort: the number that went with the old ones no longer holds
									rir: f.rir ?? (f.effort === undefined ? e.rir : undefined),
									rirLast:
										f.rir_last ??
										(f.effort === undefined ? e.rirLast : undefined),
									muscles: f.muscles ?? e.muscles,
									alt: f.alternative ? { name: f.alternative } : e.alt,
								};
								if (next.repMin > next.repMax)
									b.problems.push(`${e.name}: rep_min above rep_max.`);
								if (next.rest[0] > next.rest[1])
									b.problems.push(`${e.name}: rest_min above rest_max.`);
								if (
									/^(linear|double)$/.test(next.progression) &&
									!(next.step > 0)
								)
									b.problems.push(`${e.name}: step must be above 0.`);
								d.exercises[i] = next;
								done.push(
									`${dayTag(d)}, ${e.name}: ${exDelta(e, next).join(", ") || "unchanged"}`,
								);
							}
						} else if (o.op === "move_day") {
							const d = dayOf(o.day);
							if (!d) continue;
							done.push(
								`${d.name}: moves from ${DAY[d.weekday]} to ${DAY[o.weekday]}`,
							);
							d.weekday = o.weekday;
						} else if (o.op === "edit_day") {
							const d = dayOf(o.day);
							if (!d) continue;
							const was = { name: d.name, focus: d.focus };
							if (o.name) d.name = d.short = o.name;
							if (o.focus) d.focus = o.focus;
							if (
								o.optional !== undefined &&
								o.optional !== Boolean(d.optional)
							) {
								d.optional = o.optional || undefined;
								done.push(
									`${dayTag(d)}: ${o.optional ? "now optional" : "no longer optional"}`,
								);
							}
							if (o.name && o.name !== was.name)
								done.push(
									`${WD[d.weekday]}: “${was.name}” renamed “${d.name}”`,
								);
							if (o.focus && o.focus !== was.focus)
								done.push(`${dayTag(d)}: label “${was.focus}” → “${d.focus}”`);
							edited.add(d);
						} else if (o.op === "add_day") {
							base.days.push(buildDay(o.new_day, b, planDays(), used));
							for (const x of o.new_day.exercises)
								if (excluded.has(pickKey(x.name)))
									b.hints.push(
										`${x.name} was not picked on the choice card: say you used it because they asked.`,
									);
							done.push(
								`New day: ${o.new_day.name} (${DAY[o.new_day.weekday]})`,
							);
						} else if (o.op === "remove_day") {
							const d = dayOf(o.day);
							if (!d) continue;
							base.days = base.days.filter((x) => x !== d);
							done.push(`Day removed: ${dayTag(d)}`);
						} else if (o.op === "set_rules") {
							base.rules = buildRules(o.rules, b);
							done.push("Rules replaced");
						} else if (o.op === "set_deload") {
							if (o.every_weeks !== undefined) {
								base.firstDeload = o.every_weeks
									? moveDeload(
											base.firstDeload,
											base.deloadEveryWeeks,
											o.every_weeks,
											today,
										)
									: undefined;
								base.deloadEveryWeeks = o.every_weeks || undefined;
							}
							base.deloadSetsLess = o.sets_less ?? base.deloadSetsLess;
							base.deloadLoad = o.load_percent ?? base.deloadLoad;
							done.push(settingsText(base).split(". ")[0].replace(/\.$/, ""));
						} else if (o.op === "set_stall") {
							base.stallAfter = o.stalled_after || undefined;
							base.stallSwap = o.stalled_after
								? (o.stalled_switch ?? base.stallSwap)
								: undefined;
							done.push(
								o.stalled_after
									? `Stalled after ${o.stalled_after} sessions${base.stallSwap ? ", then switched" : ""}`
									: "No stall rule any more",
							);
						} else if (o.op === "set_goal") {
							if (o.goal) {
								base.goal = o.goal;
								done.push(`Goal: ${o.goal}`);
							}
							if (o.priority) {
								base.priority = o.priority;
								done.push(
									`Priority: ${o.priority.map((m) => MUSCLE_LABEL[m]).join(", ") || "none"}`,
								);
							}
						}
					}
					if (filled.length) b.kept.push(...filled);
					const labelled = [...touched].filter((d) => !edited.has(d));
					if (labelled.length)
						b.hints.push(
							`${labelled.map((d) => `${dayTag(d)} is labelled “${d.name}: ${d.focus}”`).join(", ")}. If the exercises no longer fit ${labelled.length === 1 ? "that" : "a label"}, add an edit_day operation in your next call only if the person agrees; mention it in your sentence.`,
						);
					if (summary && /\b\d+\s*(hard\s+)?sets?\b/i.test(summary))
						b.problems.push("The summary gives set counts: remove them.");
					return finish(
						b,
						{
							name: name ?? base.name,
							summary: summary ?? base.summary,
							days: base.days,
							rules: base.rules,
							...planSettings(base),
						},
						done,
					);
				}),
		),
	];
}
