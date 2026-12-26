// The plan of the tests: an invented week that proves the app reads a plan, whatever it holds. Four days
// owed (Monday, Wednesday, Thursday, Friday), a bonus on Saturday, nothing on Tuesday and Sunday.

import type { Muscle, PlanDay, PlanExercise, StoredPlan } from "./program";
import type { Logbook } from "./types";

export const exercise = (
	key: string,
	name: string,
	muscles: Muscle[],
	more: Partial<PlanExercise> = {},
): PlanExercise => ({
	key,
	name,
	muscles,
	sets: 3,
	repMin: 7,
	repMax: 11,
	effort: "Stop 2 reps before failure",
	rest: [90, 150],
	progression: "double",
	step: 2,
	cue: "Slow on the way down.",
	alt: { name: `${name} on a machine` },
	...more,
});

const planDay = (
	id: string,
	name: string,
	weekday: number,
	exercises: PlanExercise[],
	more: Partial<PlanDay> = {},
): PlanDay => ({
	id,
	name,
	short: name,
	weekday,
	focus: `${name} work`,
	exercises,
	...more,
});

export const TEST_DAYS: PlanDay[] = [
	planDay("push", "Push", 1, [
		exercise("floor-press", "Floor Press", ["chest", "triceps"], { sets: 4 }),
		exercise("landmine", "Landmine Press", ["shoulders"]),
		exercise("pressdown", "Rope Pressdown", ["triceps"], { sets: 2 }),
	]),
	planDay("pull", "Pull", 3, [
		exercise("tbar", "T-Bar Row", ["back"]),
		exercise("chin", "Chin-Up", ["back", "biceps"], {
			progression: "bodyweight",
			alt: { name: "Band Pulldown" },
		}),
		exercise("curl", "Cable Curl", ["biceps"], { sets: 2 }),
	]),
	planDay("legs", "Legs", 4, [
		exercise("front-squat", "Front Squat", ["quads", "glutes"]),
		exercise("nordic", "Nordic Curl", ["hamstrings"], {
			progression: "bodyweight",
		}),
		exercise("wall-sit", "Wall Sit", ["quads"], {
			sets: 2,
			unit: "secs",
			repMin: 40,
			repMax: 70,
			progression: "time",
			step: 0,
		}),
	]),
	planDay(
		"whole",
		"Whole Body B",
		5,
		[
			exercise("trap-bar", "Trap Bar Deadlift", ["glutes", "hamstrings"]),
			exercise("dip", "Weighted Dip", ["chest", "triceps"], {
				progression: "bodyweight",
			}),
		],
		{ short: "Whole B" },
	),
	planDay(
		"extra",
		"Shoulders + Abs",
		6,
		[
			exercise("raise", "Cable Raise", ["shoulders"], {
				repMin: 12,
				repMax: 18,
			}),
		],
		{ short: "Delts", optional: true },
	),
];

export const testPlan = (
	id = "test-plan",
	days: PlanDay[] = TEST_DAYS,
): StoredPlan => ({ id, name: `Plan ${id}`, days, createdAt: 1, updatedAt: 1 });

/** The logbook of someone who uses the plan of the tests, chosen long before any date of a test. */
export const withPlan = (book: Logbook, plan = testPlan()): Logbook => ({
	...book,
	plans: { ...book.plans, [plan.id]: plan },
	settings: { ...book.settings, planId: plan.id, updatedAt: 1 },
});
