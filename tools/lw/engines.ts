// The programs that can judge what strangers wrote (judge.ts). What makes one of them fit is one thing: it
// can be run with NO tool, no connector, none of the person's settings, in an empty folder. A program is
// offered (`proven`) only once tools/e2e/judge.ts proved that of it with a real model.
//
// Claude Code takes a list of the tools it may use, and is given an empty one. The two others only know how
// to leave tools out, and a newer version may bring one that nobody left out: before each use, each is asked
// one question that goes to this process instead of its company, and the tools it announces are counted.
// There must be none. What it does later is read too: an answer that came with a tool is no answer.

import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";

import type { JudgeSize } from "@lifewright/core/module";

import { findProgram, Refusal } from "./shell.ts";

const ANSWERS_WITHIN_MS = 5 * 60_000;

export type Question = {
	/** the rules, and the file that holds them: they say who the person is, and only this account reads it */
	rules: string;
	rulesFile: string;
	/** the shape of the answer, as a JSON schema */
	shape: object;
	model: string;
	/** a folder of this account alone, for what the program needs beside the rules */
	folder: string;
	/** a folder that stays from one run to the next, for the settings of a program: ours, not the person's */
	settings: string;
};

/** Asks about some things. Null: an answer that cannot be used. A Refusal: it cannot answer now. */
export type Ask = (things: string) => Promise<unknown>;

type Engine = {
	name: string;
	program: string;
	/** tools/e2e/judge.ts passed with it, signed in for real. Until then nobody is offered it */
	proven: boolean;
	/** the model for each size. Null: the program works with those of any company, and the person says which */
	models: Record<JudgeSize, string> | null;
	/** what it needs from this process, on top of what every program does */
	variables: string[];
	ready: (q: Question) => Promise<Ask>;
};

/** What a program needs from this process, and nothing else: a key of an API in the environment would be
 * used, and paid for, in place of the subscription. */
const PASSED = [
	"PATH",
	"HOME",
	"USER",
	"LOGNAME",
	"LANG",
	"TMPDIR",
	"HTTPS_PROXY",
	"HTTP_PROXY",
	"NODE_EXTRA_CA_CERTS",
	// Windows
	"USERPROFILE",
	"APPDATA",
	"LOCALAPPDATA",
	"SYSTEMROOT",
	"TEMP",
	"TMP",
];

export function programOf(id: EngineId): string {
	const { name, program } = ENGINES[id];
	const found = findProgram(program);
	if (!found)
		throw new Refusal(
			`${name} (${program}) is not found on this computer, and it is what judges.`,
		);
	return found;
}

/** Runs a program in an empty folder that is gone afterwards. */
async function run(
	id: EngineId,
	args: string[],
	input = "",
	variables: Record<string, string> = {},
) {
	const empty = mkdtempSync(join(tmpdir(), "lifewright-judge-"));
	try {
		return await new Promise<{ out: string; err: string }>((done) => {
			const child = execFile(
				programOf(id),
				args,
				{
					cwd: empty,
					env: {
						...Object.fromEntries(
							[...PASSED, ...ENGINES[id].variables].flatMap((k) =>
								process.env[k] ? [[k, process.env[k]]] : [],
							),
						),
						// the rehearsal stays on this computer, proxy or not
						NO_PROXY: [process.env.NO_PROXY, "127.0.0.1"]
							.filter(Boolean)
							.join(","),
						...variables,
					},
					timeout: ANSWERS_WITHIN_MS,
					// one of them does not stop when it is asked to
					killSignal: "SIGKILL",
					maxBuffer: 32 * 1024 * 1024,
					windowsHide: true,
				},
				(_, stdout, stderr) => done({ out: stdout, err: stderr }),
			);
			// it may stop before it has read everything
			child.stdin?.on("error", () => {});
			child.stdin?.end(input);
		});
	} finally {
		rmSync(empty, { recursive: true, force: true });
	}
}

const silent = (id: EngineId, why = "") =>
	new Refusal(
		`${ENGINES[id].name} did not answer: ${why.trim().slice(-300) || "nothing was said"}`,
	);

const parsed = (text: string): unknown => {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
};

type Event = Record<string, unknown> & { type?: string };
const eventsOf = (out: string) =>
	out.split("\n").flatMap((line) => {
		const event = parsed(line) as Event | null;
		return event && typeof event === "object" ? [event] : [];
	});

/** The names of the tools in what a program sends to its model, wherever they stand. */
function toolsIn(body: unknown): string[] {
	if (Array.isArray(body)) return body.flatMap(toolsIn);
	if (!body || typeof body !== "object") return [];
	const { tools, functions, ...rest } = body as Record<string, unknown>;
	return [
		...[tools, functions].flatMap((list) =>
			(Array.isArray(list) ? list : []).map((tool) => JSON.stringify(tool)),
		),
		...Object.values(rest).flatMap(toolsIn),
	];
}

/** One question that never leaves this computer: this process stands in for the company, and reads what the
 * program would have sent. A Refusal when it announces a tool, or when nothing came to be read. */
async function rehearse(
	id: EngineId,
	ask: (address: string) => Promise<unknown>,
) {
	const sent: unknown[] = [];
	const server = createServer((req, res) => {
		const parts: Buffer[] = [];
		req.on("data", (part: Buffer) => parts.push(part));
		req.on("end", () => {
			const body = Buffer.concat(parts);
			if (req.method === "POST")
				sent.push(
					parsed(
						(req.headers["content-encoding"] === "zstd"
							? zstdDecompressSync(body)
							: body
						).toString(),
					),
				);
			res.writeHead(400, { "content-type": "application/json" });
			res.end('{"error":{"message":"a rehearsal"}}');
		});
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	try {
		await ask(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`);
	} finally {
		server.closeAllConnections();
		server.close();
	}
	const { name } = ENGINES[id];
	if (!sent.length || sent.includes(null))
		throw new Refusal(
			`It could not be checked that this version of ${name} judges with no tool in hand, so nothing was given to it. A newer Lifewright may know it: pnpm lw update.`,
		);
	const tools = toolsIn(sent);
	if (tools.length)
		throw new Refusal(
			`This version of ${name} keeps ${tools.length} tools in hand whatever it is told, so what strangers wrote was not given to it. A newer Lifewright may know it: pnpm lw update.`,
		);
}

const claude: Engine = {
	name: "Claude Code",
	program: "claude",
	proven: true,
	models: { small: "haiku", medium: "sonnet" },
	variables: ["CLAUDE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN"],
	ready: async (q) => async (things) => {
		const { out, err } = await run(
			"claude",
			[
				"-p",
				...["--model", q.model],
				...["--system-prompt-file", q.rulesFile],
				...["--tools", ""],
				"--strict-mcp-config",
				"--no-chrome",
				...["--setting-sources", ""],
				"--disable-slash-commands",
				"--no-session-persistence",
				...["--output-format", "json"],
				...["--json-schema", JSON.stringify(q.shape)],
			],
			things,
		);
		const said = parsed(out) as {
			is_error?: boolean;
			subtype?: string;
			result?: unknown;
			structured_output?: unknown;
		} | null;
		if (!said) throw silent("claude", err);
		if (said.subtype === "error_max_structured_output_retries") return null;
		// not signed in, no quota left, a model that does not exist
		if (said.is_error)
			throw silent(
				"claude",
				typeof said.result === "string" ? said.result : said.subtype,
			);
		return said.structured_output;
	},
};

/** Every part of Codex that brings a tool or a text of its own. One that it does not know any more stops it:
 * better no verdict than a tool nobody saw. */
const CODEX_WITHOUT = [
	"shell_tool",
	"unified_exec",
	"code_mode_host",
	"apps",
	"plugins",
	"remote_plugin",
	"hooks",
	"memories",
	"computer_use",
	"browser_use",
	"browser_use_external",
	"in_app_browser",
	"image_generation",
	"view_image",
	"multi_agent",
	"multi_agent_v2",
	"goals",
	"sleep_tool",
	"tool_suggest",
];
const CODEX_SETTINGS = {
	"tools.experimental_request_user_input.enabled": false,
	"skills.bundled.enabled": false,
	"skills.include_instructions": false,
	include_permissions_instructions: false,
	include_environment_context: false,
	include_apps_instructions: false,
};
/** The tools that come with a model are written in its description: it is given another one, without them. */
const CODEX_MODEL = {
	shell_type: "disabled",
	apply_patch_tool_type: null,
	experimental_supported_tools: [],
	supports_search_tool: false,
	multi_agent_version: null,
	tool_mode: "direct",
	// the shape of the question where the list of tools is always said, even empty
	use_responses_lite: false,
	input_modalities: ["text"],
	model_messages: null,
	// the faster one takes more of what their subscription allows
	default_service_tier: null,
};

const codex: Engine = {
	name: "Codex",
	program: "codex",
	// seen with the real program and a stand-in for its company: no tool in what it sends, and a model that
	// calls nine of them all the same is refused each. Never yet with an account and a real model
	proven: false,
	models: { small: "gpt-6-luna", medium: "gpt-6.2-sol" },
	variables: ["CODEX_HOME"],
	async ready(q) {
		const { out, err } = await run("codex", ["debug", "models"]);
		const { models = [] } = (parsed(out) ?? {}) as {
			models?: { slug: string }[];
		};
		if (!models.length) throw silent("codex", err);
		const model = models.find((m) => m.slug === q.model);
		if (!model)
			throw new Refusal(
				`This Codex does not have the model ${q.model}. Update Codex, or name another one it has: pnpm lw assistant codex --model <model>`,
			);
		const catalog = join(q.folder, "codex-models.json");
		const shape = join(q.folder, "shape.json");
		const own = { mode: 0o600 };
		writeFileSync(
			catalog,
			JSON.stringify({
				models: [{ ...model, ...CODEX_MODEL, base_instructions: q.rules }],
			}),
			own,
		);
		writeFileSync(shape, JSON.stringify(q.shape), own);
		const ask = (things: string, more: object = {}) =>
			run(
				"codex",
				[
					"exec",
					...["--model", q.model],
					"--ephemeral",
					"--ignore-user-config",
					"--ignore-rules",
					"--strict-config",
					"--skip-git-repo-check",
					...["--sandbox", "read-only"],
					...["--web-search", "disabled"],
					"--no-subagents",
					...CODEX_WITHOUT.flatMap((part) => ["--disable", part]),
					...Object.entries({
						...CODEX_SETTINGS,
						model_catalog_json: catalog,
						...more,
					}).flatMap(([key, value]) => [
						"-c",
						`${key}=${JSON.stringify(value)}`,
					]),
					...["--output-schema", shape],
					"--json",
					"-",
				],
				things,
			);
		await rehearse("codex", (address) =>
			ask("[]", {
				model_provider: "rehearsal",
				"model_providers.rehearsal.name": "rehearsal",
				"model_providers.rehearsal.base_url": address,
				"model_providers.rehearsal.wire_api": "responses",
				"model_providers.rehearsal.request_max_retries": 0,
				"model_providers.rehearsal.stream_max_retries": 0,
			}),
		);
		return async (things) => {
			const { out, err } = await ask(things);
			let answer: string | undefined;
			let problem = "";
			for (const event of eventsOf(out)) {
				const {
					type = "",
					item,
					error,
					message,
				} = event as Event & {
					item?: { type: string; text?: string; message?: string };
					error?: { message?: string };
					message?: string;
				};
				// an error may be a line that dropped and came back: what ends the turn decides
				if (type === "turn.failed" || type === "error")
					problem = error?.message ?? message ?? type;
				if (type === "turn.completed") problem = "";
				if (!item || item.type === "reasoning" || item.type === "error")
					continue;
				if (item.type !== "agent_message") throw usedATool("codex");
				answer = item.text;
			}
			if (problem || answer === undefined)
				throw silent("codex", problem || err);
			return parsed(answer);
		};
	},
};

const opencode: Engine = {
	name: "opencode",
	program: "opencode",
	// seen as far as Codex: the real program, a stand-in for the company, five tools called and refused
	proven: false,
	models: null,
	variables: ["XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"],
	async ready(q) {
		const AGENT = "lifewright-judge";
		mkdirSync(q.settings, { recursive: true, mode: 0o700 });
		const ask = (things: string, model: string, more: object = {}) =>
			run(
				"opencode",
				[
					"run",
					...["--agent", AGENT],
					...["--model", model],
					// without a title it asks a model for one
					...["--title", AGENT],
					...["--format", "json"],
					"--pure",
				],
				things,
				{
					// its settings are these and no others: no connector, no plugin, no instruction of the person
					XDG_CONFIG_HOME: q.settings,
					OPENCODE_CONFIG_CONTENT: JSON.stringify({
						share: "disabled",
						autoupdate: false,
						agent: {
							[AGENT]: {
								mode: "primary",
								prompt: `{file:${q.rulesFile}}`,
								permission: { "*": "deny" },
							},
						},
						...more,
					}),
					OPENCODE_DISABLE_PROJECT_CONFIG: "1",
					OPENCODE_DISABLE_CLAUDE_CODE: "1",
					OPENCODE_DISABLE_EXTERNAL_SKILLS: "1",
					// what strangers wrote is not kept among the conversations of the person
					OPENCODE_DB: ":memory:",
				},
			);
		await rehearse("opencode", (address) =>
			ask("[]", "rehearsal/any", {
				provider: {
					rehearsal: {
						npm: "@ai-sdk/openai-compatible",
						options: { baseURL: address, apiKey: "none" },
						models: { any: {} },
					},
				},
			}),
		);
		return async (things) => {
			// it has no way to hold an answer to a shape: it is told, and what comes is checked like the others
			const { out, err } = await ask(
				`${things}\n\nAnswer with one JSON object and nothing around it, in this shape:\n${JSON.stringify(q.shape)}`,
				q.model,
			);
			let answer = "";
			let problem = "";
			for (const event of eventsOf(out)) {
				const {
					type = "",
					part,
					error,
				} = event as Event & {
					part?: { text?: string };
					error?: { name?: string; data?: { message?: string } };
				};
				if (type === "text") answer += part?.text ?? "";
				else if (type === "error")
					problem = error?.data?.message ?? error?.name ?? type;
				else if (!["step_start", "step_finish", "reasoning"].includes(type))
					throw usedATool("opencode");
			}
			if (problem || !answer) throw silent("opencode", problem || err);
			return parsed(
				answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1),
			);
		};
	},
};

const usedATool = (id: EngineId) =>
	new Refusal(
		`${ENGINES[id].name} did something else than answer, so nothing of it is used. Tell the person, and look at what it was before the next run.`,
	);

export const ENGINES = { claude, codex, opencode } satisfies Record<
	string,
	Engine
>;
export type EngineId = "claude" | "codex" | "opencode";
export const canJudge = (id: string): id is EngineId =>
	Object.hasOwn(ENGINES, id) && ENGINES[id as EngineId].proven;
/** Those that can, to say it to the person. */
export const JUDGES = (Object.keys(ENGINES) as EngineId[]).filter(canJudge);
export const JUDGES_IN_WORDS = JUDGES.map((id) => ENGINES[id].name)
	.join(", ")
	.replace(/, ([^,]*)$/, " and $1");

/** The real model behind a size. */
export function modelOf(id: EngineId, size: JudgeSize, chosen?: string) {
	const model = chosen ?? ENGINES[id].models?.[size];
	if (model) return model;
	throw new Refusal(
		`${ENGINES[id].name} works with the models of any company: say which one judges, a small one that they have (opencode models lists them): pnpm lw assistant ${id} --model <company/model>`,
	);
}
