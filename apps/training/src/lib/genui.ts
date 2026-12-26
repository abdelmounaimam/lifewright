// Generative UI: the typed blocks the coach can put in an answer. The server builds them from the
// person's logbook (a snapshot, so an old answer keeps the numbers it talked about) and the client
// renders each kind with its own component (src/components/genui).

import type { Muscle, StoredPlan } from "#/gym/program";

export type Pt = { date: string; v: number; label?: string };

/** A lift's trend: estimated 1RM (or best hold) per session, one series per exercise. */
export type LiftChartBlock = {
	kind: "lift_chart";
	title: string;
	metric: "e1rm" | "top_set" | "volume";
	unit: string;
	series: {
		name: string;
		points: Pt[];
		best: number | null;
		/** change over the last 4 weeks, or since changeSince (fraction) */
		change: number | null;
		/** set when the change is read from this date instead of over 4 weeks */
		changeSince?: string;
		stalled: boolean;
		last: string | null;
		next?: string;
		/** a bodyweight lift: the estimate counts body weight plus the added load */
		bodyweight?: boolean;
	}[];
};

/** Body weight: each weigh-in and the 7-day average, with the weekly rate. */
export type BodyChartBlock = {
	kind: "body_chart";
	title: string;
	/** what the figures are counted in: the person's own unit, when the answer was given */
	unit: string;
	raw: Pt[];
	avg: Pt[];
	/** per week (negative: losing), in `unit` and in percent of body weight */
	rate: { perWeek: number; pctPerWeek: number } | null;
	verdict: string | null;
};

/** Hard sets per muscle for one or more weeks, against what the plan asks. */
export type VolumeBlock = {
	kind: "volume";
	title: string;
	/** days left in this training week, today included (unset on old blocks) */
	daysLeft?: number;
	/** what the plan expects by today, per muscle (the pace mark) */
	due?: Partial<Record<Muscle, number>>;
	/** the plan's priority muscles, shown first and in bold */
	priority?: Muscle[];
	/** the plan the sets are counted against */
	plan?: string;
	weeks: { start: string; sets: Partial<Record<Muscle, number>> }[];
	planned: Partial<Record<Muscle, number>>;
};

/** Workouts as logged: exercises with their sets. */
export type SessionsBlock = {
	kind: "sessions";
	title: string;
	sessions: {
		id: string;
		date: string;
		day: string;
		deload?: boolean;
		minutes: number | null;
		entries: {
			name: string;
			sets: string[];
			pr?: boolean;
			note?: string;
			/** indexes of sets past the top of the planned range */
			above?: number[];
		}[];
		/** planned lifts of that day that were not done */
		skipped?: string[];
	}[];
};

/** A row of numbers that sum up a period. */
export type StatsBlock = {
	kind: "stats";
	title: string;
	tiles: {
		label: string;
		value: string;
		sub?: string;
		tone?: "up" | "down" | "flat";
	}[];
};

/** Questions with options to tap (one or several), plus an optional free answer. */
export type QuestionsBlock = {
	kind: "questions";
	title: string;
	questions: {
		id: string;
		label: string;
		multi: boolean;
		/** for multiple choice: the most that can be picked */
		max?: number;
		options: { label: string; detail?: string }[];
		/** lets the person type their own answer */
		other: boolean;
	}[];
};

/** What was said of an exercise, and where it can be heard or read. */
export type ChoiceSource = {
	/** the statement */
	id: string;
	kind: "advice" | "method" | "fact" | "warning" | "principle" | "opinion";
	voice: string;
	title: string;
	date: string | null;
	link: string;
	/** the video and the second, when it is one that can be shown here */
	video?: { id: string; t: string };
};

/** Exercise options for one or more slots, each with what the coach says of it and where. */
export type ExerciseChoiceBlock = {
	kind: "exercise_choice";
	title: string;
	groups: {
		id: string;
		label: string;
		/** how many to pick */
		pick: number;
		options: {
			name: string;
			note: string;
			/** already in the plan in use */
			inPlan?: boolean;
			/** the statement that speaks of it, when the app holds one */
			ref?: ChoiceSource;
		}[];
	}[];
};

/** A full plan to review: every day, exercise, set, rep range, effort and rest, to approve or change. */
export type PlanBlock = {
	kind: "plan";
	plan: Omit<StoredPlan, "createdAt" | "updatedAt">;
	/** what changed against the plan in use, in a few lines (older blocks) */
	changes: string[];
	/** what the person asked for in this version (revise_plan operations) */
	requested?: string[];
	/** the same, structured */
	diff?: {
		days: [number, number];
		added: string[];
		removed: string[];
		sets: { muscle: Muscle; from: number; to: number }[];
	};
	planned: Partial<Record<Muscle, number>>;
};

export type UiBlock =
	| LiftChartBlock
	| BodyChartBlock
	| VolumeBlock
	| SessionsBlock
	| StatsBlock
	| QuestionsBlock
	| ExerciseChoiceBlock
	| PlanBlock;

/** Blocks that wait for the person (answers, picks, approval): shown after the answer text. */
export const isInteractive = (b: UiBlock) =>
	b.kind === "questions" || b.kind === "exercise_choice" || b.kind === "plan";

/** What the person did with an interactive block. */
export type UiAnswer =
	| { kind: "answers"; values: Record<string, string[]>; at: number }
	| { kind: "picks"; values: Record<string, string[]>; at: number }
	| {
			kind: "applied";
			planId: string;
			at: number;
			/** the plan it replaced (none: there was no plan) */
			prev?: string;
	  }
	| { kind: "changes"; at: number };

export type UiItem = { id: string; block: UiBlock; answer?: UiAnswer };
