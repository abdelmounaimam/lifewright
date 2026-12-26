// The plain starting points: whole plans the app accepts, for every answer a person can give, and said to be
// signed by nobody.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { NEUTRAL, setMeasure } from "./measure";
import {
	type Equipment,
	refusedIn,
	startAnswers,
	startingPlans,
	unknownRefusals,
} from "./templates";
import { isPlanShape } from "./types";

afterEach(() => setMeasure(NEUTRAL));

const every = [1, 2, 3, 4, 6, null].flatMap((daysPerWeek) =>
	(["gym", "dumbbells", "bar", "none"] as Equipment[]).flatMap((equipment) =>
		[30, 60, null].map((minutes) => ({
			daysPerWeek,
			equipment,
			minutes,
			excluded: [] as string[],
		})),
	),
);
const plansFor = (more: Partial<Parameters<typeof startingPlans>[0]>) =>
	startingPlans({
		daysPerWeek: 4,
		equipment: "gym",
		minutes: null,
		excluded: [],
		...more,
	});
const exercisesOf = (more: Partial<Parameters<typeof startingPlans>[0]>) =>
	plansFor(more)
		.flatMap((p) => p.days)
		.flatMap((d) => d.exercises);
/** Everything a plan may have them do: the exercises, what replaces them, the harder ones. */
const namesOf = (more: Partial<Parameters<typeof startingPlans>[0]>) => [
	...new Set(
		exercisesOf(more).flatMap((e) => [
			e.name,
			e.alt.name,
			...(e.harder ? [e.harder] : []),
		]),
	),
];

test("whatever the answers, both plans hold together and nobody signs them", () => {
	for (const answers of every)
		for (const plan of startingPlans(answers)) {
			const where = `${plan.name} ${JSON.stringify(answers)}`;
			assert.ok(isPlanShape({ ...plan, createdAt: 1, updatedAt: 1 }), where);
			assert.match(JSON.stringify(plan.rules), /Nobody signs it/, where);
			const weekdays = plan.days.map((d) => d.weekday);
			assert.equal(new Set(weekdays).size, weekdays.length, where);
			for (const d of plan.days) {
				assert.ok(d.exercises.length >= 3, where);
				const keys = d.exercises.map((e) => e.key);
				assert.equal(new Set(keys).size, keys.length, where);
				for (const e of d.exercises) {
					assert.ok(e.repMin < e.repMax && e.sets > 0, where);
					assert.notEqual(e.name, e.alt.name, where);
					// seconds are never replaced by repetitions
					assert.equal(e.unit === "secs", e.alt.progression === "time", where);
				}
			}
		}
});

test("the plan suggested fits the days they have", () => {
	const first = (daysPerWeek: number | null) => plansFor({ daysPerWeek })[0];
	assert.equal(first(1).days.length, 1);
	assert.equal(first(1).suggested, true);
	assert.match(first(1).summary ?? "", /one session a week/);
	assert.ok(first(1).days[0].exercises.length >= 5, "all of the body in it");
	assert.equal(first(2).days.length, 2);
	assert.equal(first(3).days.length, 3);
	assert.equal(first(3).suggested, true);
	assert.equal(first(4).name, "Upper and lower");
	assert.equal(first(4).days.length, 4);
	// nothing said: nothing suggested, and the third day is a bonus
	assert.equal(first(null).suggested, false);
	assert.equal(first(null).days[2]?.optional, true);
});

test("a short session has fewer sets, a home without weights no bar", () => {
	const sets = (minutes: number | null) =>
		plansFor({ daysPerWeek: 3, minutes })[0].days[0].exercises.reduce(
			(n, e) => n + e.sets,
			0,
		);
	assert.ok(sets(30) < sets(60));
	const names = JSON.stringify(plansFor({ equipment: "none" }));
	assert.doesNotMatch(names, /Barbell|Cable|Dumbbell|Machine/);
	// nothing to hang from: no pull up, nor as what replaces another
	assert.doesNotMatch(names, /Pull-Up|Chin-Up/);
	assert.ok(namesOf({ equipment: "bar" }).includes("Pull-Up"));
});

test("without weights nothing goes up in kilos: more repetitions, then a harder variant", () => {
	for (const equipment of ["none", "bar"] as const) {
		const all = exercisesOf({ equipment });
		for (const e of all) {
			assert.equal(e.step, 0, e.name);
			assert.equal(e.alt.step ?? 0, 0, e.alt.name);
			assert.ok(e.progression === "bodyweight" || e.progression === "time");
		}
		assert.ok(all.some((e) => e.harder));
		assert.doesNotMatch(
			JSON.stringify(plansFor({ equipment }).map((p) => p.rules)),
			/weight/,
		);
	}
});

test("what the person refuses is in no plan, whatever the form of the word", () => {
	for (const word of ["squats", "Squat", "squatting", "no squats"]) {
		for (const equipment of ["gym", "dumbbells", "bar", "none"] as const)
			assert.deepEqual(
				namesOf({ equipment, excluded: [word] }).filter((n) =>
					/squat/i.test(n),
				),
				[],
				`${word}, ${equipment}`,
			);
		assert.deepEqual(unknownRefusals([word]), []);
	}
	const without = (excluded: string[], equipment: Equipment = "gym") =>
		namesOf({ excluded, equipment }).join(", ");
	assert.doesNotMatch(without(["lunges"], "none"), /Split Squat/);
	assert.match(without(["lunges"], "none"), /Step-Up/);
	assert.doesNotMatch(without(["push ups"], "none"), /Push-Up/);
	assert.doesNotMatch(
		without(["pullups, dips and planks"], "bar"),
		/Pull-Up|Dip|Plank/,
	);
	assert.match(without(["pullups"], "bar"), /Chin-Up/);
	assert.doesNotMatch(without(["bench press"]), /Bench Press/);
	assert.match(
		without(["bench press"]),
		/Leg Press/,
		"one press is not every press",
	);
	assert.doesNotMatch(without(["machines"]), /Machine|Leg Press|Leg Curl/);
	assert.doesNotMatch(without(["overhead press"]), /Shoulder Press/);
	// said: which exercises went, and what names none of them
	const [plan] = plansFor({ excluded: ["squats", "my left knee"] });
	assert.deepEqual(plan.leftOut, ["Back Squat", "Goblet Squat"]);
	assert.deepEqual(unknownRefusals(["squats", "my left knee"]), [
		"my left knee",
	]);
	assert.deepEqual(refusedIn(["Hack Squat", "Leg Curl"], ["squats"]), [
		"Hack Squat",
	]);
});

test("a refusal leaves whole plans the app accepts", () => {
	for (const excluded of [
		["squats"],
		["deadlifts", "dips"],
		["machines"],
		["rows"],
	])
		for (const equipment of ["gym", "dumbbells", "bar", "none"] as const)
			for (const daysPerWeek of [1, 3, 4])
				for (const plan of plansFor({ excluded, equipment, daysPerWeek })) {
					const where = `${excluded.join()} ${equipment} ${daysPerWeek} ${plan.name}`;
					assert.ok(
						isPlanShape({ ...plan, createdAt: 1, updatedAt: 1 }),
						where,
					);
					for (const d of plan.days) assert.ok(d.exercises.length >= 3, where);
				}
});

test("the step is one the person can load: kilos or pounds", () => {
	const steps = () => new Set(exercisesOf({}).map((e) => e.step));
	assert.ok(steps().has(2.5));
	setMeasure({ ...NEUTRAL, unit: "lb" });
	assert.ok(steps().has(2.268), "5 lb, in kilos");
});

test("the answers are read as the module asks them", () => {
	assert.deepEqual(
		startAnswers({
			daysPerWeek: 3,
			equipment: "dumbbells",
			sessionMinutes: 45,
			excluded: ["dips"],
		}),
		{
			daysPerWeek: 3,
			equipment: "dumbbells",
			minutes: 45,
			excluded: ["dips"],
		},
	);
	assert.equal(startAnswers({ equipment: "bar" }).equipment, "bar");
	assert.deepEqual(startAnswers({}), {
		daysPerWeek: null,
		equipment: "gym",
		minutes: null,
		excluded: [],
	});
});
