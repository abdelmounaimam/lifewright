// One look at the outside for one person, the first two steps of `lw work`: worker/collect.ts of the app
// reads the sources, then Claude judges what is new (judge.ts). What a look learned stays in
// .data/work/<id>/<person>/ on this computer:
//
//   things.json  each thing, its verdict, and what the app was told of it
//   last.json    what the last run gave
//
// A run that fails leaves what is there as good as it was.

import { randomUUID } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { KEEP, usableAnswers } from "@lifewright/core/module";
import { type Profile, subjectOf } from "@lifewright/core/profile";
import { issuesOf } from "@lifewright/core/profile/server";
import type { Entry } from "@lifewright/core/registry";
import {
	type Collect,
	collectedSchema,
	type Item,
	type Run,
	type Source,
	type Taken,
	type Verdict,
	type VerdictFields,
	type WaitingRequest,
} from "@lifewright/core/worker";

import { judge, type Rules, rulesOf } from "./judge.ts";
import { Refusal } from "./shell.ts";

const COLLECTS_WITHIN_MS = 30 * 60_000;
/** A thing that no source showed for so long is forgotten. */
const FORGOTTEN_AFTER_MS = 90 * 86_400_000;
/** A source that showed this much and then nothing is broken, not quiet. */
const USUALLY_MANY = 10;

/** A thing that Claude never has a verdict for is left out after so many runs, and is not paid for again
 * before --again. */
const UNJUDGED_RUNS = 3;
export const UNJUDGED = "could not be judged";

const COLLECT = "worker/collect.ts";
const GUIDE = "worker/JUDGE.md";

/** The words of an error, short and on one line: they are shown, sent and said again. */
export const said = (e: unknown) =>
	(e instanceof Error ? e.message : String(e))
		.replaceAll(/\s+/g, " ")
		.slice(0, 300);

// ---- what stays on this computer ----

export const workFolder = (id: string, root: string) =>
	join(root, ".data", "work", id);

export const readJson = <T>(file: string, empty: T): T =>
	existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : empty;

/** In one step: a run that is cut leaves the file of the one before. */
export function writeJson(file: string, content: unknown) {
	mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
	writeFileSync(`${file}.new`, JSON.stringify(content, null, 1), {
		mode: 0o600,
	});
	renameSync(`${file}.new`, file);
}

/** What the last run gave, for one person. */
type Note = {
	run: Run;
	lastGoodAt: string | null;
	/** how much each source showed the last time it showed something */
	usual: Record<string, number>;
};

const noteFile = (id: string, person: string, root: string) =>
	join(workFolder(id, root), person, "last.json");

export const readNote = (id: string, person: string, root: string) =>
	readJson<Note | null>(noteFile(id, person, root), null);

export function writeNote(id: string, person: string, run: Run, root: string) {
	const before = readNote(id, person, root);
	const usual = { ...before?.usual };
	for (const s of run.sources) if (s.found) usual[s.name] = s.found;
	writeJson(noteFile(id, person, root), {
		run,
		lastGoodAt: run.ok ? run.lookedAt : (before?.lastGoodAt ?? null),
		usual,
	} satisfies Note);
}

type Thing = {
	item: Item;
	/** the last time a source showed it */
	seen: string;
	verdict?: Verdict;
	/** the name of the rules it was judged with */
	rules?: string;
	/** how many runs had verdicts, and none for this one */
	unjudged?: number;
	/** what the app was told; absent: nothing yet */
	told?: "kept" | "left out";
};

function saveThings(file: string, things: Map<string, Thing>) {
	const oldest = new Date(Date.now() - FORGOTTEN_AFTER_MS).toISOString();
	writeJson(
		file,
		[...things.values()].filter((t) => t.seen > oldest),
	);
}

/** The app holds an older day again: what it was told since is not there any more. The verdicts stay, they
 * are paid for. Returns whether something was forgotten. */
export function forgetTold(id: string, root: string): boolean {
	const folder = workFolder(id, root);
	if (!existsSync(folder)) return false;
	let some = false;
	for (const person of readdirSync(folder)) {
		const file = join(folder, person, "things.json");
		const things = readJson<Thing[]>(file, []);
		if (!things.some((t) => t.told)) continue;
		some = true;
		writeJson(
			file,
			things.map((t) => ({ ...t, told: undefined })),
		);
	}
	return some;
}

// ---- the worker of an app ----

type Worker = {
	collect: Collect;
	verdict?: VerdictFields;
	guide: string | null;
};

/** The worker of an app, or what is missing in it. */
export async function readWorker(
	entry: Entry,
	root: string,
): Promise<Worker | string[]> {
	const { worker } = entry.module;
	if (!worker) return ["module.json has no worker"];
	const folder = join(root, entry.path);
	const file = join(folder, COLLECT);
	if (!existsSync(file)) return [`${COLLECT} does not exist`];
	const problems: string[] = [];
	let code: Partial<Worker> = {};
	const here = process.cwd();
	try {
		// the code of an app is written for its bundler: the same help as in its tests, from its folder
		process.chdir(folder);
		await import(
			pathToFileURL(join(root, "packages/app/scripts/ts-hooks.mjs")).href
		);
		code = (await import(pathToFileURL(file).href)) as Partial<Worker>;
		if (typeof code.collect !== "function")
			problems.push(`${COLLECT} has no "export const collect"`);
	} catch (e) {
		problems.push(`${COLLECT} does not load: ${said(e)}`);
	} finally {
		process.chdir(here);
	}
	const guide = existsSync(join(folder, GUIDE))
		? readFileSync(join(folder, GUIDE), "utf8")
		: null;
	if (worker.judge && !guide?.trim())
		problems.push(`${GUIDE} does not exist or is empty`);
	if (!worker.judge && guide)
		problems.push(`there is a ${GUIDE}, but module.json has no judge`);
	return problems.length || !code.collect
		? problems
		: { collect: code.collect, verdict: code.verdict, guide };
}

/** Runs the collect of the app, and never longer than it may. */
async function collectWith(
	collect: Collect,
	context: Omit<Parameters<Collect>[0], "signal">,
) {
	const stop = new AbortController();
	let timer: NodeJS.Timeout | undefined;
	const late = new Promise<never>((_, fail) => {
		timer = setTimeout(() => {
			fail(new Refusal("Reading the sources took more than 30 minutes."));
			stop.abort();
			// what does not listen to the signal would hold this command open
			setTimeout(() => process.exit(1), 60_000).unref();
		}, COLLECTS_WITHIN_MS);
	});
	let given: unknown;
	try {
		given = await Promise.race([
			collect({ ...context, signal: stop.signal }),
			late,
		]);
	} catch (e) {
		if (e instanceof Refusal) throw e;
		// the place helps whoever repairs it
		console.error(e);
		throw new Refusal(`${COLLECT} stopped: ${said(e)}`);
	} finally {
		clearTimeout(timer);
	}
	const parsed = collectedSchema.safeParse(given);
	if (!parsed.success)
		throw new Refusal(
			`${COLLECT} gave back something else than expected: ${issuesOf(parsed.error).slice(0, 5).join("; ")}`,
		);
	return parsed.data;
}

/** A source that showed many things and now none has changed its page: that is no quiet day. */
export const orBroken = (s: Source, usual = 0): Source =>
	s.ok && !s.found && usual >= USUALLY_MANY
		? {
				...s,
				ok: false,
				problem: `It answered but showed nothing, and it showed ${usual} before: its page may have changed. If it is empty for good, take it out of ${COLLECT}.`,
			}
		: s;

// ---- one look ----

export type Found = {
	person: string;
	run: Run;
	/** what the app gets */
	items: Item[];
	/** to call once the app has it, with the places in `items` of what it did not take */
	told: (refused?: number[]) => void;
	/** what the app did not take, and why */
	refused?: Taken["refused"];
};

const NOTHING: Run["counts"] = {
	seen: 0,
	before: 0,
	kept: 0,
	waiting: 0,
	leftOut: {},
};

/** A run that sends nothing, and why. */
export function failedRun(why: unknown, run?: Run): Run {
	const now = new Date().toISOString();
	return {
		lookedAt: now,
		sources: [],
		...run,
		id: randomUUID(),
		endedAt: now,
		ok: false,
		problem: said(why),
		counts: { ...(run?.counts ?? NOTHING), kept: 0 },
		dropped: [],
	};
}

/** Collects and judges for one person. It does not throw: a run that failed says why. */
export async function look(
	entry: Entry,
	profile: Profile,
	worker: Worker,
	person: string,
	o: {
		/** judges again what is on disk, without collecting */
		again?: boolean;
		requests: WaitingRequest[];
		say: (text: string) => void;
		root: string;
	},
): Promise<Found> {
	const m = entry.module;
	const folder = join(workFolder(m.id, o.root), person);
	const run: Run = {
		id: randomUUID(),
		lookedAt: new Date().toISOString(),
		endedAt: "",
		ok: true,
		problem: null,
		sources: [],
		counts: { ...NOTHING },
		dropped: [],
	};
	try {
		const note = readNote(m.id, person, o.root);
		const file = join(folder, "things.json");
		const things = new Map(
			readJson<Thing[]>(file, []).map((t) => [t.item.id, t]),
		);
		const subject = subjectOf(profile, person);
		const answers = usableAnswers(m, subject.modules[m.id] ?? {});
		const rules: Rules | null = worker.guide
			? rulesOf(m, worker.guide, answers, subject, worker.verdict)
			: null;

		/** what this run is about */
		let scope: Thing[];
		if (o.again) {
			if (!rules) throw new Refusal(`${m.name} has no judge.`);
			// what was on show the most recently comes first
			scope = [...things.values()].sort((a, b) => (a.seen < b.seen ? 1 : -1));
			if (!scope.length)
				throw new Refusal("Nothing was collected yet: run it without --again.");
			// judged now, but looked at then: a dry run counts, it did collect
			run.lookedAt = scope[0].seen;
			run.sources = note?.run.sources ?? [];
			run.counts.seen = scope.length;
		} else {
			const before = new Set<string>();
			const known = (ids: string[]) => {
				const dealtWith = ids.flatMap((id) => {
					const thing = things.get(id);
					if (!thing?.told) return [];
					thing.seen = run.lookedAt;
					before.add(id);
					return [id];
				});
				return new Set(dealtWith);
			};
			const collected = await collectWith(worker.collect, {
				answers,
				subject,
				requests: o.requests,
				known,
				log: (text) => o.say(`  ${text}`),
			});
			run.sources = collected.sources.map((s) =>
				orBroken(s, note?.usual[s.name]),
			);
			if (!collected.items.length && run.sources.every((s) => !s.ok))
				throw new Refusal(
					`No source answered. ${run.sources.map((s) => `${s.name}: ${s.problem ?? "no reason given"}`).join(" ")}`,
				);
			// two sources may show the same thing
			const items = new Map(collected.items.map((i) => [i.id, i]));
			known([...items.keys()]);
			scope = [...items].map(([id, item]) => ({
				...things.get(id),
				item,
				seen: run.lookedAt,
			}));
			for (const t of scope) things.set(t.item.id, t);
			run.counts.seen = run.sources.reduce((sum, s) => sum + s.found, 0);
			run.counts.before = before.size;
			run.counts.leftOut = collected.leftOut;
		}

		if (rules) {
			const toJudge = scope.filter(
				(t) => !t.verdict || (o.again && t.rules !== rules.name),
			);
			const now = toJudge.slice(0, m.worker?.judge?.atMost);
			saveThings(file, things);
			await judge(
				now.map((t) => t.item),
				rules,
				folder,
				(i, verdict) => Object.assign(now[i], { verdict, rules: rules.name }),
				() => saveThings(file, things),
			);
			for (const t of now) {
				if (t.rules === rules.name) continue;
				t.unjudged = (t.unjudged ?? 0) + 1;
				// without the name of the rules: --again still tries it
				if (t.unjudged >= UNJUDGED_RUNS && !t.verdict)
					t.verdict = { verdict: UNJUDGED, why: "" };
			}
			run.counts.waiting = scope.filter((t) => !t.verdict).length;
			const older = scope.filter((t) => t.verdict && t.rules !== rules.name);
			if (older.length && !o.again)
				o.say(
					`  ${older.length} things keep the verdict of other rules (${GUIDE} or an answer has changed since): --again judges them again.`,
				);
		}
		saveThings(file, things);

		const settled = scope.filter((t) => !rules || t.verdict);
		const isKept = (t: Thing) => !rules || t.verdict?.verdict === KEEP;
		const kept = settled.filter(isKept);
		run.counts.kept = kept.filter((t) => t.told !== "kept").length;
		for (const t of settled) {
			if (isKept(t) || t.told === "left out") continue;
			const why = t.verdict?.verdict ?? "";
			run.counts.leftOut[why] = (run.counts.leftOut[why] ?? 0) + 1;
			if (t.told === "kept") run.dropped.push(t.item.id);
		}
		run.endedAt = new Date().toISOString();
		return {
			person,
			run,
			items: kept.map(({ item, verdict }) => {
				if (!verdict) return item;
				const { verdict: _, ...rest } = verdict;
				return { ...item, verdict: rest };
			}),
			told(refused = []) {
				const not = new Set(refused.map((n) => kept[n]));
				for (const t of settled)
					if (!not.has(t)) t.told = isKept(t) ? "kept" : "left out";
				saveThings(file, things);
			},
		};
	} catch (e) {
		if (!(e instanceof Refusal)) console.error(e);
		return { person, run: failedRun(e, run), items: [], told: () => {} };
	}
}
