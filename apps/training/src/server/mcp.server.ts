// The app's tools for the assistant (claude.ai, ChatGPT, Claude Code, Codex, any that speaks MCP): everything a person can do in the
// app, on the same logbook as the phone. The frame serves them (/api/mcp) and adds the ones that read what
// the coach said (knowledge_search, knowledge_overview, knowledge_quote). For each request the logbook is
// read, the tools are made for this person, and they answer.
//
// Two kinds here:
// - the logbook tools of the conversation in the app (appTools: plan, log, analyses, building a plan),
//   with their wording turned from "on screen" to "for the assistant", and plans kept as a draft on the server;
// - the write tools below, one per action of src/gym/actions.ts (see mcp-parity.ts).

import {
	type AppTool,
	DELETE,
	READ,
	toolKit,
	WRITE,
} from "@lifewright/app/mcp";
import { z } from "zod";

import type { tables } from "#/db/schema";
import {
	actions,
	activeWorkout,
	type Clock,
	liveWorkouts,
	uid,
} from "#/gym/actions";
import {
	type BodyWeightSource,
	WEIGHT_IN_FOOD,
	withBodyWeights,
} from "#/gym/body-weight";
import {
	addDays,
	deloadInfo,
	firstDeloadOf,
	fmtBody,
	fmtKg,
	fmtSet,
	nextDay,
	prsIn,
	type Suggestion,
	suggestFor,
	summaries,
	workSets,
} from "#/gym/logic";
import {
	bodyUnit,
	fmtNum,
	fromCm,
	lengthUnit,
	toCm,
	toKg,
	unit,
	words as wordsLocale,
} from "#/gym/measure";
import { muscleTrends } from "#/gym/muscles";
import {
	activePlan,
	dayById,
	lighterWeekText,
	MUSCLE_LABEL,
	NO_PLAN,
	type PlanDay,
	type PlanExercise,
	days as planDays,
	exercises as planExercises,
	planFor,
	planLabel,
	rules as planRules,
	planSettings,
	settingsText,
	type StoredPlan,
} from "#/gym/program";
import {
	asPlan,
	isStartingPlan,
	startAnswers,
	startingPlans,
	type StartingPlan,
	unknownRefusals,
} from "#/gym/templates";
import type { BodyLog, EntryLog, Logbook, SetLog, Workout } from "#/gym/types";
import { joinedTo, later, legacyWriteAt } from "#/gym/workout-merge";
import { versionDiff } from "#/lib/plan-diff";
import { CITATION_RE } from "#/lib/protocol";

import { appTools, planText, ruleText, viewsChanged } from "./app-tools.server";
import { boardText } from "./board-text.server";
import { boardFor } from "./board.server";
import { bodyWeightSource } from "./body-weight.server";
import { exerciseText } from "./coach-tools.server";
import { type Coach, coachOf } from "./coach.server";
import { type Draft, readDraft, writeDraft } from "./drafts.server";
import { changeLogbook, readLogbook } from "./logbook.server";
import { type Me, measureFor, withBook } from "./person.server";
import type { AppOutcome, LogTool } from "./tool";

const { defineTool } = toolKit<typeof tables>();

// The phone and the assistant can both write to an open session: workouts merge set by set
// (src/gym/workout-merge.ts). The one exception is a device that does not say when each part changed: it
// sends its whole workout and would overwrite the assistant's sets, so a session such a device wrote to this
// recently, and still open, stays the device's until it runs the current version.
const PHONE_GRACE_MS = 30 * 60 * 1000;
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const WEEKDAY = [
	"sunday",
	"monday",
	"tuesday",
	"wednesday",
	"thursday",
	"friday",
	"saturday",
];

// ---- dates ----

const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
/** "Tue 15 Dec", in the person's time zone. */
const dayText = (ms: number, timeZone: string) =>
	new Intl.DateTimeFormat(wordsLocale(), {
		timeZone,
		weekday: "short",
		day: "numeric",
		month: "short",
	}).format(new Date(ms));
/** "3 days ago", "2 h ago", "just now". */
function agoText(ms: number, now = Date.now()) {
	const min = Math.round((now - ms) / 60000);
	if (min < 2) return "just now";
	if (min < 90) return `${min} min ago`;
	if (min < 36 * 60) return `${Math.round(min / 60)} h ago`;
	return `${Math.round(min / 1440)} days ago`;
}

// ---- wording: the in-app tools talk about cards and screens ----

/** Citation tokens become links the assistant can show: [[TEXT@mm:ss]] opens the video at that second. */
export const linkTokens = (text: string, coach: Coach | null) =>
	text.replace(CITATION_RE, (whole, id: string, time?: string) => {
		const s = coach?.text(id);
		if (!s) return whole;
		const link = coach?.link(id, time);
		const label = time ?? s.title;
		return link ? `[${label}](${link})` : `“${s.title}”`;
	});

/** The in-app tools' text, minus what only makes sense next to a card on the phone. */
export function forAssistant(text: string, coach: Coach | null) {
	return linkTokens(text, coach)
		.replace(/Shown to the person as a chart of /g, "Numbers for ")
		.replace(/Shown to the person as (?:a chart|cards|number tiles)\.\s*/g, "")
		.replace(
			/The card shows every number: do not list them again\./g,
			"Give the person the figures that matter.",
		)
		.replace(/ \(the card's pace mark\)/g, "")
		.replace(/ \(shown to the person\)/g, "")
		.replace(/\s*Stop now: end your turn with one short sentence\./g, "")
		.replace(
			/LAST VERSION PROPOSED IN THIS CONVERSATION \(on screen, not in use yet; revise_plan edits this one\)/g,
			"DRAFT PLAN (not in use yet; revise_plan edits it, apply_plan puts it in use once the person agrees)",
		)
		.replace(/The plan was NOT shown\./g, "Nothing was saved.")
		.replace(/\bso the card uses\b/g, "so the plan uses")
		.replace(
			/Changed since the previous version:/g,
			"Changed since the draft before this call:",
		)
		.replace(
			/A plan is already on screen in this conversation\./g,
			"A draft plan already exists (get_plan shows it).",
		)
		.replace(
			/the card computes and shows the sets/g,
			"the app computes the sets",
		);
}

// The in-app descriptions say "show the person"; for the assistant the same tools return the numbers.
const DESCRIPTIONS: Record<string, string> = {
	show_lift_progress:
		"Progress of one to three lifts over time: estimated 1RM per session (default), heaviest set, or volume (weight × reps), with the best, the change over 4 weeks, a stall flag and the app’s target for next session. Use it whenever progress on a lift is the question.",
	show_body_weight:
		"Body weight: each weigh-in and the 7-day average, the latest, and the weekly rate.",
	show_weekly_volume:
		"Hard sets per muscle this week against the plan (and the average of past weeks), what is due by today, the plan days still ahead and planned lifts never logged lately.",
	show_sessions:
		"One to three logged workouts in full (every exercise and set, personal records flagged), by date or the latest ones.",
	show_summary:
		"An overview of training over a period: sessions, volume, records, stalls and body weight, in one answer.",
	get_plan:
		'The plan in use: each day (weekday, name, focus) and each exercise with sets, rep range, effort, rest, progression rule, muscles and alternative; its rules; the other plans stored (with the date and id of each version); and the draft, if one is waiting, as what it changes. detail: "full" adds cues and the source of each exercise. Read it before changing the plan.',
	propose_plan:
		"Build a complete new weekly plan and keep it as a DRAFT (not in use). Use it for a whole new plan only: the first one, or when the person asks to start over (start_over: true). To change the plan in use or the draft, call revise_plan instead. Every exercise needs its sets, rep range, effort, rest, progression rule, muscles and an alternative; its source (a statement of the coach) can be left out, the app finds the one that speaks of it when it holds one. The plan only goes in use with apply_plan, after the person agrees.",
	revise_plan:
		'Change the plan with a few operations: replace, add, remove, move (order in a day, or to another day) or update an exercise; move, rename, add or remove a day; set the rules, the deload interval, the goal and priority muscles. Say only what changes: an exercise that replaces another keeps its sets, reps, effort and rest unless you give them, and its source is found by the app. Everything the operations do not touch stays exactly as it is. Days are named by their name or weekday, exercises by their name. Two ways to use it. The person asked for exactly this change ("swap pec deck for cable crossover", "add a set to bench", "move legs to Thursday"): pass apply: true, the plan in use changes at once and the answer says how to go back. You are suggesting changes, or building them over several steps: leave apply out, the result is kept as a DRAFT, you tell the person what it changes, and apply_plan puts it in use once they agree.',
};
// tappable cards: in another conversation, questions and choices are asked in plain text
const CHAT_ONLY = new Set(["ask_questions", "offer_exercises"]);

// ---- helpers for the write tools ----

const NOTHING = "Nothing was changed: it was already like that.";

type Result = {
	content: { type: "text"; text: string }[];
	isError?: boolean;
};
const ok = (text: string): Result => ({
	content: [{ type: "text", text }],
});
const fail = (text: string): Result => ({
	content: [{ type: "text", text }],
	isError: true,
});

const norm = (s: string) =>
	s
		.toLowerCase()
		.normalize("NFD")
		.replace(/[̀-ͯ]/g, "")
		.replace(/[^a-z0-9]+/g, " ")
		.trim();

const dayName = (w: Workout) => dayById(w.dayId)?.name ?? w.dayId;

/** A workout by id or date, or the one open now. */
function findWorkout(
	book: Logbook,
	ref: string | undefined,
	opts: { deleted?: boolean } = {},
): Workout | string {
	const pool = Object.values(book.workouts)
		// one joined to another (the same day started twice) is not a workout any more
		.filter((w) => !w.into && Boolean(w.deleted) === Boolean(opts.deleted))
		.sort((a, b) => b.startedAt - a.startedAt);
	if (!ref) {
		const open = opts.deleted ? undefined : activeWorkout(book);
		return (
			open ??
			"No workout is open: start_workout opens one (today's plan day, or the day and date given), then log. A finished workout is named by its date (YYYY-MM-DD) or id."
		);
	}
	const id = joinedTo(book.workouts, ref)?.id;
	const byId = pool.find((w) => w.id === id);
	if (byId) return byId;
	const onDate = pool.filter((w) => w.date === ref);
	if (onDate.length === 1) return onDate[0];
	if (onDate.length > 1)
		return `Several workouts on ${ref}: ${onDate.map((w) => `${w.id} (${dayName(w)})`).join(", ")}. Name one by id.`;
	return `No ${opts.deleted ? "deleted " : ""}workout matches “${ref}”.`;
}

/** An exercise of a workout by name (the plan's name or its alternative, loosely). */
function findEntry(w: Workout, name: string): EntryLog | string {
	const q = norm(name);
	const names = (e: EntryLog) => {
		const ex = planFor(e.key, e.name);
		return [e.name, ex?.name, ex?.alt.name]
			.filter(Boolean)
			.map((n) => norm(n as string));
	};
	const exact = w.entries.filter((e) => norm(e.name) === q);
	if (exact.length) return exact.at(-1) as EntryLog;
	const loose = w.entries.filter((e) =>
		names(e).some((n) => n.includes(q) || q.includes(n)),
	);
	// after a swap the slot has two entries: the one still taking sets is the last
	if (loose.length && new Set(loose.map((e) => e.key)).size === 1)
		return loose.at(-1) as EntryLog;
	if (loose.length > 1)
		return `“${name}” matches several exercises: ${loose.map((e) => e.name).join(", ")}. Use the exact name.`;
	return `No exercise “${name}” in this workout. It has: ${w.entries.map((e) => e.name).join(", ")}.`;
}

/** An open session a version of the app from before the set-by-set merge wrote to recently. */
function oldAppHolds(w: Workout, now: number) {
	if (w.endedAt) return false;
	const at = legacyWriteAt(w);
	// either way: the clock of that phone may be ahead
	return at > 0 && Math.abs(now - at) < PHONE_GRACE_MS;
}
const oldAppMessage = (w: Workout, now: number) =>
	`Nothing was changed. This workout is open on a phone that still runs a version of the app that does not say what it changed (it wrote to it ${Math.max(1, Math.round((now - legacyWriteAt(w)) / 60000))} min ago), and that version would overwrite what is logged here. Ask the person to reopen the app and tap the update it offers (after that, the phone and you can both log to the same workout), or to log this in the app. Without the update, this workout can be changed from here 30 minutes after the phone last touched it.`;

const planLine = (ex: PlanExercise) =>
	`${ex.sets} × ${ex.repMin}–${ex.repMax}${ex.unit === "secs" ? " s" : ""}, ${ex.effort}, rest ${ex.rest[0] === ex.rest[1] ? ex.rest[0] : `${ex.rest[0]}–${ex.rest[1]}`} s`;

function setLine(s: SetLog, i: number, e: EntryLog) {
	const ex = planFor(e.key, e.name);
	const rir = s.rir == null ? "" : ` @${s.rir} RIR`;
	return `  ${i + 1}. ${s.done ? `${fmtSet(s, ex)}${rir}${s.warm ? " (warm-up)" : ""} ✓` : "not done"}`;
}

const minutesOf = (w: Workout) => {
	const min = w.endedAt ? Math.round((w.endedAt - w.startedAt) / 60000) : 0;
	return min >= 1 ? `, ${min} min` : "";
};

/** The exercise a target offers to switch to, and why. */
const swapText = (s: Suggestion) =>
	s.swapTo
		? `; ${s.kind === "stalled" ? "stalled, the plan's alternative" : "a harder one (swap_exercise, only if they want it)"}: ${s.swapTo}`
		: "";

/** One exercise of a workout: its plan, the app's target while the workout is open, its sets. */
function entryText(book: Logbook, w: Workout, e: EntryLog) {
	const ex = planFor(e.key, e.name);
	let target = "";
	if (!w.endedAt && ex) {
		const s = suggestFor(book, e.key, e.name, {
			deload: w.deload,
			exclude: w.id,
			day: dayById(w.dayId),
		});
		target = `\n  target: ${s.weight ? `${fmtKg(s.weight)}, ` : ""}${s.target} (${s.reason})${swapText(s)}`;
	}
	const plan = ex ? ` [plan ${planLine(ex)}]` : "";
	return `- ${e.name}${e.swapped ? " (alternative)" : ""}${e.assisted ? " (assisted: negative weight = assistance)" : ""}${plan}${e.note ? ` note: ${e.note}` : ""}${target}\n${e.sets.map((x, i) => setLine(x, i, e)).join("\n")}`;
}

const NO_PLAN_LINE =
	"No plan is in use, and a workout starts from a day of the plan: make one with the person (propose_plan), or start from a plain one (select_plan with starting: true).";

/** A workout as text: its sets, and the app's target for each exercise when it is open. */
export function workoutText(book: Logbook, w: Workout) {
	const head = `Workout ${w.id}: ${w.date} ${dayName(w)}${w.deload ? " (deload)" : ""}, ${w.endedAt ? `finished${minutesOf(w)}` : "OPEN"}`;
	return `${head}\n${w.entries.map((e) => entryText(book, w, e)).join("\n")}`;
}

// ---- the tools ----

type Shape = z.ZodRawShape;
type Tool = AppTool<typeof tables>;

/**
 * The tools on the logbook of `me`. `body` says where the body weight comes from (the food app when it
 * shares the database, src/gym/body-weight.ts): the tools that read show that weight, the writes keep
 * working on the stored logbook, and a weigh-in is no longer taken here when it comes from the food app.
 */
function buildTools({
	me,
	stored,
	draft,
	body,
	coach,
}: {
	me: Me;
	stored: Logbook;
	draft: Draft | null;
	body: BodyWeightSource;
	coach: Coach | null;
}): Tool[] {
	const { today, timeZone } = me;
	const measure = measureFor(me);
	const adopt = (book: Logbook) => withBook(book, measure);
	const read = () => readLogbook(me.db, me.owner);
	const clock = (): Clock => ({ now: Date.now(), today, uid });
	const onDay = (ms: number) => dayText(ms, timeZone);
	const fromFood = body.from === "food";
	const book0 = withBodyWeights(stored, body);
	adopt(book0);

	const list: Tool[] = [];
	const register = <S extends Shape>(
		name: string,
		about: {
			description: string;
			inputSchema: S;
			annotations: typeof READ;
		},
		run: (args: z.infer<z.ZodObject<S>>) => Promise<Result>,
	) =>
		list.push(
			defineTool<S>({
				name,
				...about,
				// the units and the plan are this person's before anything runs
				run: async (args) => {
					adopt(book0);
					return run(args as z.infer<z.ZodObject<S>>);
				},
			}),
		);

	/** Change the logbook as it is stored. `after` answers, and says so when there was nothing to change. */
	const write = async (
		change: (book: Logbook, c: Clock) => Logbook | Result,
		after: (book: Logbook, changed: boolean) => string,
	): Promise<Result> => {
		const got: { refused?: Result; changed?: boolean } = {};
		const saved = await changeLogbook(me.db, me.owner, (book) => {
			adopt(book);
			const out = change(book, clock());
			if (!("v" in out)) {
				got.refused = out;
				return book;
			}
			got.changed = out !== book;
			return out;
		});
		adopt(saved);
		return (
			got.refused ??
			ok(after(withBodyWeights(saved, body), got.changed === true))
		);
	};
	// A change inside one workout goes through `act` (further down). The phone may be writing to
	// the same workout: only the parts changed here are stamped, and what the phone sends later
	// merges with them (src/gym/workout-merge.ts).

	// ---- the in-app coach's tools ----

	/** The logbook tools, working on `lastPlan` as the version revise_plan edits (null: the plan in use). */
	const toolsOn = (lastPlan: Draft["plan"] | null) =>
		appTools({ book: book0, today, lastPlan, coach, measure });
	const app = toolsOn(draft?.plan ?? null);
	const answer = (o: AppOutcome): Result =>
		(o.error ? fail : ok)(forAssistant(o.text, coach));
	if (coach)
		register(
			"knowledge_exercise",
			{
				description: `Everything ${coach.name} said about one exercise that still holds, the newest first, with the links. For anything else: knowledge_search.`,
				inputSchema: {
					name: z.string().min(2).max(80),
					limit: z.number().int().min(1).max(30).optional(),
				},
				annotations: READ,
			},
			async ({ name, limit }) =>
				ok(forAssistant(exerciseText(coach, name, limit).text, coach)),
		);

	// registered further down, with what only this server has: the draft, and applying in one call
	const PLAN_TOOLS = new Set(["get_plan", "propose_plan", "revise_plan"]);
	for (const t of app) {
		if (CHAT_ONLY.has(t.name) || PLAN_TOOLS.has(t.name)) continue;
		register(
			t.name,
			{
				description: DESCRIPTIONS[t.name] ?? t.description,
				inputSchema: t.inputSchema,
				annotations: READ,
			},
			async (args) => answer(await t.run(args as never)),
		);
	}
	const toolOf = (tools: LogTool[], name: string) => {
		const t = tools.find((x) => x.name === name);
		if (!t) throw new Error(`no tool ${name}`);
		return t;
	};
	/** One of the logbook tools, run for a plan tool below: its answer and what it built. */
	const runApp = async (tools: LogTool[], name: string, args: unknown) => {
		const o = await toolOf(tools, name).run(args as never);
		adopt(book0);
		return {
			res: answer(o),
			plan: !o.error && o.ui?.kind === "plan" ? o.ui.plan : null,
			o,
		};
	};
	const schemaOf = (name: string) => toolOf(app, name).inputSchema;

	// ---- workouts ----

	const W = z
		.string()
		.min(4)
		.optional()
		.describe(
			"Workout id or date (YYYY-MM-DD). Default: the workout open now.",
		);
	const EX = z
		.string()
		.min(2)
		.describe(
			"Exercise name as in the workout (or the plan, or its alternative)",
		);
	const SETS = z
		.array(
			z.object({
				weight: z.number().min(-450).max(1100).optional(),
				reps: z.number().int().min(0).max(600),
				rir: z.number().int().min(0).max(10).optional(),
				warmup: z.boolean().optional(),
			}),
		)
		.min(1)
		.max(12);

	const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
	const dueLine = (book: Logbook) => {
		const next = nextDay(book, today);
		const now = `Today is ${today} (${WEEKDAY[weekdayOf(today)]}).`;
		if (!next) return `${now} ${NO_PLAN_LINE}`;
		return `${now} Plan day ${next.when === "today" ? "due today" : `next due on ${next.date}`}: ${next.day.name}.`;
	};
	/** A plan day by its name, its weekday, or part of its name. */
	const findDay = (q: string): PlanDay | string => {
		const list = planDays();
		const n = norm(q);
		return (
			list.find((x) => norm(x.name) === n) ??
			list.find((x) => WEEKDAY[x.weekday] === n) ??
			list.find((x) => norm(x.name).includes(n)) ??
			`No plan day “${q}”. Days: ${list.map((x) => `${x.name} (${WEEKDAY[x.weekday]})`).join(", ")}.`
		);
	};
	const targetOf = (
		book: Logbook,
		key: string,
		name: string,
		opts: { deload?: boolean; exclude?: string; day?: PlanDay },
	) => {
		const s = suggestFor(book, key, name, opts);
		return {
			...s,
			text: `${s.weight ? `${fmtKg(s.weight)}, ` : ""}${s.target}`,
		};
	};
	/** A plan day before it is started: each exercise as planned, with the app's target. */
	const dayPreview = (book: Logbook, d: PlanDay) =>
		`${d.name} (${WEEKDAY[d.weekday]}, ${d.focus}), as planned:\n${d.exercises
			.map((ex) => {
				const t = targetOf(book, ex.key, ex.name, { day: d });
				return `- ${ex.name} [plan ${planLine(ex)}]\n  target: ${t.text} (${t.reason})${swapText(t)}`;
			})
			.join("\n")}`;
	/** What comes next in an open workout: the first exercise with a set left, and its target. */
	const nextUp = (book: Logbook, w: Workout) => {
		if (w.endedAt) return "";
		const e = w.entries.find((x) => x.sets.some((y) => !y.done));
		if (!e)
			return "\nEvery set is logged: finish_workout when the person is done.";
		const t = targetOf(book, e.key, e.name, {
			deload: w.deload,
			exclude: w.id,
			day: dayById(w.dayId),
		});
		const left = e.sets.filter((y) => !y.done).length;
		return `\nNext: ${e.name}, ${left} set${left === 1 ? "" : "s"} left${t.text ? ` (target ${t.text})` : ""}.`;
	};
	/** The personal records of a workout, or only those of the exercises named. */
	const recordsIn = (book: Logbook, w: Workout, among?: string[]) => {
		const names = [...new Set(prsIn(book, w).map((x) => x.name))].filter(
			(n) => !among || among.includes(n),
		);
		return names.length
			? ` Personal record${names.length === 1 ? "" : "s"}: ${names.join(", ")}.`
			: "";
	};
	/**
	 * A change inside one workout. Its answer starts with what was done (`say`), then shows the
	 * exercises touched, where the whole workout stands in one line (the phone may have logged
	 * some of it meanwhile) and what comes next. Without exercises named: the whole workout.
	 */
	const act = (
		ref: string | undefined,
		change: (
			book: Logbook,
			w: Workout,
			c: Clock,
			say: (line: string, touched?: string[]) => void,
		) => Logbook | Result,
		opts: { deleted?: boolean } = {},
	) => {
		let id = "";
		let lead = "";
		let names: string[] | undefined;
		return write(
			(book, c) => {
				const w = findWorkout(book, ref, opts);
				if (typeof w === "string")
					return fail(ref ? w : `${w} ${dueLine(book)}`);
				if (oldAppHolds(w, c.now)) return fail(oldAppMessage(w, c.now));
				id = w.id;
				return change(book, w, c, (line, touched) => {
					lead = line;
					names = touched;
				});
			},
			(book, changed) => {
				const w = book.workouts[id];
				if (!changed) lead = NOTHING;
				if (!w || w.deleted) return lead || "Done.";
				const head = lead ? `${lead}\n` : "";
				if (!names) return `${head}${workoutText(book, w)}${nextUp(book, w)}`;
				const shown = w.entries
					.filter((e) => names?.includes(e.name))
					.map((e) => entryText(book, w, e));
				const sofar = w.endedAt
					? ""
					: `\nThe workout so far (${w.date} ${dayName(w)}): ${w.entries
							.map((e) => {
								const n = e.sets.filter((x) => x.done).length;
								return `${e.name} ${n}/${e.sets.length}`;
							})
							.join(", ")}.`;
				return `${head}${shown.join("\n")}${sofar}${nextUp(book, w)}`;
			},
		);
	};

	register(
		"get_workout",
		{
			description:
				"The workout open now, set by set, with the app's target (weight and reps from the plan's progression) for each exercise and what comes next. With nothing open: the plan day due today with its targets, ready to be started. `workout` reads another one (date or id), `day` previews a plan day. Read it before logging sets.",
			inputSchema: {
				workout: W,
				day: z
					.string()
					.min(2)
					.optional()
					.describe("A plan day to preview with its targets (name or weekday)"),
			},
			annotations: READ,
		},
		async ({ workout, day }) => {
			const book = withBodyWeights(await read(), body);
			adopt(book);
			const due = dueLine(book);
			const open = activeWorkout(book);
			const recent = liveWorkouts(book)
				.slice(0, 5)
				.map(
					(x) => `${x.id} ${x.date} ${dayName(x)}${x.endedAt ? "" : " (open)"}`,
				)
				.join("; ");
			const latest = recent ? `\nLatest workouts: ${recent}` : "";
			if (day) {
				const d = findDay(day);
				if (typeof d === "string") return fail(d);
				return ok(
					`${due}\n${dayPreview(book, d)}${open ? `\nA workout is open now: ${open.date} ${dayName(open)}.` : "\nstart_workout opens it."}`,
				);
			}
			if (workout) {
				const w = findWorkout(book, workout);
				if (typeof w === "string") return fail(`${w}\n${due}${latest}`);
				return ok(`${due}\n${workoutText(book, w)}${nextUp(book, w)}${latest}`);
			}
			if (open)
				return ok(
					`${due}\n${workoutText(book, open)}${nextUp(book, open)}${latest}`,
				);
			const next = nextDay(book, today);
			if (!next) return ok(`${due}${latest}`);
			return ok(
				`${due}\nNo workout is open. start_workout opens ${next.when === "today" ? "today's" : "the next"} session:\n${dayPreview(book, next.day)}${latest || "\nNo workout logged yet."}`,
			);
		},
	);

	register(
		"get_muscle_progress",
		{
			description:
				'Strength by muscle, as the body map of the app shows it: how the estimated 1-rep max of each muscle\'s lifts moved over the last 4 weeks, against the person\'s own past (stronger, flat, weaker), with the lifts behind each number. Use it for "which muscle is progressing" or "what is lagging"; show_lift_progress has one lift in detail.',
			inputSchema: {},
			annotations: READ,
		},
		async () => {
			const book = withBodyWeights(await read(), body);
			adopt(book);
			const signed = (x: number | null) => {
				if (x == null) return "no trend yet";
				const n = Math.round(x * 100) || 0;
				return `${n > 0 ? "+" : ""}${n}%`;
			};
			const reading = {
				up: "stronger",
				flat: "flat",
				down: "weaker",
				none: "not enough sessions",
			};
			const lines = muscleTrends(summaries(book), today).map(
				(m) =>
					`- ${MUSCLE_LABEL[m.muscle]}: ${m.change == null ? "" : `${signed(m.change)}, `}${reading[m.tone]}${m.lifts.length ? ` (${m.lifts.map((l) => `${l.summary.name} ${signed(l.change)}${l.summary.inPlan ? "" : ", not in the plan"}`).join("; ")})` : " (no lift logged)"}`,
			);
			return ok(
				`Change of the estimated 1-rep max over 4 weeks, per muscle (average of its lifts, weighted by planned sets; deloads left out). A calculation of the app, nobody's words.\n${lines.join("\n")}`,
			);
		},
	);

	register(
		"get_leaderboard",
		{
			description:
				"The leaderboards between the people of the app who joined them, as this person sees them in Progress, Board: Discipline (sessions done out of sessions planned, this week and the weeks before) and Strength (DOTS points, relative to body weight). Only the top places and the person's own rank are given. Joining, changing the name shown and leaving are done in the app.",
			inputSchema: {},
			annotations: READ,
		},
		async () => ok(boardText(await boardFor(me))),
	);

	register(
		"start_workout",
		{
			description:
				"Start a workout for a plan day (default: the day due today), with the planned exercises and empty sets, like tapping Start. One workout is open at a time: the same day already open is returned as it is. `date` opens a session done on an earlier day and never logged, to fill with log_sets and close with finish_workout.",
			inputSchema: {
				day: z
					.string()
					.min(2)
					.optional()
					.describe("Plan day name or weekday (default: the day due today)"),
				date: DATE.optional().describe(
					"The day the session was done, when it is logged after the fact (YYYY-MM-DD, not in the future). Default: today.",
				),
			},
			annotations: WRITE,
		},
		async ({ day, date }) => {
			if (date && date > today)
				return fail(
					`${date} is in the future (today is ${today}): a workout is logged the day it is done or after.`,
				);
			let lead = "Started.";
			return write(
				(book, c) => {
					if (!planDays().length) return fail(NO_PLAN_LINE);
					const past = date && date < c.today ? date : undefined;
					let d: PlanDay | undefined;
					if (day) {
						const hit = findDay(day);
						if (typeof hit === "string") return fail(hit);
						d = hit;
					} else if (past) {
						const wd = weekdayOf(past);
						d = planDays().find((x) => x.weekday === wd);
						if (!d)
							return fail(
								`No plan day falls on a ${WEEKDAY[wd]} (${past}): say which day was done. Days: ${planDays()
									.map((x) => `${x.name} (${WEEKDAY[x.weekday]})`)
									.join(", ")}.`,
							);
					} else d = nextDay(book, c.today)?.day;
					if (!d) return fail(NO_PLAN_LINE);
					const open = activeWorkout(book);
					if (open) {
						// no day asked for: "start my workout" with one open means that one
						if (
							(!day && !past) ||
							(open.dayId === d.id && open.date === (past ?? c.today))
						) {
							lead = "Already open, nothing was changed.";
							return book;
						}
						const n = open.entries.reduce(
							(k, e) => k + e.sets.filter((x) => x.done).length,
							0,
						);
						return fail(
							`Another workout is open: ${open.date} ${dayName(open)}, ${n} set${n === 1 ? "" : "s"} done. One workout is open at a time: finish it (finish_workout), or delete it if it was opened by mistake (delete_workout with ${open.id}, ask first), then start ${d.name}.`,
						);
					}
					if (past) {
						const same = liveWorkouts(book).find(
							(x) => x.date === past && x.dayId === d?.id,
						);
						if (same)
							return fail(
								`${d.name} is already logged on ${past} (workout ${same.id}). To add to it, reopen_workout then log_sets.`,
							);
						lead = `Opened for ${past}: log what was done with log_sets, then finish_workout (duration_min if the person knows how long it took).`;
					}
					return actions.startWorkout(
						book,
						d.id,
						c,
						// noon that day: the log stays in the order the sessions were done
						past
							? { date: past, startedAt: Date.parse(`${past}T12:00:00Z`) }
							: undefined,
					).book;
				},
				(book) => {
					const w = activeWorkout(book);
					return w
						? `${lead}\n${workoutText(book, w)}${nextUp(book, w)}`
						: "Not started.";
				},
			);
		},
	);

	/** Sets logged into one exercise, in order (the next sets not done, then new ones). */
	const logInto = (
		book: Logbook,
		w: Workout,
		e: EntryLog,
		sets: z.infer<typeof SETS>,
		c: Clock,
	): Logbook | string => {
		const ex = planFor(e.key, e.name);
		const loadless = ex?.progression === "bodyweight" || ex?.unit === "secs";
		const target = suggestFor(book, e.key, e.name, {
			deload: w.deload,
			exclude: w.id,
			day: dayById(w.dayId),
		});
		let b = book;
		let lastW = e.sets.filter((s) => s.done).at(-1)?.w ?? null;
		for (const s of sets) {
			const cur = b.workouts[w.id].entries.find((x) => x.id === e.id);
			if (!cur) break;
			let slot = cur.sets.find((x) => !x.done);
			if (!slot) {
				b = actions.addSet(b, w.id, e.id, c);
				slot = b.workouts[w.id].entries.find((x) => x.id === e.id)?.sets.at(-1);
			}
			if (!slot) break;
			const weight =
				(s.weight === undefined ? null : toKg(s.weight)) ??
				lastW ??
				target.weight ??
				(loadless ? 0 : null);
			if (weight == null)
				return `Give the weight for ${e.name}: no earlier set and no target to take it from. Nothing was logged.`;
			lastW = weight;
			// started as assisted because the last time was: the first weight says which it is today
			if (
				ex?.progression === "bodyweight" &&
				weight &&
				Boolean(cur.assisted) !== weight < 0 &&
				cur.sets.every((x) => !x.w)
			)
				b = actions.setAssisted(b, w.id, e.id, weight < 0, c.now);
			b = actions.updateSet(
				b,
				w.id,
				e.id,
				slot.id,
				{
					done: true,
					w: weight,
					reps: s.reps,
					rir: s.rir ?? null,
					...(s.warmup ? { warm: true } : {}),
				},
				c.now,
			);
		}
		return b;
	};
	/** When a workout finished from here ended: now, or with no duration when it is logged after the fact. */
	const endOf = (w: Workout, c: Clock, minutes?: number) =>
		minutes != null
			? w.startedAt + minutes * 60000
			: w.date < c.today
				? w.startedAt
				: c.now;
	const finishedLine = (book: Logbook, w: Workout) => {
		const done = w.entries.filter((e) => workSets(e).length);
		const sets = done.reduce((n, e) => n + workSets(e).length, 0);
		const min = minutesOf(w);
		const names = new Set(done.flatMap((e) => [e.key, e.name]));
		const skipped = (dayById(w.dayId)?.exercises ?? [])
			.filter(
				(x) =>
					!names.has(x.key) && !names.has(x.name) && !names.has(x.alt.name),
			)
			.map((x) => x.name);
		return `Finished: ${w.date} ${dayName(w)}, ${sets} set${sets === 1 ? "" : "s"} over ${done.length} exercise${done.length === 1 ? "" : "s"}${min}.${recordsIn(book, w)}${skipped.length ? ` Not done from the plan: ${skipped.join(", ")}.` : ""}`;
	};

	register(
		"log_sets",
		{
			description: `Log sets done, in order: they fill the next sets not done yet of the exercise, and add sets when more are given. One exercise (exercise + sets) or several at once (exercises: a whole session told in one message); finish: true also ends the workout. Weight in ${unit()} (bodyweight lifts: added load, 0 = bodyweight, negative = assistance; holds: reps = seconds). The weight can be left out to repeat the last set's weight, or take the app's target. Works on the open workout, whether it was started here or on the phone, and the phone can keep logging at the same time.`,
			inputSchema: {
				workout: W,
				exercise: EX.optional(),
				sets: SETS.optional(),
				exercises: z
					.array(
						z.object({
							exercise: EX,
							sets: SETS,
							note: z.string().max(500).optional(),
						}),
					)
					.min(1)
					.max(12)
					.optional()
					.describe(
						"Several exercises in one call, instead of exercise + sets. Nothing is logged if one name is not found.",
					),
				finish: z
					.boolean()
					.optional()
					.describe(
						"true: finish the workout after logging (the person said the session is over)",
					),
			},
			annotations: WRITE,
		},
		async ({ workout, exercise, sets, exercises, finish }) => {
			const list =
				exercises ??
				(exercise && sets ? [{ exercise, sets, note: undefined }] : []);
			if (!list.length)
				return fail(
					"Give exercise and sets, or exercises (a list of exercise + sets).",
				);
			return act(workout, (book, w, c, say) => {
				// every name first: a whole session is logged, or nothing
				const found: {
					e: EntryLog;
					sets: z.infer<typeof SETS>;
					note?: string;
				}[] = [];
				const bad: { name: string; why: string }[] = [];
				for (const x of list) {
					const e = findEntry(w, x.exercise);
					if (typeof e === "string") bad.push({ name: x.exercise, why: e });
					else found.push({ e, sets: x.sets, note: x.note });
				}
				if (bad.length) {
					const inPlan = bad.flatMap((x) => planExercise(x.name)?.name ?? []);
					return fail(
						`Nothing was logged. ${bad.map((x) => x.why).join(" ")}${inPlan.length ? ` ${inPlan.join(", ")} ${inPlan.length === 1 ? "is" : "are"} in the plan: add_exercise puts ${inPlan.length === 1 ? "it" : "them"} in this workout.` : ""} An exercise done in place of a planned one: swap_exercise with to.`,
					);
				}
				let b = book;
				const lines: string[] = [];
				for (const x of found) {
					const e = x.e;
					// the entry as it is now: an earlier item of the list may have filled it
					const cur = b.workouts[w.id].entries.find((y) => y.id === e.id) ?? e;
					const before = cur.sets.filter((y) => y.done).length;
					const out = logInto(b, b.workouts[w.id], cur, x.sets, c);
					if (typeof out === "string") return fail(out);
					b = out;
					if (x.note != null)
						b = actions.setEntryNote(b, w.id, e.id, x.note, c.now);
					const now = b.workouts[w.id].entries.find((y) => y.id === e.id);
					const ex = planFor(e.key, e.name);
					lines.push(
						`${e.name} ${(now?.sets ?? [])
							.filter((y) => y.done)
							.slice(before)
							.map(
								(y) =>
									`${fmtSet(y, ex)}${y.rir == null ? "" : ` @${y.rir} RIR`}`,
							)
							.join(", ")}`,
					);
				}
				if (finish && !w.endedAt)
					b = actions.finishWorkout(b, w.id, c.now, endOf(w, c));
				const after = b.workouts[w.id];
				const touched = found.map((x) => x.e.name);
				say(
					`Logged: ${lines.join(" | ")}.${finish ? ` ${finishedLine(b, after)}` : recordsIn(b, after, touched)}`,
					finish ? undefined : touched,
				);
				return b;
			});
		},
	);

	register(
		"edit_set",
		{
			description:
				"Change one set of an exercise (numbered from 1 as get_workout shows them): weight, reps, reps in reserve, warm-up or not, or untick it (done: false).",
			inputSchema: {
				workout: W,
				exercise: EX,
				set: z.number().int().min(1).max(30),
				weight: z.number().min(-450).max(1100).optional(),
				reps: z.number().int().min(0).max(600).optional(),
				rir: z.number().int().min(0).max(10).nullable().optional(),
				warmup: z.boolean().optional(),
				done: z.boolean().optional(),
			},
			annotations: WRITE,
		},
		async ({ workout, exercise, set, weight, reps, rir, warmup, done }) =>
			act(workout, (book, w, c, say) => {
				const e = findEntry(w, exercise);
				if (typeof e === "string") return fail(e);
				const s = e.sets[set - 1];
				if (!s)
					return fail(
						`${e.name} has ${e.sets.length} set${e.sets.length === 1 ? "" : "s"}: there is no set ${set}. add_set or log_sets adds one.`,
					);
				const patch: Partial<SetLog> = {};
				if (weight !== undefined) patch.w = toKg(weight);
				if (reps !== undefined) patch.reps = reps;
				if (rir !== undefined) patch.rir = rir;
				if (warmup !== undefined) patch.warm = warmup;
				if (done !== undefined) patch.done = done;
				if (!Object.keys(patch).length)
					return fail(
						"Give what to change: weight, reps, rir, warmup or done.",
					);
				say(`Changed set ${set} of ${e.name}.`, [e.name]);
				return actions.updateSet(book, w.id, e.id, s.id, patch, c.now);
			}),
	);

	register(
		"add_set",
		{
			description:
				"Add one empty set to an exercise of the open workout (it starts with the last set's weight). To add a set already done, log_sets does both.",
			inputSchema: { workout: W, exercise: EX },
			annotations: WRITE,
		},
		async ({ workout, exercise }) =>
			act(workout, (book, w, c, say) => {
				if (w.endedAt)
					return fail(
						"This workout is finished, and a finished workout only keeps sets done: log_sets adds a set with its weight and reps (or reopen_workout first).",
					);
				const e = findEntry(w, exercise);
				if (typeof e === "string") return fail(e);
				say(`Added an empty set to ${e.name}.`, [e.name]);
				return actions.addSet(book, w.id, e.id, c);
			}),
	);

	register(
		"remove_set",
		{
			description:
				"Remove one set of an exercise (numbered from 1). Default: its last set.",
			inputSchema: {
				workout: W,
				exercise: EX,
				set: z.number().int().min(1).max(30).optional(),
			},
			annotations: DELETE,
		},
		async ({ workout, exercise, set }) =>
			act(workout, (book, w, c, say) => {
				const e = findEntry(w, exercise);
				if (typeof e === "string") return fail(e);
				const s = set ? e.sets[set - 1] : e.sets.at(-1);
				if (!s)
					return fail(
						`${e.name} has ${e.sets.length} set${e.sets.length === 1 ? "" : "s"}${set ? `: there is no set ${set}` : ""}.`,
					);
				say(
					`Removed set ${set ?? e.sets.length} of ${e.name}${s.done ? ` (${fmtSet(s, planFor(e.key, e.name))})` : ""}.`,
					[e.name],
				);
				return actions.removeSet(book, w.id, e.id, s.id, c.now);
			}),
	);

	/** An exercise of the plan in use, on any day, by its name or its alternative's. */
	const planExercise = (
		q: string,
	): { key: string; name: string; sets: number } | null => {
		const n = norm(q);
		const all = planExercises();
		const main =
			all.find((x) => norm(x.name) === n) ??
			all.find((x) => norm(x.name).includes(n));
		if (main) return { key: main.key, name: main.name, sets: main.sets };
		const alt = all.find((x) => norm(x.alt.name) === n);
		return alt ? { key: alt.key, name: alt.alt.name, sets: alt.sets } : null;
	};

	register(
		"swap_exercise",
		{
			description:
				"Swap an exercise of a workout for another one done in its place: the plan's alternative by default (or back to the planned exercise), or any exercise named in `to` (the machine was taken). Sets already done stay with the first exercise; the sets left move to the other, which keeps the slot's sets, reps and effort.",
			inputSchema: {
				workout: W,
				exercise: EX,
				to: z
					.string()
					.min(2)
					.max(60)
					.optional()
					.describe(
						"The exercise done instead, by name. Default: the plan's alternative for this slot.",
					),
			},
			annotations: WRITE,
		},
		async ({ workout, exercise, to }) =>
			act(workout, (book, w, c, say) => {
				const e = findEntry(w, exercise);
				if (typeof e === "string") return fail(e);
				const slot = planFor(e.key);
				if (!slot)
					return fail(
						`${e.name} is not a slot of the plan any more, so it has no alternative to swap to.`,
					);
				// the name as the plan writes it, when the plan knows the exercise
				const known = to ? planExercise(to) : null;
				const name = to
					? norm(to) === norm(slot.name)
						? slot.name
						: norm(to) === norm(slot.alt.name)
							? slot.alt.name
							: slot.harder && norm(to) === norm(slot.harder)
								? slot.harder
								: (known?.name ?? to.trim())
					: undefined;
				if (name && norm(name) === norm(e.name))
					return fail(`This slot is already ${e.name}.`);
				const next = actions.swapExercise(
					book,
					w.id,
					e.id,
					c,
					name ? { name } : undefined,
				);
				const kept = e.sets.filter((x) => x.done).length;
				const now = next.workouts[w.id].entries.find(
					(x) => x.key === e.key && x.id !== e.id,
				);
				say(
					`Swapped: ${e.name} → ${now?.name ?? name ?? slot.alt.name}.${kept ? ` The ${kept} set${kept === 1 ? "" : "s"} done stay${kept === 1 ? "s" : ""} with ${e.name}.` : ""}`,
					[e.name, now?.name ?? ""],
				);
				return next;
			}),
	);

	register(
		"add_exercise",
		{
			description:
				"Add an exercise of the plan to the open workout when the day does not have it (a lift of another day done today), with its planned sets, empty: log_sets then fills them. Only exercises of the plan in use (or their alternatives): one done in place of a planned exercise is swap_exercise with `to`, and one that should be part of the plan is revise_plan.",
			inputSchema: { workout: W, exercise: EX },
			annotations: WRITE,
		},
		async ({ workout, exercise }) =>
			act(workout, (book, w, c, say) => {
				if (w.endedAt)
					return fail(
						"This workout is finished: reopen_workout first, then add the exercise.",
					);
				const ex = planExercise(exercise);
				if (!ex)
					return fail(
						`“${exercise}” is not in the plan in use, and a workout only holds the plan's exercises. Done in place of a planned exercise: swap_exercise with to: "${exercise}". To make it part of the plan: revise_plan (add). get_plan lists the plan's exercises.`,
					);
				if (w.entries.some((e) => norm(e.name) === norm(ex.name)))
					return fail(
						`${ex.name} is already in this workout: log_sets adds sets to it.`,
					);
				say(`Added ${ex.name} (${ex.sets} sets) to this workout.`, [ex.name]);
				return actions.addExercise(book, w.id, ex, c);
			}),
	);

	register(
		"set_assisted",
		{
			description:
				"Mark a bodyweight lift as done with assistance (or not). The weights of the sets not done yet change sign (negative = assistance).",
			inputSchema: { workout: W, exercise: EX, assisted: z.boolean() },
			annotations: WRITE,
		},
		async ({ workout, exercise, assisted }) =>
			act(workout, (book, w, c, say) => {
				const e = findEntry(w, exercise);
				if (typeof e === "string") return fail(e);
				say(`${e.name} is marked ${assisted ? "assisted" : "not assisted"}.`, [
					e.name,
				]);
				return actions.setAssisted(book, w.id, e.id, assisted, c.now);
			}),
	);

	register(
		"set_exercise_note",
		{
			description:
				'Write the note of an exercise in a workout ("Seat 4, felt it in the front delts"). An empty note removes it.',
			inputSchema: { workout: W, exercise: EX, note: z.string().max(500) },
			annotations: WRITE,
		},
		async ({ workout, exercise, note }) =>
			act(workout, (book, w, c, say) => {
				const e = findEntry(w, exercise);
				if (typeof e === "string") return fail(e);
				say(
					note.trim()
						? `Note saved on ${e.name}.`
						: `Note removed from ${e.name}.`,
					[e.name],
				);
				return actions.setEntryNote(book, w.id, e.id, note, c.now);
			}),
	);

	register(
		"finish_workout",
		{
			description:
				"Finish the open workout (or the one named). Sets never done are dropped: the log keeps what was done. The answer says what was logged, the personal records and what was skipped from the plan.",
			inputSchema: {
				workout: W,
				duration_min: z
					.number()
					.int()
					.min(1)
					.max(600)
					.optional()
					.describe(
						"How long the session took, for one logged after the fact. Default: from its start until now, or unknown for a past day.",
					),
			},
			annotations: WRITE,
		},
		async ({ workout, duration_min }) =>
			act(workout, (book, w, c, say) => {
				if (w.endedAt)
					return fail(
						`This workout is already finished (${w.date} ${dayName(w)}). reopen_workout opens it again to add or fix sets.`,
					);
				const next = actions.finishWorkout(
					book,
					w.id,
					c.now,
					endOf(w, c, duration_min),
				);
				say(finishedLine(next, next.workouts[w.id]));
				return next;
			}),
	);

	register(
		"reopen_workout",
		{
			description: "Open a finished workout again, to add or fix sets.",
			inputSchema: {
				workout: z.string().min(4).describe("Workout id or date"),
			},
			annotations: WRITE,
		},
		async ({ workout }) =>
			act(workout, (book, w, c) => {
				const open = activeWorkout(book);
				if (open && open.id !== w.id)
					return fail(
						`Another workout is open (${open.date} ${dayName(open)}): finish it first.`,
					);
				return actions.reopenWorkout(book, w.id, c.now);
			}),
	);

	register(
		"delete_workout",
		{
			description:
				"Delete a workout from the log. It can be put back with restore_workout. Ask the person first.",
			inputSchema: {
				workout: z.string().min(4).describe("Workout id or date"),
			},
			annotations: DELETE,
		},
		async ({ workout }) =>
			act(workout, (book, w, c, say) => {
				say(
					`Deleted ${w.date} ${dayName(w)} (restore_workout with ${w.id} puts it back).`,
				);
				return actions.deleteWorkout(book, w.id, c.now);
			}),
	);

	register(
		"restore_workout",
		{
			description: "Put back a deleted workout.",
			inputSchema: {
				workout: z.string().min(4).describe("Workout id or date"),
			},
			annotations: WRITE,
		},
		async ({ workout }) =>
			act(
				workout,
				(book, w, c) =>
					actions.restoreWorkout(book, { ...w, deleted: undefined }, w, c.now),
				{ deleted: true },
			),
	);

	// ---- body ----

	const bodyOn = (book: Logbook, date: string, deleted: boolean) =>
		Object.values(book.body)
			.filter((b) => b.date === date && Boolean(b.deleted) === deleted)
			.sort((a, b) => b.updatedAt - a.updatedAt)[0] as BodyLog | undefined;
	const bodyLine = (b?: BodyLog) =>
		b
			? `${b.date}: ${b.weight != null ? fmtBody(b.weight) : ""}${b.waist != null ? `${b.weight != null ? ", " : ""}waist ${fmtNum(fromCm(b.waist))} ${lengthUnit()}` : ""}`
			: "nothing";

	const FOOD_DELETE = `${WEIGHT_IN_FOOD} A weigh-in is corrected or deleted there. Nothing was changed here.`;

	register(
		"log_body",
		{
			description: `Log a morning weigh-in (${bodyUnit()}) and/or waist (${lengthUnit()}) for a date (default: today). One record per date: a second weigh-in the same day replaces the first.`,
			inputSchema: {
				date: DATE.optional(),
				weight: z.number().min(25).max(770).optional(),
				waist: z.number().min(12).max(250).optional(),
			},
			annotations: WRITE,
		},
		async ({ date, weight, waist }) => {
			if (weight == null && waist == null)
				return fail("Give a weight, a waist, or both.");
			const d = date ?? today;
			const kg = weight == null ? undefined : toKg(weight, bodyUnit());
			const cm = waist == null ? undefined : toCm(waist);
			// the weight is the food app's: never a second copy here; a waist is still this app's
			if (fromFood && weight != null) {
				if (waist == null)
					return fail(
						`${WEIGHT_IN_FOOD} Nothing was saved: log ${weight} ${bodyUnit()} in the food app, then show_body_weight here shows it.`,
					);
				return write(
					(book, c) => actions.logBody(book, d, { waist: cm }, c),
					(book, changed) =>
						`${changed ? "Logged the waist only." : NOTHING} ${bodyLine(bodyOn(book, d, false))}. ${WEIGHT_IN_FOOD} The weight was not saved: log ${weight} ${bodyUnit()} in the food app.`,
				);
			}
			return write(
				(book, c) =>
					actions.logBody(
						book,
						d,
						{
							...(kg != null ? { weight: kg } : {}),
							...(cm != null ? { waist: cm } : {}),
						},
						c,
					),
				(book, changed) =>
					`${changed ? "Logged." : NOTHING} ${bodyLine(bodyOn(book, d, false))}`,
			);
		},
	);

	register(
		"delete_body",
		{
			description: "Delete the weigh-in of a date. restore_body puts it back.",
			inputSchema: { date: DATE },
			annotations: DELETE,
		},
		async ({ date }) =>
			write(
				(book, c) => {
					const r = bodyOn(book, date, false);
					if (fromFood && r?.waist == null) return fail(FOOD_DELETE);
					return r
						? actions.deleteBody(book, r.id, c.now)
						: fail(`No weigh-in on ${date}.`);
				},
				() => `Deleted the weigh-in of ${date}.`,
			),
	);

	register(
		"restore_body",
		{
			description: "Put back a deleted weigh-in.",
			inputSchema: { date: DATE },
			annotations: WRITE,
		},
		async ({ date }) =>
			write(
				(book, c) => {
					const r = bodyOn(book, date, true);
					if (fromFood && r?.waist == null) return fail(FOOD_DELETE);
					return r
						? actions.restoreBody(book, r.id, c.now)
						: fail(`No deleted weigh-in on ${date}.`);
				},
				(book, changed) =>
					`${changed ? "Restored." : `${NOTHING} Another one was logged for that day since:`} ${bodyLine(bodyOn(book, date, false))}`,
			),
	);

	// ---- settings ----

	const nextDeload = () => {
		const info = deloadInfo(today);
		return info ? `Next planned: ${info.next}.` : "None is planned.";
	};

	register(
		"set_deload",
		{
			description:
				"Start a deload week (lighter by what the plan says: a part of the usual weight, fewer sets) until the date given, or for the app's default: the 7 days from today or from the planned deload. Or end the one running.",
			inputSchema: {
				action: z.enum(["start", "end"]),
				until: DATE.optional().describe("Last day of the deload (start only)"),
			},
			annotations: WRITE,
		},
		async ({ action, until }) =>
			write(
				(book, c) => {
					if (action === "end")
						return actions.setDeload(book, undefined, c.now);
					// the app offers "Start it" when the deload is due or within a week (from the planned
					// date then); started earlier than that, it runs the 7 days from today
					const info = deloadInfo(c.today);
					const from =
						info && info.days > 0 && info.days <= 7 ? info.next : c.today;
					const end = until ?? addDays(from, 6);
					return actions.setDeload(book, end, c.now);
				},
				(book, changed) =>
					`${changed ? "" : `${NOTHING} `}${
						book.settings.deloadUntil && book.settings.deloadUntil >= today
							? `Deload on until ${book.settings.deloadUntil}. Workouts started until then: ${lighterWeekText()}.`
							: `No deload running. ${nextDeload()}`
					}`,
			),
	);

	register(
		"set_settings",
		{
			description:
				"App settings stored with the logbook: the rest timer sound.",
			inputSchema: { rest_sound: z.boolean() },
			annotations: WRITE,
		},
		async ({ rest_sound }) =>
			write(
				(book, c) => actions.setRestSound(book, rest_sound, c.now),
				(book, changed) =>
					`${changed ? "" : `${NOTHING} `}Rest timer sound ${book.settings.restSound === false ? "off" : "on"}.`,
			),
	);

	// ---- plans ----
	// The plan tools of the in-app coach build and check a plan (app-tools.server.ts). There the plan
	// waits on a card with a "Use this plan" button; here it waits as a draft on the server, and a
	// change the person asked for in so many words can go in use in the same call.

	const storedPlans = (book: Logbook) =>
		Object.values(book.plans ?? {}).filter((p) => !p.deleted);

	/** The plan in use, as the plan tools write one; empty when there is none. */
	const inUse = (): Draft["plan"] => {
		adopt(book0);
		const p = activePlan();
		return {
			id: p?.id ?? "",
			name: planLabel(p),
			summary: p?.summary,
			days: planDays(),
			rules: planRules(),
			...planSettings(p),
			firstDeload: firstDeloadOf(p),
		};
	};
	/** What a day trains, without its wording (cues, sources): two days with the same train the same. */
	const training = (d: PlanDay) =>
		JSON.stringify([
			d.name,
			d.weekday,
			d.focus,
			d.exercises.map((e) => [
				e.name,
				e.sets,
				e.repMin,
				e.repMax,
				e.unit ?? "",
				e.rest,
				e.effort,
				e.progression,
				e.step,
				e.muscles,
				e.alt.name,
			]),
		]);
	const changedDays = (from: { days: PlanDay[] }, to: { days: PlanDay[] }) =>
		to.days.filter((d) => {
			const o =
				from.days.find((x) => x.id === d.id) ??
				from.days.find((x) => x.name === d.name);
			return !o || training(o) !== training(d);
		});
	const dayIn = (from: { days: PlanDay[] }, d: PlanDay) =>
		from.days.find((x) => x.id === d.id) ??
		from.days.find((x) => x.name === d.name);
	/** Days that hold the same exercises in another order (the set-by-set diff does not see it). */
	const reordered = (from: { days: PlanDay[] }, to: { days: PlanDay[] }) =>
		to.days
			.filter((d) => {
				const o = dayIn(from, d);
				if (!o) return false;
				const a = o.exercises.map((e) => e.name);
				const b = d.exercises.map((e) => e.name);
				return (
					a.join("|") !== b.join("|") &&
					[...a].sort().join("|") === [...b].sort().join("|")
				);
			})
			.map(
				(d) =>
					`${d.name}: new order (${d.exercises.map((e) => e.name).join(", ")})`,
			);
	const diffOf = (from: { days: PlanDay[] }, to: Draft["plan"]) =>
		[
			...versionDiff({ ...inUse(), ...from }, to).lines,
			...reordered(from, to),
		].join("; ");
	const against = (plan: Draft["plan"]) =>
		diffOf(inUse(), plan) || "the same training (only wording differs)";
	const restOf = (r: [number, number]) => {
		const one = (x: number) => (x % 60 ? `${x} s` : `${x / 60} min`);
		return r[0] === r[1]
			? one(r[0])
			: r[0] % 60 || r[1] % 60
				? `${r[0]}–${r[1]} s`
				: `${r[0] / 60}–${r[1] / 60} min`;
	};
	/** Days as the person would be told them: what to do, without cues and sources (get_plan detail: "full"). */
	const compactDays = (list: PlanDay[]) =>
		list
			.map(
				(d) =>
					`${cap(WEEKDAY[d.weekday])} · ${d.name} (${d.focus})\n${d.exercises
						.map(
							(e) =>
								`  - ${e.name}: ${e.sets} × ${e.repMin}–${e.repMax}${e.unit === "secs" ? " s" : ""}, ${e.effort}, rest ${restOf(e.rest)}, ${e.progression} progression, ${e.muscles.join("/")}; alternative ${e.alt.name}`,
						)
						.join("\n")}`,
			)
			.join("\n");
	/** The stored plans other than the one in use, newest first, told apart by their date and id. */
	const otherPlans = (book: Logbook) => {
		const now = activePlan();
		return storedPlans(book)
			.filter((p) => p.id !== now?.id)
			.sort((a, b) => b.updatedAt - a.updatedAt);
	};
	const answers = startAnswers(me.answers);
	const starting = () => startingPlans(answers);
	/** What a starting plan does not have because they refuse it, and what the app could not read. */
	const refusals = (p: StartingPlan) => {
		const unknown = unknownRefusals(answers.excluded);
		return `${p.leftOut.length ? ` Left out, as they said no to them: ${p.leftOut.join(", ")}.` : ""}${unknown.length ? ` They also said no to ${unknown.join(", ")}: no exercise here has that name, so read the plan with them.` : ""}`;
	};
	const planTag = (p: StoredPlan) =>
		`“${planLabel(p)}” (saved ${onDay(p.updatedAt)}, id ${p.id})`;
	/** A plan tool's answer for the assistant: what happened to the plan, what changed, the changed days in full. */
	const planReport = (
		o: AppOutcome,
		plan: Draft["plan"],
		before: { days: PlanDay[] },
		lead: string,
		tail = "",
	) => {
		const days = changedDays(before, plan);
		const text = forAssistant(o.text, coach)
			.replace(
				/The plan is on screen with “Use this plan” and “Ask for changes”\./,
				lead,
			)
			// the Applied line already says it (a new order, a wording)
			.replace(/\nChanged since the draft before this call: nothing\./, "")
			.replace(/\nCorrected by the app: *(?=\n|$)/, "");
		return `${text}${days.length ? `\n\n${days.length === plan.days.length ? "The plan now" : days.length === 1 ? "The day that changed, as it is now" : "The days that changed, as they are now"} (get_plan with detail: "full" adds cues and sources):\n${compactDays(days)}` : ""}${tail}`;
	};
	const draftNote = (d: Draft) =>
		`“${d.plan.name}”, saved ${onDay(d.at)} (${agoText(d.at)})`;
	const openNote = () => {
		const w = activeWorkout(book0);
		return w
			? `\nThe workout open now (${dayName(w)}) keeps the exercises it was started with: the plan applies from the next one.`
			: "";
	};
	/**
	 * Puts a plan in use (the action of "Use this plan"); the text names the version it replaces.
	 * `direct`: a change applied in one call. Several in a row would leave a pile of versions with
	 * the same name in the app, so the versions such changes made earlier are put away (marked
	 * deleted, never erased) unless a workout was done under them or they are the one just replaced:
	 * going back one step, and back to any plan that was trained under, stays possible.
	 */
	const useNow = async (plan: Draft["plan"], direct = false) => {
		let prev = null as StoredPlan | null;
		const res = await write(
			(book, c) => {
				prev = activePlan();
				const next = actions.applyPlan(
					book,
					{ ...plan, createdAt: c.now, updatedAt: c.now, direct },
					c.now,
				).book;
				if (!direct) return next;
				const trained = new Set(
					Object.values(next.workouts).map((w) => w.planId ?? ""),
				);
				const plans = { ...next.plans };
				for (const p of Object.values(plans))
					if (
						p.direct === true &&
						!p.deleted &&
						p.id !== plan.id &&
						p.id !== prev?.id &&
						!trained.has(p.id)
					)
						plans[p.id] = {
							...p,
							deleted: true,
							updatedAt: later(c.now, p.updatedAt),
						};
				return { ...next, plans };
			},
			() => "ok",
		);
		return {
			failed: res.isError ? res : null,
			before: prev
				? `${planTag(prev)}: select_plan with this id goes back to it`
				: `there was no plan before: select_plan "none" goes back to that`,
		};
	};

	register(
		"get_plan",
		{
			description: DESCRIPTIONS.get_plan,
			inputSchema: {
				detail: z
					.enum(["full"])
					.optional()
					.describe(
						'"full" adds, for each exercise, its cue, its progression step and the source it rests on (to explain why an exercise is there). Default: what to do, enough to change the plan.',
					),
			},
			annotations: READ,
		},
		async ({ detail }) => {
			const now = inUse();
			const p = activePlan();
			const others = otherPlans(book0);
			// said here whatever the detail asked: a plan never leans on words they took back
			const changed = viewsChanged(now, coach);
			const goal = [
				p?.goal ? `Goal: ${p.goal}.` : "",
				p?.priority?.length ? `Priority: ${p.priority.join(", ")}.` : "",
			]
				.filter(Boolean)
				.join(" ");
			const stored = others.length
				? `Other stored plans, newest first (select_plan takes a name or an id): ${others.map(planTag).join("; ")}.`
				: "No other stored plan.";
			const head = p
				? `PLAN IN USE: ${now.name}${now.summary ? ` (${now.summary})` : ""}\n${now.days.length} training days a week. ${settingsText(now)}${goal ? ` ${goal}` : ""}\n${detail === "full" ? linkTokens(planText(now.days, coach), coach) : compactDays(now.days)}\nRules: ${(now.rules ?? []).map((r) => (detail === "full" ? linkTokens(ruleText(r, coach), coach) : `${r.title}: ${r.body}`)).join(" | ") || "none"}${changed.length ? `\nTo tell the person: ${linkTokens(changed.join(" "), coach)}` : ""}\n${stored}`
				: `${NO_PLAN} is in use. Make one with the person (propose_plan), or start from a plain one that nobody signs (select_plan with starting: true): ${starting()
						.map(
							(s) =>
								`“${s.name}” (${s.summary}${s.suggested ? " It fits the days they said." : ""}${refusals(s)})`,
						)
						.join("; ")}.\n${stored}`;
			if (!draft) return ok(`${head}\n\nNo draft waiting.`);
			const days = changedDays(now, draft.plan);
			return ok(
				`${head}\n\nDRAFT ${draftNote(draft)}: NOT in use. What it changes against the plan in use: ${against(draft.plan)}.${days.length ? `\nIts day${days.length === 1 ? "" : "s"} that differ:\n${compactDays(days)}` : ""}\nrevise_plan without apply edits this draft, apply_plan puts it in use once the person agrees, discard_draft drops it.`,
			);
		},
	);

	register(
		"propose_plan",
		{
			description: DESCRIPTIONS.propose_plan,
			inputSchema: schemaOf("propose_plan"),
			annotations: WRITE,
		},
		async (args) => {
			const { res, o, plan } = await runApp(app, "propose_plan", args);
			if (!plan) return res;
			await writeDraft(me, plan);
			adopt(book0);
			return ok(
				planReport(
					o,
					plan,
					inUse(),
					`Saved as the DRAFT “${plan.name}”: NOT in use yet. Show it to the person in a compact form (days, exercises, sets × reps, rest), then call apply_plan once they agree.`,
					`\n${settingsText(plan)}\nRules: ${(plan.rules ?? []).map((r) => `${r.title}: ${r.body}`).join(" | ")}`,
				),
			);
		},
	);

	register(
		"revise_plan",
		{
			description: DESCRIPTIONS.revise_plan,
			inputSchema: {
				...schemaOf("revise_plan"),
				apply: z
					.boolean()
					.optional()
					.describe(
						"true: put the result in use at once. Only when the person asked for exactly these changes in their own words (their request is the yes), never for changes you suggest. It changes the plan in use and leaves a waiting draft alone.",
					),
				base: z
					.enum(["draft", "in_use"])
					.optional()
					.describe(
						'What the operations start from. Default: with apply, the plan in use; without, the draft when one is waiting, else the plan in use. "in_use" starts a new draft from the plan in use; "draft" with apply puts the whole draft in use with these operations (only when the person agreed to the draft).',
					),
			},
			annotations: WRITE,
		},
		async ({ apply, base, ...args }) => {
			if (base === "draft" && !draft)
				return fail(
					"There is no draft: leave base out (the operations start from the plan in use).",
				);
			// a change put in use at once is a change to the plan in use, whatever draft waits;
			// without apply, the work goes on where it was left: on the draft
			const onDraft =
				draft && (base === "draft" || (!base && !apply)) ? draft : null;
			const before = onDraft ? onDraft.plan : inUse();
			const { res, o, plan } = await runApp(
				onDraft ? app : toolsOn(null),
				"revise_plan",
				args,
			);
			if (!plan) return res;
			if (apply) {
				const used = await useNow(plan, true);
				if (used.failed) return used.failed;
				// the draft went in use with these operations: nothing waits any more
				if (onDraft) await writeDraft(me, null);
				// a draft that waits gets the same change, so that applying it later does not undo it
				let waiting = "";
				if (draft && !onDraft) {
					const same = await runApp(app, "revise_plan", args);
					if (same.plan) await writeDraft(me, same.plan);
					waiting = `\nA draft is still waiting (${draftNote(draft)}): ${same.plan ? "it got the same change, so applying it later keeps it" : "the change could not be made in it too, so applying that draft later would undo it"}. Ask the person whether they still want that draft (get_plan shows it; discard_draft drops it).`;
				}
				return ok(
					planReport(
						o,
						plan,
						before,
						`Done: the plan in use is now this one${onDraft ? " (the draft, with these operations)" : ""}. The version before is kept (${used.before}).`,
						`${openNote()}${waiting}`,
					),
				);
			}
			await writeDraft(me, plan);
			return ok(
				planReport(
					o,
					plan,
					before,
					`Saved as the DRAFT “${plan.name}”, built on ${onDraft ? `the draft of ${onDay(onDraft.at)}` : "the plan in use"}: NOT in use yet. Tell the person what it changes, then call apply_plan once they agree.`,
					`${onDraft ? `\nThe whole draft against the plan in use: ${against(plan)}.` : ""}${draft && !onDraft ? `\nIt replaces the draft ${draftNote(draft)}.` : ""}`,
				),
			);
		},
	);

	register(
		"apply_plan",
		{
			description:
				"Put the DRAFT plan (from propose_plan or revise_plan) in use, like tapping “Use this plan”. Today, the logger and the targets follow it from now on, and the plan before stays stored. Only once the person agreed to it.",
			inputSchema: {},
			annotations: WRITE,
		},
		async () => {
			const d = await readDraft(me);
			if (!d)
				return fail(
					"There is no draft plan. Change the plan with revise_plan (apply: true for a change the person asked for), build a new one with propose_plan, or pick a stored plan with select_plan.",
				);
			const changes = against(d.plan);
			const used = await useNow(d.plan);
			if (used.failed) return used.failed;
			await writeDraft(me, null);
			return ok(
				`Now using “${planLabel(activePlan())}”. Against the plan before: ${changes}. The plan before is kept (${used.before}).${openNote()}`,
			);
		},
	);

	register(
		"discard_draft",
		{
			description:
				"Drop the draft plan waiting on the server (a proposal the person did not want, or one left from an older conversation). The plan in use and the stored plans are not touched.",
			inputSchema: {},
			annotations: DELETE,
		},
		async () => {
			const d = await readDraft(me);
			if (!d) return ok("There was no draft.");
			await writeDraft(me, null);
			return ok(
				`Dropped the draft ${draftNote(d)}. The plan in use is unchanged: “${planLabel(activePlan())}”.`,
			);
		},
	);

	register(
		"select_plan",
		{
			description:
				'Use a plan already stored (by name or id), "none" to go without one, or, with starting: true, one of the plain starting points (get_plan lists them when there is no plan). Ask the person first.',
			inputSchema: {
				plan: z.string().min(2),
				starting: z
					.boolean()
					.optional()
					.describe(
						"true: `plan` names a plain starting point, not a stored plan. Tell the person nobody signs it",
					),
			},
			annotations: WRITE,
		},
		async ({ plan, starting: plain }) => {
			let started = null as StartingPlan | null;
			return write(
				(book, c) => {
					const q = norm(plan);
					if (plain) {
						const all = starting();
						const hit =
							all.find((p) => p.id === plan || norm(p.name) === q) ??
							all.find((p) => norm(p.name).includes(q));
						if (!hit)
							return fail(
								`No starting point “${plan}”. There are: ${all.map((p) => `“${p.name}”`).join(", ")}.`,
							);
						started = hit;
						return actions.applyPlan(book, asPlan(hit, c.now), c.now).book;
					}
					if (q === "none") return actions.selectPlan(book, undefined, c.now);
					const list = storedPlans(book).sort(
						(a, b) => b.updatedAt - a.updatedAt,
					);
					const hit =
						list.find((p) => p.id === plan) ??
						list.find((p) => norm(planLabel(p)) === q) ??
						list.find((p) => norm(p.name) === q) ??
						list.find((p) => norm(p.name).includes(q));
					if (!hit)
						return fail(
							`No stored plan “${plan}”. Plans: ${list.map(planTag).join("; ") || "none yet"}.`,
						);
					return actions.selectPlan(book, hit.id, c.now);
				},
				(_book, changed) => {
					const p = activePlan();
					if (!p)
						return changed
							? "No plan is in use any more. The stored ones are kept."
							: `${NOTHING} No plan is in use.`;
					return `${changed ? "Now using" : `${NOTHING} In use:`} ${planTag(p)}.${isStartingPlan(p.id) ? " It is an ordinary starting point that nobody signs: say so, and offer to adapt it." : ""}${started ? refusals(started) : ""}${openNote()}`;
				},
			);
		},
	);

	return list;
}

/** What the assistant can do for this person, on their logbook as it is now. */
export async function toolsFor(me: Me): Promise<Tool[]> {
	const [stored, draft, body, coach] = await Promise.all([
		readLogbook(me.db, me.owner),
		readDraft(me),
		bodyWeightSource(me.owner),
		coachOf(me),
	]);
	return buildTools({ me, stored, draft, body, coach });
}
