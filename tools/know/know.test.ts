// A small subject from its first file to the value an app receives, with the commands the assistant runs.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";

import type { Distilled, Statement } from "@lifewright/core/knowledge";
import { moduleSchema } from "@lifewright/core/module";
import { profileSchema } from "@lifewright/core/profile";
import type { Entry } from "@lifewright/core/registry";

import { formatText, parseText, writeJson } from "./base.ts";
import { knowledgeToSay } from "./give.ts";
import { know, slicesOf } from "./know.ts";
import { pack } from "./pack.ts";

const root = mkdtempSync(join(tmpdir(), "lifewright-know-"));
after(() => rmSync(root, { recursive: true, force: true }));
// a command that finds something to correct says so to the shell: not to the test runner
afterEach(() => {
	process.exitCode = 0;
});
/** An app that is online, as far as the command knows: what it is sent, it holds. */
const held = new Map<string, string>();
const app = createServer((req, res) => {
	const subject = new URL(req.url ?? "", "http://x").searchParams.get(
		"subject",
	);
	const hashOf = (pack: string) =>
		createHash("sha256").update(pack).digest("hex");
	const answer = (body: unknown) => res.end(JSON.stringify(body));
	let body = "";
	req.on("data", (some) => (body += some));
	req.on("end", () => {
		if (!subject)
			return answer({
				held: [...held].map(([subject, pack]) => ({
					subject,
					hash: hashOf(pack),
				})),
			});
		if (req.method === "DELETE")
			return answer({ removed: held.delete(subject) });
		held.set(subject, body);
		answer({ hash: hashOf(body) });
	});
});
const garden: Entry = {
	origin: "extensions",
	path: "extensions/my_garden",
	module: moduleSchema.parse({
		version: 1,
		id: "my_garden",
		name: "Garden",
		tagline: "What grows.",
		kinds: ["app"],
		status: "ready",
		app: { port: 3401, accent: 1, connector: true },
	}),
};
const person = {
	language: "en",
	locale: "en-CA",
	timeZone: "America/Toronto",
	country: "CA",
	currency: "CAD",
};
const profile = profileSchema.parse({
	version: 1,
	owner: "sam",
	modules: ["my_garden"],
	people: { sam: { ...person, name: "Sam" }, kim: { ...person, name: "Kim" } },
});
const run = async (...args: string[]) => {
	const said: string[] = [];
	const say = (text: string) => void said.push(text);
	const apps = async () => ({ profile, apps: [garden] });
	await know(args, { say, apps, sameSecrets: async () => {} }, root);
	return said.join("\n");
};
const inside = (...path: string[]) =>
	join(root, "knowledge", "plants", ...path);

const early =
	"Welcome to the balcony.\n\nWater every pot on Sunday, a full litre, whatever the weather is that week.\n\nMy neighbour Tom says that talking to a fern makes it grow, and he means it.";
const late =
	"I was wrong for years about watering pots.\n\nStick a finger in the soil, two centimetres deep, and water only if it is dry.\nNever on fixed days, because the need changes with the heat.";

const statement = (id: string, more: Partial<Statement>): Statement => ({
	id,
	topic: "watering",
	says: "x",
	place: "¶ 2",
	quote: "x",
	kind: "advice",
	question: "When should I water?",
	words: ["schedule", "holiday"],
	...more,
});
const first = (): Distilled => ({
	version: 1,
	id: "early",
	summary: "Watering on fixed days.",
	statements: [
		statement("early#1", {
			says: "Pots get one litre every Sunday.",
			quote: "Water every pot on Sunday, a full litre",
			replacedBy: "late#1",
		}),
		statement("early#2", {
			topic: "beliefs",
			says: "Talking to a fern makes it grow.",
			place: "¶ 3",
			quote: "talking to a fern makes it grow",
			kind: "opinion",
			voice: "Tom",
			question: "Should I talk to my plants?",
		}),
	],
});
const second = (): Distilled => ({
	version: 1,
	id: "late",
	summary: "Watering when the soil is dry.",
	statements: [
		statement("late#1", {
			says: "Pots are watered when the first two centimetres of soil are dry.",
			quote: "water only if it is dry never on fixed days",
		}),
	],
});
const put = (d: Distilled) =>
	writeJson(inside("statements", `${d.id}.json`), d);

test("from nothing to texts: each step says what is next", async () => {
	assert.match(await run("status"), /know new/);
	await assert.rejects(run("new", "My Plants"), /plain letters/);
	await assert.rejects(run("search", "plants", "x"), /There is no subject/);
	await run("new", "plants");
	await assert.rejects(run("new", "plants"), /exists already/);
	assert.match(await run("status"), /no text yet/);
	writeJson(inside("subject.json"), {
		version: 1,
		name: "Plants",
		why: "the gardener they trust",
		language: "en",
		topics: { watering: "how much and when", beliefs: "what people say" },
		voices: [{ name: "Ana Verde", who: "gardener for 30 years" }],
		notCovered: ["cactus"],
	});
	for (const [name, text, date] of [
		["early", early, "2015"],
		["late", late, "2024-05"],
	]) {
		const file = join(root, `${name}.txt`);
		// a real text is longer than these: the command refuses what holds nothing
		writeFileSync(
			file,
			`${text}\n\n${"So it goes on the balcony. ".repeat(5)}`,
		);
		await run("add", "plants", file, "--author", "Ana Verde", "--date", date);
	}
	const said = await run("status", "plants");
	assert.match(said, /2 texts/);
	assert.match(said, /slice 1, \d+ words: early late/);
	await assert.rejects(
		run("search", "plants", "water"),
		/Nothing is distilled/,
	);
	assert.throws(() => pack("plants", root), /not finished/);
});

test("the check lets nothing pass that was not said, there, by that voice", async () => {
	const wrong = async (change: (s: Statement) => void, expected: RegExp) => {
		const d = first();
		change(d.statements[0]);
		put(d);
		const said = await run("check", "plants", "early");
		assert.match(said, expected);
		assert.equal(process.exitCode, 1);
	};
	put(second());
	await wrong(
		(s) => (s.quote = "Water every pot on Monday, a full litre"),
		/nowhere in the text/,
	);
	await wrong((s) => (s.quote = "a full litre"), /3 words/);
	await wrong((s) => (s.place = "¶ 4"), /these words are at "¶ 2"/);
	await wrong(
		(s) => (s.place = "12:30"),
		/there is no place "12:30": these words are at "¶ 2"/,
	);
	await wrong((s) => (s.topic = "pots"), /not a topic/);
	await wrong((s) => (s.replacedBy = "late#9"), /no statement late#9/);
	await wrong((s) => (s.voice = "Tom"), /someone else/);
	await wrong((s) => (s.id = "other#1"), /the id must be early#1/);
	await wrong((s) => (s.id = "early#2"), /twice/);
	put(first());
	const older = second();
	older.statements[0].replacedBy = "early#1";
	put(older);
	assert.match(await run("check", "plants", "late"), /is older/);
	writeFileSync(inside("statements", "late.json"), '{"version": 1');
	assert.match(await run("check", "plants"), /not JSON/);

	const invented = second();
	invented.statements[0].quote = "Water every pot on Monday, a full litre";
	put(first());
	put(invented);
	const found = await run("search", "plants", "water", "pots");
	assert.doesNotMatch(found, /\(late#1\)$/m);
	assert.match(found, /left out/);
	await assert.rejects(run("quote", "plants", "late#1"), /proves nothing/);

	put(first());
	put(second());
	const said = await run("check", "plants");
	assert.match(said, /0 problems. Who speaks: Ana Verde \(2\), Tom \(1\)/);
	await run("check", "plants", "early");
	assert.match(await run("check", "plants", "nope"), /does not exist/);
});

test("an answer carries its date, its voice, its place, and what replaced it", async () => {
	const said = await run("search", "plants", "water", "pots");
	assert.ok(said.indexOf("late#1") < said.indexOf("early#1"));
	assert.match(said, /\[2024-05, advice\] Ana Verde: /);
	assert.match(said, /REPLACED, never as advice.*\[2024-05\].*\(late#1\)/);
	assert.match(said, /Not covered by these sources: cactus/);
	assert.match(await run("search", "plants", "fern"), /Tom \(GUEST/);
	assert.match(
		await run("search", "plants", "cactus"),
		/No statement has: cactus/,
	);
	const topic = await run("topic", "plants", "watering");
	assert.ok(topic.indexOf("[2024-05") < topic.indexOf("[2015"));
	await assert.rejects(run("topic", "plants"), /beliefs \(1\)/);
	assert.match(await run("text", "plants", "early"), /Watering on fixed days/);
	assert.match(await run("sample", "plants", "-n", "9"), /late#1/);
});

test("a passage by its statement or its place, and words across two blocks", async () => {
	const one = await run("quote", "plants", "late#1");
	assert.match(one, />> \[¶ 2\] Stick a finger/);
	assert.match(one, /2024-05/);
	assert.equal(
		(await run("quote", "plants", "late", "2")).split(">>")[1],
		one.split(">>")[1],
	);
	await assert.rejects(run("quote", "plants", "late", "99"), /from ¶ 1 to ¶ 3/);
	assert.match(await run("grep", "plants", "balcony. Water"), /\[¶ 1\]/);
	assert.match(
		await run("grep", "plants", "/lit(er|re)s?/"),
		/1 texts have it/,
	);
	await assert.rejects(run("grep", "plants", "/(/"), /pattern/);
});

test("the questions measure the search, and the app receives everything but the texts", async () => {
	writeJson(inside("questions.json"), [
		{
			question: "Do I water on Sunday?",
			search: "water dry",
			answers: ["late"],
		},
		{ question: "Which cactus?", search: "cactus", answers: ["late#1"] },
	]);
	const said = await run("test", "plants");
	assert.match(said, /MISSED "cactus"/);
	assert.match(said, /few words: 1 of 2 \(50 %\) in the first 5/);
	writeFileSync(
		inside("SYNTHESIS.md"),
		"Water when dry (late#1), see early#7.\n",
	);
	assert.match(await run("check", "plants"), /no statement early#7/);
	assert.throws(() => pack("plants", root), /1 problems/);
	writeFileSync(inside("SYNTHESIS.md"), "Water when dry (late#1).\n");
	assert.match(await run("status", "plants"), /Ready/);
	const packed = pack("plants", root);
	assert.equal(packed.statements.length, 3);
	assert.equal(packed.synthesis, "Water when dry (late#1).");
	assert.doesNotMatch(JSON.stringify(packed), /So it goes on the balcony/);
});

test("an app gets it once the check is clean, and an older version is said", async () => {
	await new Promise<void>((done) => app.listen(0, "127.0.0.1", done));
	after(() => app.close());
	const { port } = app.address() as AddressInfo;
	const url = `http://127.0.0.1:${port}`;
	mkdirSync(join(root, "profile"));
	writeJson(join(root, "profile", "hosting.json"), {
		version: 1,
		provider: "railway",
		project: "p",
		environment: "e",
		apps: { my_garden: { service: "s", url, live: true } },
	});
	const src = join(root, "extensions", "my_garden", "src");
	mkdirSync(src, { recursive: true });
	writeFileSync(
		join(src, "rules.ts"),
		'export const DRY = "late#1", SUNDAY = "early#1", GONE = "early#9";',
	);
	// what the tests of the app are made of is no rule of it
	writeFileSync(
		join(src, "pack.test-util.ts"),
		'export const OLD = "early#8";',
	);
	writeFileSync(join(src, "rules.test.ts"), 'const OTHER = "early#7";');
	const giveIt = () => run("give", "plants", "my_garden");
	const synthesis = (text: string) =>
		writeFileSync(inside("SYNTHESIS.md"), `${text}\n`);

	synthesis("Water when dry (late#7).");
	await assert.rejects(giveIt(), /1 problems/);
	assert.equal(held.size, 0, "nothing is sent before the check is clean");
	synthesis("Water when dry (late#1).");
	const said = await giveIt();
	assert.match(said, /Garden holds Plants now: 3 statements from 2 texts/);
	assert.match(said, /can question it: Sam, Kim/);
	assert.match(said, /Ana Verde: Pots are watered when/);
	assert.match(said, /REPLACED, never as advice/);
	assert.match(said, /NOT THERE: early#9/);
	assert.doesNotMatch(said, /early#[78]/);
	assert.equal(held.get("plants"), JSON.stringify(pack("plants", root)));
	assert.match(await run("status", "plants"), /my_garden holds this version/);
	assert.equal(knowledgeToSay(["my_garden"], root), null);

	// a file that is written again as it was is no new version
	synthesis("Water when dry (late#1).");
	assert.equal(knowledgeToSay(["my_garden"], root), null);
	synthesis("Water when the soil is dry (late#1).");
	assert.match(
		knowledgeToSay(["my_garden"], root) ?? "",
		/my_garden holds an older version of plants.*know give plants my_garden/,
	);
	assert.equal(knowledgeToSay(["other"], root), null, "an app not used now");
	assert.match(await run("status", "plants"), /holds an older version/);
	const older = held.get("plants") ?? "";
	assert.match(await giveIt(), /took the place of what was given on/);
	held.set("plants", older);
	assert.match(
		await run("status", "plants"),
		/holds an older version/,
		"a restore brought it back: the app is asked, not the note",
	);

	assert.match(await run("take-back", "plants", "my_garden"), /any more/);
	assert.equal(held.size, 0);
	assert.doesNotMatch(await run("status", "plants"), /my_garden/);
	assert.match(await run("take-back", "plants", "my_garden"), /did not hold/);
	await assert.rejects(run("give", "plants"), /Usage/);
});

test("a text is written so that it reads back the same, whatever it holds", () => {
	const head = {
		id: "t",
		title: "Pots: a guide",
		author: "Ana Verde",
		date: "unknown",
		link: "",
		kind: "notes" as const,
		obtained: "a test",
	};
	const blocks = [
		{ place: "p. 1", text: "A sentence of a long page. ".repeat(200).trim() },
		{ place: "p. 2", text: `[p. 9] is what it says. ${"x".repeat(4000)}` },
	];
	const written = formatText({ head, blocks });
	assert.ok(written.split("\n").every((line) => line.length < 1600));
	const { text } = parseText(written.replaceAll("\n", "\r\n"));
	assert.deepEqual(text?.head, head);
	assert.equal(text?.blocks[0].text, blocks[0].text);
	assert.equal(text?.blocks.length, 2);
	assert.match(parseText("no head").problems[0], /no head/);
	assert.match(
		parseText(written.replace("[p. 1] ", "")).problems.join(),
		/before any place/,
	);
	assert.ok(readFileSync(inside("texts", "late.md"), "utf8").includes("[¶ 2]"));
});

test("a slice is what one helper can read", () => {
	const texts = [40_000, 15_000, 10_000, 90_000, 5].map((words, i) => ({
		id: `t${i}`,
		words,
	}));
	assert.deepEqual(
		slicesOf(texts).map((s) => s.ids),
		[["t0", "t1"], ["t2"], ["t3"], ["t4"]],
	);
});
