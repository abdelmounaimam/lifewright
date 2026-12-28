// What a module is. One file, module.json, at the root of every app in apps/ and of every extension in
// extensions/: built-in modules and extensions use exactly the same one.
//
// Three kinds, which a module may combine:
//   app        screens, a database schema, a connector for the assistant
//   knowledge  what a creator says, distilled on the person's own computer by a skill
//   worker     work done on the person's own computer (`lw work`), then sent to the app
//
// The questions are the point of the file: setup reads them from every chosen module and asks them, so
// a module never needs its own onboarding, and no answer is ever written in the code.
//
// No node import here: the browser may read this file too.

import { z } from "zod";

/** Folder name, Postgres schema, profile key: one identifier, plain English for what the module does. */
export const MODULE_ID = /^[a-z][a-z0-9_]{1,30}$/;
/** Names that Postgres or the template already use. */
const TAKEN = /^(?:public|information_schema|starter|pg_.*)$/;
/**
 * What tells the apps of a person (extensions/) from those of Lifewright (apps/): the start of their id
 * and their ports. An update brings new apps: none can ever take the place of one the person made.
 */
export const OWN_PREFIX = "my_";
export const PORTS = {
	apps: [3301, 3349],
	extensions: [3401, 3999],
} as const;
export const isFreeId = (id: string) => MODULE_ID.test(id) && !TAKEN.test(id);

const line = (max: number) => z.string().trim().min(1).max(max);

const questionBase = {
	/** the key of the answer in the profile */
	id: z
		.string()
		.regex(/^[a-z][a-zA-Z0-9]*$/, "camelCase, starts with a letter"),
	/** the question as it is said to the person: one sentence, no jargon */
	ask: line(200),
	/** what the answer changes; said when the person asks why */
	why: line(300),
	/** a required question must have been asked. "I don't know" is an answer: null, and the app copes */
	required: z.boolean().default(false),
	/** the app starts well without it: setup leaves it for the day the app is opened. The others are asked
	 * before, so that the first screen says something true */
	later: z.boolean().default(false),
	/** asked only after an answer to an earlier question makes it useful: one of these, or any that says
	 * something when `is` is left out (not "no", 0, nothing or "I don't know"). null in `is` is "I don't know" */
	onlyIf: z
		.strictObject({
			question: z.string(),
			is: z
				.array(z.union([line(60), z.number(), z.boolean(), z.null()]))
				.min(1)
				.optional(),
		})
		.optional(),
};

const optionSchema = z.strictObject({
	value: line(60),
	label: line(120),
});

export const questionSchema = z.discriminatedUnion("type", [
	z.strictObject({
		...questionBase,
		type: z.literal("text"),
		default: line(500).optional(),
	}),
	z.strictObject({
		...questionBase,
		type: z.literal("list"),
		default: z.array(line(200)).optional(),
	}),
	z.strictObject({
		...questionBase,
		type: z.literal("number"),
		/** what is counted, when it is not one of the measures: "lines", "sessions" */
		unit: line(20).optional(),
		/**
		 * Something that people measure in different units. The answer is always kept in kilos,
		 * centimetres, kilocalories or kilometres; it is asked and shown in the units of the person.
		 */
		measure: z.enum(["weight", "height", "energy", "distance"]).optional(),
		min: z.number().optional(),
		max: z.number().optional(),
		default: z.number().optional(),
	}),
	z.strictObject({
		...questionBase,
		/** YYYY-MM-DD */
		type: z.literal("date"),
		default: z.iso.date().optional(),
	}),
	z.strictObject({
		...questionBase,
		type: z.literal("yes-no"),
		default: z.boolean().optional(),
	}),
	z.strictObject({
		...questionBase,
		type: z.literal("choice"),
		options: z.array(optionSchema).min(2),
		default: line(60).optional(),
	}),
	z.strictObject({
		...questionBase,
		type: z.literal("choices"),
		options: z.array(optionSchema).min(2),
		default: z.array(line(60)).optional(),
	}),
]);

export type Question = z.output<typeof questionSchema>;

/** Something only a person can get: an account, a key, a consent screen. */
export const needSchema = z.strictObject({
	id: z.string().regex(/^[a-z][a-z0-9-]*$/),
	what: line(120),
	why: line(300),
	/** false: the module works without it, with less */
	required: z.boolean(),
	/** what it costs, in words; "free" when it is */
	cost: line(120),
	/** the page where the person gets it */
	url: z.url({ protocol: /^https$/ }).optional(),
	/** all of what the person does to get it, in the order they live it: shown where they give the keys */
	steps: z.array(line(400)).default([]),
	/** the environment variables it fills */
	env: z.array(z.string().regex(/^[A-Z][A-Z0-9_]*$/)).default([]),
});

export type Need = z.output<typeof needSchema>;

export const appSchema = z.strictObject({
	/** the fixed port of the app on the person's computer */
	port: z.int().min(PORTS.apps[0]).max(PORTS.extensions[1]),
	/** hue of the accent colour, 0 to 359 (packages/ui, theme.css) */
	accent: z.number().min(0).max(359),
	/** true when the app has an MCP server at /api/mcp that an assistant can connect to */
	connector: z.boolean(),
});

/** The verdict of a thing that is not left out. */
export const KEEP = "keep";

export const JUDGE_SIZES = ["small", "medium"] as const;
export type JudgeSize = (typeof JUDGE_SIZES)[number];
/** An app that names a model of one company still says a size. */
const sizeOf = (given: unknown) =>
	typeof given !== "string"
		? given
		: given.includes("haiku")
			? "small"
			: /sonnet|opus/.test(given)
				? "medium"
				: given;

/** Work done on the person's own computer: worker/collect.ts finds things, their assistant judges them
 * with worker/JUDGE.md, the app takes what is left (packages/core/src/worker.ts). */
export const workerSchema = z.strictObject({
	/** what it does and what it touches, said to the person before the first run */
	does: line(300),
	/** past this age the app says that its data is old */
	staleAfterHours: z.number().positive(),
	/** null: everything that was collected is sent, nothing is asked of a model */
	judge: z
		.strictObject({
			/** how strong a model it takes, whatever the assistant (tools/lw/engines.ts names the real one). Small
			 * by default: it uses the person's quota */
			model: z.preprocess(sizeOf, z.enum(JUDGE_SIZES)).default("small"),
			/** how many things one run may judge. The others wait for the next one */
			atMost: z.int().min(1).max(500),
			/** why a thing may be left out, in a few words each: a run counts them */
			reasons: z.array(line(60)).min(1).max(12),
		})
		.nullable()
		.default(null),
});

export const KINDS = ["app", "knowledge", "worker"] as const;

export const moduleSchema = z
	.strictObject({
		$schema: z.string().optional(),
		/** the version of this contract: what lets an update read the module.json someone wrote before it */
		version: z.literal(1),
		id: z.string().regex(MODULE_ID, "lower case letters, digits and _"),
		/** the name people see; changing it touches neither the code nor the database */
		name: line(40),
		/** one line, for someone who has never heard of it */
		tagline: line(120),
		kinds: z.array(z.enum(KINDS)).min(1),
		/** ready: offered by setup. draft: listed as not ready, never offered. */
		status: z.enum(["ready", "draft"]),
		app: appSchema.nullable(),
		worker: workerSchema.nullable().default(null),
		/** the skills it brings, by name, in .agents/skills */
		skills: z.array(z.string().regex(/^[a-z][a-z0-9-]*$/)).default([]),
		needs: z.array(needSchema).default([]),
		questions: z.array(questionSchema).default([]),
	})
	.check((ctx) => {
		const m = ctx.value;
		const problem = (path: PropertyKey[], message: string) =>
			ctx.issues.push({ code: "custom", message, path, input: m });
		if (m.kinds.includes("app") !== (m.app !== null))
			problem(["app"], 'must be set exactly when kinds has "app"');
		if (m.kinds.includes("worker") !== (m.worker !== null))
			problem(["worker"], 'must be set exactly when kinds has "worker"');
		if (m.worker && !m.app)
			problem(["worker"], "needs an app, which takes what it finds");
		const reasons = m.worker?.judge?.reasons ?? [];
		if (new Set([...reasons, KEEP]).size !== reasons.length + 1)
			problem(
				["worker", "judge", "reasons"],
				`each one is said once, and none is "${KEEP}"`,
			);
		const seen = new Set<string>();
		for (const [i, q] of m.questions.entries()) {
			if (seen.has(q.id))
				problem(["questions", i, "id"], `"${q.id}" is asked twice`);
			seen.add(q.id);
			if (q.required && q.later)
				problem(["questions", i, "later"], "a required question cannot wait");
			if (q.onlyIf) {
				const of = m.questions
					.slice(0, i)
					.find((o) => o.id === q.onlyIf?.question);
				if (!of)
					problem(
						["questions", i, "onlyIf", "question"],
						"must be the id of an earlier question",
					);
				else if (
					q.onlyIf.is?.some((v) => !answerSchema(of).safeParse(v).success)
				)
					problem(
						["questions", i, "onlyIf", "is"],
						`holds what is no answer to "${of.id}"`,
					);
				if (q.required)
					problem(
						["questions", i, "onlyIf"],
						"a required question is always asked",
					);
			}
			if (q.default === undefined) continue;
			const answer = answerSchema(q).safeParse(q.default);
			if (!answer.success)
				problem(["questions", i, "default"], "is not a valid answer");
		}
	});

export type Module = z.output<typeof moduleSchema>;

/** What a valid answer to a question is. null always is: the person does not know, or will say later. */
export function answerSchema(q: Question): z.ZodType {
	switch (q.type) {
		case "text":
			return line(2000).nullable();
		case "list":
			return z.array(line(200)).max(100).nullable();
		case "date":
			return z.iso.date().nullable();
		case "yes-no":
			return z.boolean().nullable();
		case "number": {
			let n = z.number();
			if (q.min !== undefined) n = n.min(q.min);
			if (q.max !== undefined) n = n.max(q.max);
			return n.nullable();
		}
		case "choice":
			return z.enum(q.options.map((o) => o.value)).nullable();
		case "choices":
			return z.array(z.enum(q.options.map((o) => o.value))).nullable();
	}
}

export type Answers = Record<string, unknown>;

export type AnswerProblem = {
	id: string;
	/** "missing", "unknown question", or what is wrong with the value */
	problem: string;
};

/**
 * What is wrong with a person's answers to a module: a required question without an answer, a value
 * the question does not accept, an answer to a question that does not exist (a typo would otherwise be
 * ignored in silence).
 */
export function answerProblems(m: Module, answers: Answers): AnswerProblem[] {
	const problems: AnswerProblem[] = [];
	const known = new Map(m.questions.map((q) => [q.id, q]));
	for (const id of Object.keys(answers))
		if (!known.has(id)) problems.push({ id, problem: "unknown question" });
	for (const q of m.questions) {
		const value = Object.hasOwn(answers, q.id) ? answers[q.id] : undefined;
		if (value === undefined) {
			if (q.required) problems.push({ id: q.id, problem: "missing" });
			continue;
		}
		const parsed = answerSchema(q).safeParse(value);
		if (!parsed.success)
			problems.push({
				id: q.id,
				problem: parsed.error.issues[0]?.message ?? "invalid",
			});
	}
	return problems;
}

/** Whether a question makes sense after what was answered: its `onlyIf`, and that of the question it hangs on. */
export function isUseful(m: Module, q: Question, answers: Answers): boolean {
	if (!q.onlyIf) return true;
	const { question, is } = q.onlyIf;
	const of = m.questions.find((o) => o.id === question);
	if (!of || !Object.hasOwn(answers, question)) return false;
	if (!isUseful(m, of, answers)) return false;
	const said = answers[question];
	if (is) return is.some((v) => v === said);
	return Array.isArray(said)
		? said.length > 0
		: said !== null && said !== false && said !== 0 && said !== "";
}

/**
 * The questions nobody asked yet, in their order: no answer at all, and useful after what was said. null is one, "asked, not known", and is
 * never asked again by itself. first: those the app wants before it opens. later: those that can wait.
 */
export function notAsked(
	m: Module,
	answers: Answers,
): { first: Question[]; later: Question[] } {
	const open = m.questions.filter(
		(q) => !Object.hasOwn(answers, q.id) && isUseful(m, q, answers),
	);
	return {
		first: open.filter((q) => !q.later),
		later: open.filter((q) => q.later),
	};
}

/**
 * What the person said, without any default: null when they do not know or were not asked. An answer that
 * does not fit its question is left out: nobody knows what they meant.
 */
export function givenAnswers(m: Module, answers: Answers): Answers {
	const out: Answers = {};
	for (const q of m.questions) {
		const given = Object.hasOwn(answers, q.id) ? answers[q.id] : null;
		const parsed = answerSchema(q).safeParse(given);
		if (parsed.success) out[q.id] = parsed.data;
	}
	return out;
}

/**
 * The answers an app works with: the person's, else the default, else null. An answer that no longer fits
 * counts as not given: an update that changes a question must never stop an app that worked. `profile
 * check` says it, this does not.
 */
export function usableAnswers(m: Module, answers: Answers): Answers {
	const out: Answers = {};
	for (const q of m.questions) {
		const given = Object.hasOwn(answers, q.id) ? answers[q.id] : undefined;
		const parsed = answerSchema(q).safeParse(given);
		out[q.id] = parsed.success ? parsed.data : (q.default ?? null);
	}
	return out;
}
