// Parity between the app and the MCP server: every action a person can take on their logbook
// (src/gym/actions.ts) names the MCP tool that does the same thing. The type makes a new action
// fail to compile until it is listed here; mcp-parity.test.ts checks that each tool really exists.
//
// What stays on the phone on purpose (no logbook change, so no action): the rest timer (a live
// countdown with a sound and a notification), the theme, manual sync, sign out, chat drafts and
// threads (the assistant has its own conversations), and the tappable question and choice cards (the assistant
// asks in plain text).

import type { ActionName } from "#/gym/actions";

export const PARITY: Record<ActionName, string> = {
	startWorkout: "start_workout",
	updateSet: "log_sets",
	addSet: "add_set",
	removeSet: "remove_set",
	swapExercise: "swap_exercise",
	// asked through the assistant only for now: the app has no button to add an exercise to a session
	addExercise: "add_exercise",
	setAssisted: "set_assisted",
	setEntryNote: "set_exercise_note",
	finishWorkout: "finish_workout",
	reopenWorkout: "reopen_workout",
	restoreWorkout: "restore_workout",
	deleteWorkout: "delete_workout",
	logBody: "log_body",
	deleteBody: "delete_body",
	restoreBody: "restore_body",
	setDeload: "set_deload",
	setRestSound: "set_settings",
	applyPlan: "apply_plan",
	selectPlan: "select_plan",
	undoPlan: "select_plan",
};

/** Reading and analysing: every screen of the app has a tool that gives the same numbers. */
export const READS: Record<string, string[]> = {
	Today: ["get_workout", "get_plan"],
	Workout: ["get_workout"],
	"Plan (days, rules, plans)": ["get_plan"],
	"Progress: Volume": ["show_weekly_volume"],
	"Progress: Lifts": [
		"get_muscle_progress",
		"show_lift_progress",
		"show_summary",
	],
	"Progress: Body": ["show_body_weight"],
	"Progress: History": ["show_sessions", "query_log"],
	// joining and leaving stay in the app: a person decides alone, on screen, what others see
	"Progress: Board": ["get_leaderboard"],
	"Exercise page": ["show_lift_progress", "query_log", "knowledge_exercise"],
	// the frame's, for every app that holds what someone said
	"Coach: what they said": [
		"knowledge_overview",
		"knowledge_search",
		"knowledge_quote",
		"knowledge_exercise",
	],
	"Coach: building a plan": ["propose_plan", "revise_plan", "apply_plan"],
};
