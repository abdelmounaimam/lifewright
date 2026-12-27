// The person every function of the data layer works for: whose rows, their database, and what they said
// of themselves. The frame makes `Me` from the session or the token (server.as).

import type { Caller } from "@lifewright/app/server";

import type { tables } from "#/db/schema";
import {
	DEFAULT_SETTINGS,
	EQUIPMENT,
	FIRST_DAY,
	type Market,
	type PaceGoal,
	type Settings,
	type Targets,
} from "#/food/contract";
import { type FoodFormat, formatFor } from "#/food/engine/format";
import { startingKcal } from "#/food/engine/start";
import { type FoodLanguage, foodLanguageOf } from "#/food/language";

export type Me = Caller<typeof tables>;
/** The database, or a transaction of it. */
export type Db = Me["db"];

/** What the log needs to know of someone, read once from their profile and their answers. */
export type Person = {
	timeZone: string;
	/** the language they read the foods and the recipe book in */
	language: FoodLanguage;
	/** where they shop, and in which language a label is read */
	market: Market;
	/** how their figures are written */
	format: FoodFormat;
	/** what they never eat, in their own words */
	neverEat: readonly string[];
	/** the settings they start with, until they change one in the app */
	start: Settings;
	/** a first idea of a daily target in kcal, from their weight, height and age (engine/start.ts); null
	 * when it cannot be said */
	startingKcal: number | null;
};

const GOALS: Record<string, PaceGoal> = {
	lose: "lose",
	keep: "maintain",
	gain: "gain",
};

export const numberOf = (x: unknown) =>
	typeof x === "number" && Number.isFinite(x) ? x : null;
const listOf = (x: unknown): string[] =>
	Array.isArray(x)
		? x.filter((s): s is string => typeof s === "string" && s.trim() !== "")
		: [];

/** The settings someone starts with, from the answers they gave to module.json's questions. */
export function startSettings(answers: Me["answers"]): Settings {
	const goal = GOALS[String(answers.goal)];
	const targets: Targets = {
		...DEFAULT_SETTINGS.targets,
		kcal: numberOf(answers.energyTarget),
		protein: numberOf(answers.proteinTarget),
	};
	const kitchen = listOf(answers.kitchen);
	return {
		...DEFAULT_SETTINGS,
		targets,
		// it held from the start: their first days are read against it too
		targetVersions: [{ from: FIRST_DAY, targets }],
		trackOnly: answers.goal === "look",
		pace: { ...DEFAULT_SETTINGS.pace, ...(goal ? { goal } : {}) },
		equipment: Array.isArray(answers.kitchen)
			? EQUIPMENT.map((e) => e.id).filter((id) => kitchen.includes(id))
			: [...DEFAULT_SETTINGS.equipment],
	};
}

export function personOf(
	me: Pick<Me, "subject" | "timeZone" | "today" | "answers">,
): Person {
	const { subject, answers } = me;
	const start = startSettings(answers);
	return {
		timeZone: me.timeZone,
		language: foodLanguageOf(subject.language),
		market: { language: subject.language, country: subject.country },
		format: formatFor(subject),
		neverEat: listOf(answers.neverEat),
		start,
		startingKcal: startingKcal(
			{
				kg: numberOf(answers.weight) ?? undefined,
				cm: numberOf(answers.height) ?? undefined,
				birthYear: numberOf(answers.birthYear) ?? undefined,
			},
			start.pace,
			Number(me.today.slice(0, 4)),
		),
	};
}
