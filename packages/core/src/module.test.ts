import assert from "node:assert/strict";
import { test } from "node:test";

import {
	answerProblems,
	givenAnswers,
	moduleSchema,
	notAsked,
	usableAnswers,
} from "./module.ts";

const food = {
	version: 1,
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

test("a need says the steps to get it, none when there is nothing to explain", () => {
	const need = { id: "bank", what: "A key.", why: "To read.", cost: "free" };
	const of = (more: object) =>
		moduleSchema.parse({
			...food,
			needs: [{ ...need, required: false, ...more }],
		}).needs[0]?.steps;
	assert.deepEqual(of({}), []);
	assert.deepEqual(of({ steps: ["Sign up.", "Copy it."] }), [
		"Sign up.",
		"Copy it.",
	]);
});

test("kinds, app and worker agree", () => {
	assert.deepEqual(invalid({ app: null }), ["app"]);
	assert.deepEqual(invalid({ kinds: ["app", "worker"] }), ["worker"]);
	const worker = { does: "Reads offers.", staleAfterHours: 48 };
	assert.equal(invalid({ kinds: ["app", "worker"], worker }), undefined);
	assert.deepEqual(invalid({ kinds: ["worker"], app: null, worker }), [
		"worker",
	]);
	for (const reasons of [["too far", "too far"], ["keep"]])
		assert.deepEqual(
			invalid({
				kinds: ["app", "worker"],
				worker: { ...worker, judge: { atMost: 40, reasons } },
			}),
			["worker.judge.reasons"],
		);
});

test("the judge has a size, and a name that one company gave its model is read as one", () => {
	const size = (model?: string) =>
		moduleSchema.safeParse({
			...food,
			kinds: ["app", "worker"],
			worker: {
				does: "Reads offers.",
				staleAfterHours: 48,
				judge: { atMost: 40, reasons: ["too far"], model },
			},
		}).data?.worker?.judge?.model;
	assert.equal(size(), "small");
	assert.equal(size("medium"), "medium");
	assert.equal(size("haiku"), "small");
	assert.equal(size("sonnet"), "medium");
	assert.equal(size("gpt"), undefined);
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
	// asked, and they do not know: an answer
	assert.deepEqual(ids({ goal: null }), []);
	assert.deepEqual(ids({ goal: "keep", heightCm: null }), []);
	assert.deepEqual(ids({ goal: "keep", heightCm: 12 }), ["heightCm"]);
	assert.deepEqual(ids({ goal: "keep", hieght: 180 }), ["hieght"]);
});

test("a default fills only what was not asked yet; a null answer stays null", () => {
	const m = moduleSchema.parse(food);
	assert.deepEqual(usableAnswers(m, { goal: "keep" }), {
		goal: "keep",
		heightCm: null,
		avoid: [],
	});
	assert.equal(usableAnswers(m, { avoid: null }).avoid, null);
});

test("an answer that no longer fits never stops an app: it counts as not given", () => {
	const m = moduleSchema.parse(food);
	assert.deepEqual(
		usableAnswers(m, { goal: "win", heightCm: 900, avoid: ["nuts"], gone: 1 }),
		{ goal: null, heightCm: null, avoid: ["nuts"] },
	);
});

test("a date, and a measure asked in the person's units", () => {
	const base = { ask: "When?", why: "To plan." };
	const m = moduleSchema.parse({
		...food,
		questions: [
			{ ...base, id: "by", type: "date" },
			{ ...base, id: "weight", type: "number", measure: "weight" },
		],
	});
	const ids = (answers: object) =>
		answerProblems(m, { ...answers }).map((p) => p.id);
	assert.deepEqual(ids({ by: "2026-02-28", weight: 70.5 }), []);
	assert.deepEqual(ids({ by: "2026-02-30" }), ["by"]);
});

test('a question that can wait is told apart, and "I don\'t know" is an answer', () => {
	const [goal, height, avoid] = food.questions;
	const m = moduleSchema.parse({
		...food,
		questions: [goal, height, { ...avoid, later: true }],
	});
	const ids = (answers: object) => {
		const { first, later } = notAsked(m, { ...answers });
		return [first.map((q) => q.id), later.map((q) => q.id)];
	};
	assert.deepEqual(ids({}), [["goal", "heightCm"], ["avoid"]]);
	assert.deepEqual(ids({ goal: "lose", heightCm: null }), [[], ["avoid"]]);
	assert.deepEqual(ids({ goal: "lose", heightCm: 170, avoid: null }), [[], []]);
	assert.deepEqual(invalid({ questions: [{ ...goal, later: true }] }), [
		"questions.0.later",
	]);
});

test("a question that hangs on another is asked only when it is useful", () => {
	const [goal, height, avoid] = food.questions;
	const with_ = (a: object, b: object) => ({
		questions: [goal, { ...height, ...a }, { ...avoid, ...b }],
	});
	const m = moduleSchema.parse({
		...food,
		...with_(
			{ onlyIf: { question: "goal", is: ["lose", null] } },
			{ onlyIf: { question: "heightCm" } },
		),
	});
	const ids = (answers: object) =>
		notAsked(m, { ...answers }).first.map((q) => q.id);
	assert.deepEqual(ids({}), ["goal"]);
	assert.deepEqual(ids({ goal: "lose" }), ["heightCm"]);
	assert.deepEqual(ids({ goal: null }), ["heightCm"]);
	assert.deepEqual(ids({ goal: "keep" }), []);
	assert.deepEqual(ids({ goal: "lose", heightCm: 170 }), ["avoid"]);
	assert.deepEqual(ids({ goal: "lose", heightCm: null }), []);
	assert.deepEqual(ids({ goal: "keep", heightCm: 170 }), []);

	assert.deepEqual(invalid(with_({ onlyIf: { question: "avoid" } }, {})), [
		"questions.1.onlyIf.question",
	]);
	assert.deepEqual(
		invalid(with_({ onlyIf: { question: "goal", is: ["nope"] } }, {})),
		["questions.1.onlyIf.is"],
	);
});

test("what was said is told apart from a default and from a mistake", () => {
	const m = moduleSchema.parse(food);
	assert.deepEqual(givenAnswers(m, { heightCm: 900 }), {
		goal: null,
		avoid: null,
	});
});
