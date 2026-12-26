import assert from "node:assert/strict";
import { test } from "node:test";

import { answerProblems, moduleSchema, withDefaults } from "./module.ts";

const food = {
	id: "food",
	name: "Plateful",
	tagline: "What you eat, against a target you chose.",
	kinds: ["app"],
	status: "ready",
	app: { port: 3301, accent: 150, connector: true },
	questions: [
		{
			id: "goal",
			ask: "Do you want to lose, keep or gain weight?",
			why: "It sets the daily target.",
			type: "choice",
			required: true,
			options: [
				{ value: "lose", label: "Lose" },
				{ value: "keep", label: "Keep" },
			],
		},
		{
			id: "heightCm",
			ask: "How tall are you?",
			why: "It gives a first estimate of what you burn.",
			type: "number",
			min: 100,
			max: 250,
		},
		{
			id: "avoid",
			ask: "Is there anything you never eat?",
			why: "Recipes leave it out.",
			type: "list",
			default: [],
		},
	],
};

const invalid = (change: object) =>
	moduleSchema
		.safeParse({ ...food, ...change })
		.error?.issues.map((i) => i.path.join("."));

test("a module says what it is and what it asks", () => {
	const m = moduleSchema.parse(food);
	assert.equal(m.worker, null);
	assert.deepEqual(m.needs, []);
});

test("kinds, app and worker agree", () => {
	assert.deepEqual(invalid({ app: null }), ["app"]);
	assert.deepEqual(invalid({ kinds: ["app", "worker"] }), ["worker"]);
	assert.deepEqual(
		invalid({
			kinds: ["app", "worker"],
			worker: {
				skill: "job-scout",
				does: "Reads offers.",
				staleAfterHours: 48,
			},
		}),
		["worker.skill"],
	);
});

test("a question asked twice or with an impossible default is refused", () => {
	const [goal] = food.questions;
	assert.deepEqual(invalid({ questions: [goal, goal] }), ["questions.1.id"]);
	assert.deepEqual(invalid({ questions: [{ ...goal, default: "win" }] }), [
		"questions.0.default",
	]);
});

test("answers: missing, wrong, unknown", () => {
	const m = moduleSchema.parse(food);
	const ids = (answers: Record<string, unknown>) =>
		answerProblems(m, answers).map((p) => p.id);
	assert.deepEqual(ids({ goal: "keep" }), []);
	assert.deepEqual(ids({}), ["goal"]);
	assert.deepEqual(ids({ goal: null }), ["goal"]);
	assert.deepEqual(ids({ goal: "keep", heightCm: null }), []);
	assert.deepEqual(ids({ goal: "keep", heightCm: 12 }), ["heightCm"]);
	assert.deepEqual(ids({ goal: "keep", hieght: 180 }), ["hieght"]);
});

test("a default fills only what was not asked yet; a null answer stays null", () => {
	const m = moduleSchema.parse(food);
	assert.deepEqual(withDefaults(m, { goal: "keep" }), {
		goal: "keep",
		heightCm: null,
		avoid: [],
	});
	assert.equal(withDefaults(m, { avoid: null }).avoid, null);
});
