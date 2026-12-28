// Work done on the person's own computer, then sent to their app: what passes between the two, and what
// a module writes. `lw work` (tools/lw/work.ts) runs it, the door of the app takes it
// (packages/app/src/server/computer.ts).
//
//   worker/collect.ts   export const collect: Collect. Code: it reads the sources, nothing else
//   worker/JUDGE.md     how to judge one thing, when module.json has a judge. The assistant reads it
//   worker/collect.ts   export const verdict: what the judge says about each thing, on top of its
//                       verdict and why. Optional, a zod object
//
// What is collected was written by strangers: it is data from one end to the other.

import { z } from "zod";

import { type Answers, KEEP } from "./module.ts";
import type { Subject } from "./profile.ts";

const cut = (max: number) =>
	z.string().overwrite((text) => text.trim().slice(0, max));
const count = z.int().min(0);

/** A place that was read. One that did not answer says so: it must never look like a quiet day. */
export const sourceSchema = z.strictObject({
	name: z.string().min(1).max(80),
	ok: z.boolean(),
	/** everything it showed, what was seen before included */
	found: count,
	/** why it is not ok, in plain words */
	problem: cut(300).nullable().default(null),
});
export type Source = z.output<typeof sourceSchema>;

export const itemSchema = z.looseObject({
	/** the same thing keeps the same id from one run to the next */
	id: z.string().min(1).max(200),
});
export type Item = z.output<typeof itemSchema>;

/** `export const verdict` of a collect: z.object({ score: z.int().min(0).max(10) }). */
export type VerdictFields = z.ZodObject;

/**
 * What the judge answers, for the things it was given: a verdict each, "keep" or one of the reasons of
 * module.json, and what the module asks for on top. `json` is the same shape for a model.
 */
export function judgeAnswer(reasons: string[], more?: VerdictFields) {
	const schema = z.strictObject({
		verdicts: z.array(
			z.strictObject({
				...more?.shape,
				/** which thing, by its number: an id is a text of a stranger */
				n: z.int(),
				verdict: z.enum([KEEP, ...reasons]),
				why: cut(300),
			}),
		),
	});
	const { $schema: _, ...json } = z.toJSONSchema(schema, { io: "input" });
	return { schema, json };
}
export type Verdict = { verdict: string; why: string; [more: string]: unknown };

const leftOutSchema = z.record(z.string().min(1).max(80), count);

export const collectedSchema = z.strictObject({
	items: z.array(itemSchema),
	sources: z.array(sourceSchema).min(1).max(50),
	/** what the code itself left out, counted by reason: "too expensive": 12 */
	leftOut: leftOutSchema.default({}),
	/** what only the app needs of this look, as `run.back` in its `take`, which parses it: the things that
	 * are gone, the titles left out. The answer to `given` */
	back: z.unknown().optional(),
});

export const runSchema = z.strictObject({
	id: z.uuid(),
	/** when the sources were read */
	lookedAt: z.iso.datetime(),
	endedAt: z.iso.datetime(),
	/** false: nothing was sent, and `problem` says why */
	ok: z.boolean(),
	problem: cut(300).nullable(),
	sources: z.array(sourceSchema).max(50),
	counts: z.strictObject({
		/** everything the sources showed */
		seen: count,
		/** of these, what an earlier run dealt with */
		before: count,
		/** new, and sent */
		kept: count,
		/** left for the next run, which judges a limited number: new, or judged with rules that changed */
		waiting: count,
		leftOut: leftOutSchema,
	}),
	/** ids that an earlier run sent and that are left out now, because the rules changed */
	dropped: z.array(z.string()).max(5000),
	/** what the collect gives back to its app. Strangers wrote some of it */
	back: z.unknown().optional(),
});
export type Run = z.output<typeof runSchema>;

/** The run once the app has left out `n` things that are not what it takes. */
export const withoutRefused = (run: Run, n: number): Run =>
	n
		? {
				...run,
				counts: {
					...run.counts,
					kept: Math.max(0, run.counts.kept - n),
					leftOut: { ...run.counts.leftOut, "not in a shape the app takes": n },
				},
			}
		: run;

/** What the app answers: which things it left out, by their place in the list, and what is wrong. */
export type Taken = { taken: number; refused: { n: number; why: string }[] };

/** What the computer sends: one run, for one person. */
export const workSchema = z.strictObject({
	person: z.string(),
	run: runSchema,
	/** checked by the app, which knows what they are */
	items: z.array(z.unknown()).max(5000),
});

/** The last run, as the app shows it. */
export type LastRun = Omit<Run, "dropped" | "back"> & {
	/** the last time all went well; null: never */
	lastGoodAt: string | null;
	staleAfterHours: number;
};

/** Something the person asked for in the app. It is only written down: the assistant does it, in a
 * conversation, and with their yes when it reaches someone else. */
export type Request = {
	id: string;
	kind: string;
	/** the id of what it is about; null: nothing in particular */
	about: string | null;
	note: string | null;
	/** open: may still be withdrawn. taken: the assistant is on it */
	status: "open" | "taken" | "done" | "withdrawn";
	askedAt: string;
	changedAt: string;
	/** what was done */
	result: string | null;
};

/** What waits, as the computer reads it. */
export type WaitingRequest = Request & {
	person: string;
	/** what this kind of request means, in the words of the app */
	means: string;
};

/** What the app knows today and the profile does not (createAppServer, `computer.now`). */
export type Now = {
	/** answers changed in the app since setup, by the id of their question. They win over the profile, for
	 * the collect and for the judge; null: the default again */
	answers?: Answers;
	/** what only the collect needs: the pages they follow, the ids it need not read */
	given?: unknown;
	/** ids of the things they decided on: rules that change judge none of them again */
	decided?: string[];
};

export type CollectContext = {
	/** their answers to the questions of module.json, as they are in the app today, defaults included;
	 * null: not answered */
	answers: Answers;
	/** what the app gives to its collect (`computer.now`); null: nothing. Parse it */
	given: unknown;
	/** place, language, currency, principles */
	subject: Subject;
	/** what they asked for in the app and that waits */
	requests: WaitingRequest[];
	/** which of these ids an earlier run dealt with: no need to read their page again, nor to return them.
	 * Returned all the same, they bring their newer facts and cost no verdict */
	known: (ids: string[]) => Set<string>;
	/** a line for whoever reads the run */
	log: (text: string) => void;
	/** give it to fetch: it stops a run that takes too long */
	signal: AbortSignal;
};

export type Collect = (
	context: CollectContext,
) => Promise<z.input<typeof collectedSchema>>;
