// What must hold when a computer works by itself: a broken source never looks like a quiet day, nothing is
// judged twice nor lost, what strangers wrote finds nothing to use, and a run that fails harms nothing.

import assert from "node:assert/strict";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, afterEach, test } from "node:test";

import { moduleSchema } from "@lifewright/core/module";
import { profileSchema } from "@lifewright/core/profile";
import type { Entry } from "@lifewright/core/registry";
import type { Collect, Now } from "@lifewright/core/worker";

import { assistantCommand } from "./assistant.ts";
import { ENGINES } from "./engines.ts";
import { refuseWithoutJudge } from "./judge.ts";
import {
	forgetTold,
	type Found,
	look,
	readWorker,
	UNJUDGED,
	writeNote,
} from "./look.ts";
import { type Call, fakeJudges, workWith } from "./test-judges.ts";
import { reportOf, workToSay } from "./work.ts";

const root = mkdtempSync(join(tmpdir(), "lifewright-work-"));
const programs = join(root, "programs");
const judges = fakeJudges(programs);
workWith("claude", root);
const PATH = process.env.PATH;
process.env.PATH = `${programs}${delimiter}${PATH}`;
const KEYS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "CODEX_API_KEY"];
for (const key of KEYS) process.env[key] = "never used";
after(() => {
	process.env.PATH = PATH;
	for (const key of KEYS) delete process.env[key];
	rmSync(root, { recursive: true, force: true });
});
afterEach(() => {
	rmSync(join(root, ".data"), { recursive: true, force: true });
	for (const state of ["limit", "newer", "curious"])
		rmSync(join(programs, state), { force: true });
	workWith("claude", root);
	judges.calls();
});

const entry = (judge: object | null = {}): Entry => ({
	origin: "extensions",
	path: "extensions/my_homes",
	module: moduleSchema.parse({
		version: 1,
		id: "my_homes",
		name: "Homes",
		tagline: "Homes to visit.",
		kinds: ["app", "worker"],
		status: "ready",
		app: { port: 3401, accent: 1, connector: true },
		worker: {
			does: "Reads a page.",
			staleAfterHours: 24,
			judge: judge && { atMost: 3, reasons: ["too far"], ...judge },
		},
		questions: [
			{ id: "budget", ask: "How much a month?", why: "x", type: "number" },
		],
	}),
});
// held to the same rules as Claude Code, before they are offered to anybody
ENGINES.codex.proven = true;
ENGINES.opencode.proven = true;

const profile = profileSchema.parse({
	version: 1,
	owner: "sam",
	modules: ["my_homes"],
	people: {
		sam: {
			name: "Sam",
			language: "en",
			locale: "en-CA",
			timeZone: "America/Toronto",
			country: "CA",
			currency: "CAD",
			principles: ["no loans"],
			modules: { my_homes: { budget: 900 } },
		},
	},
});

const page = (...ids: string[]): Collect =>
	(async () => ({
		items: ids.map((id) => ({ id, title: `Home ${id}` })),
		sources: [{ name: "The page", ok: true, found: ids.length }],
	})) satisfies Collect;

const heard: string[] = [];
const run = (
	collect: Collect,
	o: { again?: boolean; guide?: string; entry?: Entry; now?: Now } = {},
) => {
	const e = o.entry ?? entry();
	return look(
		e,
		profile,
		{ collect, guide: e.module.worker?.judge ? (o.guide ?? "Near.") : null },
		"sam",
		{
			again: o.again,
			now: o.now,
			requests: [],
			say: (text) => heard.push(text),
			root,
		},
	);
};
/** The app has it, as after a real send. */
const sent = (found: Found) => {
	assert.equal(found.run.problem, null);
	found.told();
	writeNote("my_homes", "sam", found.run, root);
	return found;
};
const ids = (found: Found) => found.items.map((i) => i.id);
const asked = () => judges.calls().map((c) => c.things.map((t) => t.id));

test("what is new is judged, once; the rest of a long list waits its turn", async () => {
	const first = sent(await run(page("a", "far1", "c", "d", "far2")));
	assert.deepEqual(ids(first), ["a", "c"]);
	assert.deepEqual(first.items[0].verdict, { why: "Because of a" });
	assert.deepEqual(first.run.counts, {
		seen: 5,
		before: 0,
		kept: 2,
		waiting: 2,
		leftOut: { "too far": 1 },
	});
	assert.deepEqual(asked(), [["a", "far1", "c"]]);

	const second = sent(await run(page("a", "far1", "c", "d", "far2")));
	assert.deepEqual(asked(), [["d", "far2"]]);
	assert.deepEqual(second.run.counts, {
		seen: 5,
		before: 3,
		kept: 1,
		waiting: 0,
		leftOut: { "too far": 1 },
	});
	assert.deepEqual(ids(second), ["a", "c", "d"], "with their newer facts");
	sent(await run(page("a", "d")));
	assert.deepEqual(asked(), []);
});

test("what strangers wrote finds nothing to use, and only their text is data", async () => {
	const without = {
		claude({ args }: Call) {
			const after = (name: string) => args[args.indexOf(name) + 1];
			assert.equal(after("--tools"), "");
			assert.equal(after("--setting-sources"), "");
			assert.ok(args.includes("--strict-mcp-config"));
			assert.ok(args.includes("--no-session-persistence"));
		},
		codex({ args }: Call) {
			for (const flag of [
				"--ephemeral",
				"--ignore-user-config",
				"--strict-config",
				"read-only",
			])
				assert.ok(args.includes(flag), flag);
			for (const part of ["shell_tool", "apps", "plugins", "hooks"])
				assert.equal(args[args.indexOf(part) - 1], "--disable", part);
		},
		opencode({ args, settings, variables }: Call) {
			assert.ok(args.includes("--pure"));
			assert.deepEqual(settings.agent?.["lifewright-judge"].permission, {
				"*": "deny",
			});
			assert.ok(variables.includes("OPENCODE_DISABLE_PROJECT_CONFIG"));
			assert.ok(variables.includes("OPENCODE_DB"), "not kept");
		},
	};
	for (const assistant of ["claude", "codex", "opencode"] as const) {
		workWith(assistant, root);
		const found = await run(page("a", "far1"));
		assert.equal(found.run.problem, null, assistant);
		assert.deepEqual(ids(found), ["a"]);
		const [call] = judges.calls();
		assert.equal(call.program, assistant);
		without[assistant](call);
		assert.deepEqual(call.folder, [], "an empty folder");
		for (const key of KEYS) assert.ok(!call.variables.includes(key), key);
		for (const known of ["Near.", "How much a month? 900", "no loans"]) {
			assert.ok(call.rules.includes(known), known);
			assert.ok(!call.args.join().includes(known), "not for other programs");
		}
		assert.ok(!call.rules.includes("Home a"));
		rmSync(join(root, ".data"), { recursive: true });
	}
});

test("a version that keeps a tool, or uses one, judges nothing", async () => {
	for (const assistant of ["codex", "opencode"]) {
		workWith(assistant, root);
		writeFileSync(join(programs, "newer"), "");
		const newer = await run(page("a"));
		assert.match(newer.run.problem ?? "", /keeps 1 tools in hand/);
		assert.deepEqual(asked(), [], "it was given nothing to read");
		rmSync(join(programs, "newer"));
		writeFileSync(join(programs, "curious"), "");
		const curious = await run(page("a"));
		assert.match(curious.run.problem ?? "", /something else than answer/);
		assert.deepEqual(curious.items, []);
		rmSync(join(programs, "curious"));
		writeFileSync(join(programs, "limit"), "");
		assert.match((await run(page("a"))).run.problem ?? "", /hit your limit/);
		rmSync(join(programs, "limit"));
		judges.calls();
	}
});

test("another assistant judges nothing again, and one that cannot judge says who can", async () => {
	sent(await run(page("a")));
	judges.calls();
	workWith("codex", root);
	sent(await run(page("a", "b")));
	assert.deepEqual(asked(), [["b"]]);
	const refused = (assistant: string) => {
		workWith(assistant, root);
		assert.throws(() => refuseWithoutJudge("small", root), {
			message: /Cursor cannot judge.*Claude Code can.*the app works/s,
		});
	};
	refused("Cursor");
	const say = () => {};
	assistantCommand(["--judge", "codex"], say, root);
	refuseWithoutJudge("small", root);
	assert.throws(() => assistantCommand(["--judge", "cursor"], say, root));
	assistantCommand(["opencode"], say, root);
	assert.throws(() => refuseWithoutJudge("small", root), /--model/);
	assistantCommand(["--model", "any/small"], say, root);
	refuseWithoutJudge("small", root);
});

test("what they changed in the app wins over what they answered at setup", async () => {
	let read: unknown;
	const reads: Collect = async (context) => {
		read = [context.answers, context.given];
		return page("a")(context);
	};
	const now = { answers: { budget: 1200 }, given: { pages: ["one"] } };
	await run(reads, { now });
	assert.deepEqual(read, [{ budget: 1200 }, { pages: ["one"] }]);
	assert.ok(judges.calls()[0].rules.includes("How much a month? 1200"));
	await run(reads, { now: { answers: { budget: null } } });
	assert.deepEqual(read, [{ budget: null }, null], "taken back in the app");
	await run(reads);
	assert.deepEqual(read, [{ budget: 900 }, null], "an app that says nothing");
});

test("a run that was not sent loses nothing, and pays for no verdict twice", async () => {
	await run(page("a", "far1"));
	judges.calls();
	const next = await run(async ({ known }) => {
		assert.equal(known(["a", "far1"]).size, 0, "the app does not have them");
		return page("a", "far1")({} as never);
	});
	assert.deepEqual(asked(), []);
	assert.deepEqual(ids(next), ["a"]);
	assert.equal(next.run.counts.kept, 1);
	assert.deepEqual(next.run.counts.leftOut, { "too far": 1 });
});

test("a collect that skips what is known says so, and it is counted", async () => {
	sent(await run(page("a", "far1")));
	const next = await run(async ({ known }) => {
		const dealtWith = known(["a", "far1", "new"]);
		assert.deepEqual([...dealtWith], ["a", "far1"]);
		return {
			items: [{ id: "new" }],
			sources: [{ name: "The page", ok: true, found: 3 }],
			leftOut: { "too expensive": 0 },
		};
	});
	assert.equal(next.run.counts.before, 2);
	assert.deepEqual(ids(next), ["new"]);
});

test("a source that does not work never looks like a quiet day", async () => {
	const many = Array.from({ length: 12 }, (_, i) => `h${i}`);
	sent(await run(page(...many)));
	const silent = await run(async () => ({
		items: [],
		sources: [
			{ name: "The page", ok: true, found: 0 },
			{ name: "The other", ok: true, found: 0 },
		],
	}));
	assert.equal(silent.run.ok, true, "the other one may be quiet");
	assert.deepEqual(
		silent.run.sources.map((s) => s.ok),
		[false, true],
	);
	assert.match(reportOf(silent), /The page: DID NOT WORK\. .*12 before/);

	const none = await run(async () => ({
		items: [],
		sources: [{ name: "The page", ok: false, found: 0, problem: "503" }],
	}));
	assert.equal(none.run.ok, false);
	assert.match(none.run.problem ?? "", /No source answered\. The page: 503/);
});

test("a run that fails leaves what was there", async () => {
	sent(await run(page("a", "b")));
	const things = join(root, ".data/work/my_homes/sam/things.json");
	const before = readFileSync(things, "utf8");
	for (const collect of [
		async () => {
			throw new Error("the page moved");
		},
		(async () => ({ items: "many" })) as unknown as Collect,
	]) {
		const found = await run(collect as Collect);
		assert.equal(found.run.ok, false);
		assert.deepEqual(found.items, []);
		assert.match(reportOf(found), /FAILED, nothing was sent/);
	}
	assert.equal(readFileSync(things, "utf8"), before);

	writeFileSync(join(programs, "limit"), "");
	const stopped = await run(page("a", "b", "c"));
	assert.match(stopped.run.problem ?? "", /hit your limit/);
	rmSync(join(programs, "limit"));
	judges.calls();
	assert.deepEqual(ids(await run(page("a", "b", "c"))), ["a", "b", "c"]);
	assert.deepEqual(asked(), [["c"]]);
});

test("one text that spoils the answer costs only itself, and is not tried for ever", async () => {
	const found = sent(await run(page("a", "SPOILS", "far1")));
	assert.deepEqual(ids(found), ["a"]);
	assert.deepEqual(found.run.counts.leftOut, { "too far": 1 });
	assert.equal(found.run.counts.waiting, 1, "nobody judged it: it waits");
	sent(await run(page("SPOILS", "b")));
	const third = sent(await run(page("SPOILS", "c")));
	assert.deepEqual(third.run.counts.leftOut, { [UNJUDGED]: 1 });
	judges.calls();
	sent(await run(page("SPOILS", "d")));
	assert.deepEqual(asked(), [["d"]]);
	await run(page(), { again: true });
	assert.deepEqual(asked()[0], ["SPOILS"], "--again still tries it");
});

test("a judge that has no verdict for anything is a failed run, even for one thing", async () => {
	const found = await run(page("SPOILS"));
	assert.match(found.run.problem ?? "", /no usable verdict/);
	const things = join(root, ".data/work/my_homes/sam/things.json");
	assert.doesNotMatch(readFileSync(things, "utf8"), /verdict|told/);
});

test("what the app did not take, or lost with an older backup, is sent again", async () => {
	const found = await run(page("a", "b"));
	found.told([1]);
	assert.deepEqual((await run(page("a", "b"))).run.counts.before, 1);
	assert.equal(forgetTold("my_homes", root), true);
	judges.calls();
	const next = await run(async ({ known }) => {
		assert.equal(known(["a", "b"]).size, 0);
		return page("a", "b")({} as never);
	});
	assert.equal(next.run.counts.kept, 2);
	assert.deepEqual(asked(), [], "the verdicts stay");
	assert.equal(forgetTold("my_homes", root), false);
});

test("--again judges what other rules judged, and says what the app must drop", async () => {
	sent(await run(page("a", "b", "far1")));
	judges.calls();
	assert.deepEqual((await run(page(), { again: true })).run.counts.waiting, 0);
	assert.deepEqual(asked(), [], "the same rules: nothing to judge");

	// the fake judges by the id: a verdict that changes is written by hand
	const file = join(root, ".data/work/my_homes/sam/things.json");
	writeFileSync(
		file,
		readFileSync(file, "utf8").replace('"title": "Home b"', '"title": "far"'),
	);
	const again = await run(page(), { again: true, guide: "Nearer." });
	assert.equal(asked().flat().length, 3);
	assert.deepEqual(ids(again), ["a"]);
	assert.deepEqual(again.run.dropped, ["b"]);
});

/** The fake judges by the words: rules that change are a word that changes. */
const reword = (from: string, to: string) => {
	const file = join(root, ".data/work/my_homes/sam/things.json");
	writeFileSync(file, readFileSync(file, "utf8").replaceAll(from, to));
};

test("rules that changed judge again what the sources still show, a limited number a run, each once", async () => {
	const all = ["a", "b", "far1", "d", "e"];
	sent(await run(page(...all)));
	sent(await run(page(...all)));
	judges.calls();
	heard.length = 0;
	// the collect skips what is known, as one that opens a page for each thing does
	const skips: Collect = async ({ known }) => {
		known(all);
		return {
			items: [{ id: "new", title: "Home new" }],
			sources: [{ name: "The page", ok: true, found: 6 }],
		};
	};
	reword('"title": "Home b"', '"title": "far"');
	reword('"id": "far1"', '"id": "f1"');
	reword("Home far1", "Home f1");
	all[2] = "f1";
	const now = { answers: { budget: 1200 }, decided: ["e"] };
	const first = sent(await run(skips, { now }));
	assert.deepEqual(asked(), [["new"], ["a", "b"]], "what is new comes first");
	assert.deepEqual(first.run.dropped, ["b"]);
	assert.deepEqual(ids(first), ["new", "a"], "with the sentence of today");
	assert.equal(first.run.counts.waiting, 2);
	assert.match(heard.join(), /2 judged again.* 2 more .*judges 3 at most/);

	const second = sent(await run(skips, { now }));
	assert.deepEqual(asked(), [["d", "f1"]], "never what they decided on");
	assert.deepEqual(ids(second).sort(), ["d", "f1", "new"], "one is back");
	sent(await run(skips, { now }));
	assert.deepEqual(asked(), [], "once for a change");
	await run(async () => ({
		items: [],
		sources: [{ name: "The page", ok: true, found: 0 }],
	}));
	assert.deepEqual(asked(), [], "what no source shows costs nothing");
});

test("a change of rules never holds back what is new, nor asks for ever", async () => {
	sent(await run(page("a", "b")));
	reword("Home b", "SPOILS");
	const spoiled: Collect = async (context) => {
		context.known(["a", "b"]);
		return page("c")(context);
	};
	for (let i = 0; i < 3; i++) {
		const found = sent(await run(spoiled, { guide: "Nearer." }));
		assert.ok(ids(found).includes("c"));
	}
	judges.calls();
	sent(await run(spoiled, { guide: "Nearer." }));
	assert.deepEqual(asked(), []);

	writeFileSync(join(programs, "limit"), "");
	const found = await run(page("a", "c"), { guide: "Even nearer." });
	assert.equal(found.run.problem, null, "their quota is gone: it can wait");
	assert.deepEqual(ids(found), ["a", "c"]);
	assert.equal(found.run.counts.waiting, 2);
});

test("a long text keeps its end, and the cut is said", async () => {
	const text = `Start. ${"word ".repeat(4000)}Pay: 30,000.`;
	await run(async () => ({
		items: [{ id: "a", text }],
		sources: [{ name: "The page", ok: true, found: 1 }],
	}));
	const [call] = judges.calls();
	const [{ text: read }] = call.things as unknown as { text: string }[];
	assert.ok(read.startsWith("Start.") && read.endsWith("Pay: 30,000."));
	assert.match(read, /\[\d+ characters are cut here\]/);
	assert.ok(read.length < 6100);
	assert.match(call.rules, /characters are cut here/);
});

test("what the collect gives back goes to the app, and not with a run that failed", async () => {
	const back = { gone: ["x"] };
	const collect: Collect = async (context) => ({
		...(await page("a")(context)),
		back,
	});
	assert.deepEqual((await run(collect)).run.back, back);
	const none = await run(async (context) => ({
		...(await collect(context)),
		items: [{ id: "SPOILS" }],
	}));
	assert.equal(none.run.ok, false);
	assert.equal(none.run.back, undefined);
});

test("--again after a dry run: it collected, so there is something to judge again", async () => {
	const nothing = await run(page(), { again: true });
	assert.match(nothing.run.problem ?? "", /Nothing was collected yet/);
	const dry = await run(page("a", "far1"));
	judges.calls();
	const again = await run(page(), { again: true, guide: "Nearer." });
	assert.deepEqual(asked().flat().sort(), ["a", "far1"]);
	assert.deepEqual(ids(again), ["a"]);
	assert.equal(again.run.lookedAt, dry.run.lookedAt);
});

test("without a judge, everything is sent and nothing is asked", async () => {
	const found = sent(await run(page("a", "far1"), { entry: entry(null) }));
	assert.deepEqual(found.items, [
		{ id: "a", title: "Home a" },
		{ id: "far1", title: "Home far1" },
	]);
	assert.deepEqual(asked(), []);
	assert.equal(
		(await run(page("a", "far1"), { entry: entry(null) })).run.counts.kept,
		0,
	);
});

test("a conversation starts with what failed, what is old and what waits", async () => {
	const now = Date.now();
	const says = (at = now) => workToSay([entry()], profile, root, at);
	assert.equal(says(), null, "it never ran here");
	sent(await run(page("a")));
	assert.equal(says(), null, "all is well");
	assert.match(says(now + 3 * 86_400_000) ?? "", /nothing since \d{4}-/);
	const failed = await run(async () => {
		throw new Error("the page moved");
	});
	writeNote("my_homes", "sam", failed.run, root);
	assert.match(says() ?? "", /the last run failed on .*last\.json/);
	assert.doesNotMatch(
		says() ?? "",
		/page moved/,
		"it may be a stranger's words",
	);
	writeFileSync(join(root, ".data/work/my_homes/requests.json"), "2");
	assert.match(says() ?? "", /2 requests waited/);
	writeFileSync(join(root, ".data/work/my_homes/sam/last.json"), "{ half");
	assert.match(says() ?? "", /cannot be read/);
});

test("a worker is whole, or what is missing is said", async () => {
	const folder = join(root, "extensions/my_homes");
	const put = (file: string, text: string) => {
		mkdirSync(join(folder, "worker"), { recursive: true });
		mkdirSync(join(folder, "src"), { recursive: true });
		writeFileSync(join(folder, file), text);
	};
	mkdirSync(join(root, "packages/app/scripts"), { recursive: true });
	writeFileSync(
		join(root, "packages/app/scripts/ts-hooks.mjs"),
		readFileSync(
			join(import.meta.dirname, "../../packages/app/scripts/ts-hooks.mjs"),
		),
	);
	const says = async (e = entry()) => {
		const worker = await readWorker(e, root);
		return Array.isArray(worker) ? worker.join() : "whole";
	};
	assert.match(await says(), /collect\.ts does not exist/);
	put("src/contract.ts", 'export { limit } from "./limit";');
	put("src/limit.ts", "export const limit: number = 3;");
	put(
		"worker/collect.ts",
		'import { limit } from "#/contract";\nexport const collect = async () => limit;',
	);
	assert.match(await says(), /JUDGE\.md does not exist or is empty/);
	put("worker/JUDGE.md", "Near.");
	assert.equal(await says(), "whole", "it shares the code of the app");
	assert.match(await says(entry(null)), /no judge/);
	assert.ok(existsSync(folder));
});
