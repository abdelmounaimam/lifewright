// What someone they trust said, from a text on this computer to the phone, for real: a fresh clone, an app
// from the template, an invented gardener. The app is given the subject, a screen shows whose the advice
// is, Claude questions it over OAuth, a newer version takes its place, and it is taken back.
//
//   node tools/e2e/knowledge.ts [--keep]

import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type { Statement } from "@lifewright/core/knowledge";
import { writeProfileFile } from "@lifewright/core/profile/server";

import { writeLocal } from "../lw/local.ts";
import { anyPort } from "../lw/run.ts";
import type { Secrets } from "../lw/secrets.ts";
import { putPlan } from "../lw/test-plan.ts";

const source = resolve(import.meta.dirname, "..", "..");
const root = mkdtempSync(join(tmpdir(), "lifewright-knowledge-"));
const env = { PATH: process.env.PATH, HOME: process.env.HOME };

const started = Date.now();
const step = (what: string) =>
	console.log(`[${((Date.now() - started) / 1000).toFixed(0)}s] ${what}`);
function expect(ok: boolean, what: string, said = "") {
	if (!ok) throw new Error(`expected: ${what}\n${said}`);
	step(`ok: ${what}`);
}
const run = (command: string, args: string[]) =>
	execFileSync(command, args, {
		cwd: root,
		encoding: "utf8",
		env,
		stdio: ["ignore", "pipe", "inherit"],
	});
const lw = (...args: string[]) =>
	run(process.execPath, ["tools/lw/lw.ts", ...args]);
/** A command that must fail: what it said. */
function refused(...args: string[]) {
	const r = spawnSync(process.execPath, ["tools/lw/lw.ts", ...args], {
		cwd: root,
		encoding: "utf8",
		env,
	});
	if (r.status === 0) throw new Error(`expected a refusal: ${args.join(" ")}`);
	return r.stderr;
}

// ---- an invented gardener ----

const knowledge = (...path: string[]) =>
	join(root, "knowledge", "plants", ...path);
const put = (file: string, content: unknown) =>
	writeFileSync(file, `${JSON.stringify(content, null, 2)}\n`);

function addText(
	id: string,
	date: string,
	said: string[],
	statements: Partial<Statement>[],
) {
	const file = join(root, `${id}.txt`);
	writeFileSync(
		file,
		[...said, "So it goes on the balcony. ".repeat(8)].join("\n\n"),
	);
	lw(
		...["know", "add", "plants", file],
		...["--author", "Ana Verde", "--date", date],
	);
	put(knowledge("statements", `${id}.json`), {
		version: 1,
		id,
		summary: "How she waters her pots.",
		statements: statements.map((s, i) => ({
			id: `${id}#${i + 1}`,
			topic: "watering",
			place: `¶ ${i + 1}`,
			kind: "advice",
			question: "When do I water?",
			words: ["schedule"],
			...s,
		})),
	});
}
const synthesis = (text: string) =>
	writeFileSync(knowledge("SYNTHESIS.md"), `${text}\n`);

function startBase() {
	lw("know", "new", "plants");
	put(knowledge("subject.json"), {
		version: 1,
		name: "Plants",
		why: "the gardener they trust",
		language: "en",
		topics: { watering: "how much and when" },
		voices: [{ name: "Ana Verde", who: "gardener for 30 years" }],
		notCovered: ["cactus"],
	});
	mkdirSync(knowledge("statements"), { recursive: true });
	addText(
		"early",
		"2015",
		["Water every pot on Sunday, a full litre, whatever the weather is."],
		[
			{
				says: "Pots get one litre every Sunday.",
				quote: "Water every pot on Sunday, a full litre",
			},
		],
	);
}

// ---- an app that says whose its advice is ----

const PAGE = `import { currentOwner } from "@lifewright/app/owner";
import { Source } from "@lifewright/app/screen";
import { PageBody, SURFACE } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

import { server } from "#/server/app.server";

const getSource = createServerFn({ method: "GET" }).handler(async () =>
	(await server.as(currentOwner())).knowledge.statement("early#1"),
);

export const Route = createFileRoute("/_app/advice")({
	loader: () => getSource(),
	component: Advice,
});

function Advice() {
	return (
		<>
			<PageHeader title="Today" />
			<PageBody>
				<div className={\`\${SURFACE} px-4 pt-3 pb-1\`}>
					<p>Three pots to look at.</p>
					<Source source={Route.useLoaderData()} />
				</div>
			</PageBody>
		</>
	);
}
`;

/** Not on a connection kept from the server before: the app is stopped and started again here. */
const fresh = { connection: "close" };

// ---- Claude, over OAuth ----

async function claudeOf(address: string, code: string) {
	const post = (path: string, body: BodyInit, headers = {}) =>
		fetch(`${address}${path}`, {
			method: "POST",
			redirect: "manual",
			headers: { origin: address, ...fresh, ...headers },
			body,
		});
	const json = { "content-type": "application/json" };
	const redirect_uri = "http://localhost:8976/callback";
	const { client_id } = (await (
		await post(
			"/oauth/register",
			JSON.stringify({
				client_name: "Claude",
				redirect_uris: [redirect_uri],
				token_endpoint_auth_method: "none",
			}),
			json,
		)
	).json()) as { client_id: string };
	const verifier = randomBytes(32).toString("base64url");
	const allowed = await post(
		"/oauth/authorize",
		new URLSearchParams({
			response_type: "code",
			client_id,
			redirect_uri,
			state: "x",
			code_challenge: createHash("sha256").update(verifier).digest("base64url"),
			code_challenge_method: "S256",
			scope: "mcp",
			resource: `${address}/api/mcp`,
			access_code: code,
		}),
	);
	const back = new URL(allowed.headers.get("location") ?? "");
	const tokens = (await (
		await post(
			"/oauth/token",
			new URLSearchParams({
				grant_type: "authorization_code",
				client_id,
				redirect_uri,
				code: back.searchParams.get("code") ?? "",
				code_verifier: verifier,
			}),
		)
	).json()) as { access_token: string };
	const call = async (method: string, params: object) => {
		const res = await post(
			"/api/mcp",
			JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
			{
				...json,
				accept: "application/json, text/event-stream",
				authorization: `Bearer ${tokens.access_token}`,
			},
		);
		return ((await res.json()) as { result: unknown }).result;
	};
	return {
		tools: async () =>
			(
				(await call("tools/list", {})) as { tools: { name: string }[] }
			).tools.map((t) => t.name),
		told: async () =>
			(
				(await call("initialize", {
					protocolVersion: "2025-06-18",
					capabilities: {},
					clientInfo: { name: "Claude", version: "1" },
				})) as { instructions: string }
			).instructions,
		ask: async (name: string, args: object) =>
			(
				(await call("tools/call", { name, arguments: args })) as {
					content: { text: string }[];
				}
			).content
				.map((c) => c.text)
				.join("\n"),
	};
}

try {
	run("git", ["clone", "-q", source, root]);
	putPlan(join(root, "extensions", "my_garden"));
	run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"]);
	lw("new", "garden", "--name", "Garden", "--tagline", "What grows.");
	run("pnpm", ["install", "--no-frozen-lockfile", "--prefer-offline"]);
	writeFileSync(
		join(root, "extensions/my_garden/src/routes/_app/advice.tsx"),
		PAGE,
	);
	const person = {
		language: "en",
		locale: "en-CA",
		timeZone: "America/Toronto",
		country: "CA",
		currency: "CAD",
	};
	writeProfileFile(root, {
		version: 1,
		assistant: { name: "Ada" },
		owner: "sam",
		people: {
			sam: { ...person, name: "Sam" },
			kim: { ...person, name: "Kim" },
		},
		modules: ["my_garden"],
	});
	const port = await anyPort();
	writeLocal(root, "ports.json", { my_garden: port });
	lw("start");
	step("the app runs");
	const address = `http://127.0.0.1:${port}`;
	const { codes } = JSON.parse(
		readFileSync(join(root, ".local", "secrets.json"), "utf8"),
	) as Secrets;
	const signedIn = await fetch(`${address}/api/access`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: address },
		body: JSON.stringify({ code: codes.sam }),
	});
	const cookie = (signedIn.headers.get("set-cookie") ?? "").split(";")[0];
	const screen = async () =>
		(
			await fetch(`${address}/advice`, { headers: { cookie, ...fresh } })
		).text();
	const sam = await claudeOf(address, codes.sam);
	const kim = await claudeOf(address, codes.kim);

	// ---- nothing yet ----

	expect(
		!(await sam.tools()).some((t) => t.startsWith("knowledge_")),
		"an app that holds nothing shows no tool for it",
	);
	expect(
		!(await screen()).includes("Ana Verde"),
		"a screen without its source shows none",
	);
	startBase();
	synthesis("Water every Sunday (early#7).");
	expect(
		refused("know", "give", "plants", "my_garden").includes("1 problems"),
		"a subject that is not checked is not given",
	);

	// ---- given ----

	synthesis("Water every Sunday (early#1).");
	const given = lw("know", "give", "plants", "my_garden");
	expect(
		given.includes("1 statements from 1 texts") && given.includes("Sam, Kim"),
		"it is given, and it is said to whom",
		given,
	);
	expect(
		given.includes("Its code names") && given.includes("litre every Sunday"),
		"with the statements its rules stand on",
		given,
	);
	expect(
		(await screen()).includes("Ana Verde, 2015"),
		"the screen says whose the advice is",
	);
	const told = await sam.told();
	expect(
		told.includes("Plants (plants): Ana Verde") &&
			told.includes("never from memory"),
		"Claude is told what is there and how to use it",
		told,
	);
	for (const claude of [sam, kim]) {
		const found = await claude.ask("knowledge_search", { words: "water pots" });
		expect(
			found.includes("[2015, advice] Ana Verde: Pots get one litre"),
			"Claude finds it, for each of them",
			found,
		);
	}
	const quote = await sam.ask("knowledge_quote", { statement: "early#1" });
	expect(
		quote.includes('"Water every pot on Sunday, a full litre"'),
		"with the exact words",
		quote,
	);
	run("git", ["config", "user.name", "Sam"]);
	run("git", ["config", "user.email", "sam@lifewright.invalid"]);
	run("git", ["remote", "remove", "origin"]);
	lw("backup");

	// ---- she changed her mind ----

	addText(
		"late",
		"2024-05",
		[
			"I was wrong. Water a pot only when its soil is dry, never on fixed days.",
		],
		[
			{
				says: "Pots are watered when their soil is dry.",
				quote: "Water a pot only when its soil is dry",
			},
		],
	);
	const early = knowledge("statements", "early.json");
	writeFileSync(
		early,
		readFileSync(early, "utf8").replace(
			'"topic"',
			'"replacedBy": "late#1",\n"topic"',
		),
	);
	synthesis(
		"Water when the soil is dry (late#1), no more on Sunday (early#1).",
	);
	const status = lw("status");
	expect(
		status.includes("my_garden holds an older version of plants"),
		"a conversation starts with what the app lacks",
		status,
	);
	lw("stop");
	const again = lw("know", "give", "plants", "my_garden");
	expect(
		again.includes("took the place") && again.includes("REPLACED"),
		"a stopped app gets the new version, and the rule it changes is said",
		again,
	);
	expect(!lw("status").includes("older version"), "nothing is late any more");
	lw("start");
	const now = await sam.ask("knowledge_search", { words: "water pots" });
	expect(
		now.indexOf("late#1") < now.indexOf("REPLACED, never as advice"),
		"the latest position comes first, the other one is history",
		now,
	);
	expect(
		(await screen()).includes("Ana Verde, 2015, changed since"),
		"the screen says that it changed",
	);

	// ---- an older backup, then nothing ----

	lw("restore", "my_garden", "--yes");
	expect(
		(await sam.ask("knowledge_search", { words: "water" })).startsWith("1 "),
		"a backup brings back what the app held then",
	);
	const asked = lw("know", "status", "plants");
	expect(
		asked.includes("holds an older version"),
		"and the base says that it is older",
		asked,
	);
	expect(
		lw("check", "my_garden").includes("knowledge_overview: Plants"),
		"lw check questions it too",
	);
	lw("know", "take-back", "plants", "my_garden");
	expect(
		!(await sam.tools()).some((t) => t.startsWith("knowledge_")) &&
			!(await sam.told()).includes("knowledge_"),
		"taken back: no tool, no rule",
	);
	expect(!(await screen()).includes("Ana Verde"), "no source on the screen");
	console.log("What they trust, in the app: all good.");
} finally {
	try {
		lw("stop");
	} catch {
		// nothing was started
	}
	if (process.argv.includes("--keep")) console.log(root);
	else rmSync(root, { recursive: true, force: true });
}
