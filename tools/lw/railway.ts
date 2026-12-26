// Railway, through its command line. Every call names the project and the service by their id, those of
// profile/hosting.json: nothing else of the person's account is ever touched. Values go in by the input of
// the command and never come out in a message.

import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { Hosting } from "@lifewright/core/hosting";

import { readHosting } from "./hosting.ts";
import { adoptSecrets, hasSecretsOf } from "./secrets.ts";
import { read, Refusal, ROOT } from "./shell.ts";

/** The port every app listens on there. */
export const PORT = 3000;
const CALL_WITHIN_MS = 3 * 60_000;

type Place = Pick<Hosting, "project" | "environment">;

/** One command. It fails with what Railway said, which holds no value we sent. */
export function railway(
	args: string[],
	o: {
		input?: string;
		cwd?: string;
		/** what it answers holds values: never shown, even when it fails */
		quiet?: boolean;
	} = {},
): Promise<string> {
	return new Promise((done, fail) => {
		const child = spawn("railway", args, {
			cwd: o.cwd,
			stdio: ["pipe", "pipe", "pipe"],
			timeout: CALL_WITHIN_MS,
			windowsHide: true,
			// a script on Windows, which only a shell starts: no argument here ever has a space
			shell: process.platform === "win32",
		});
		let out = "";
		let err = "";
		child.stdout.setEncoding("utf8").on("data", (s: string) => (out += s));
		child.stderr.setEncoding("utf8").on("data", (s: string) => (err += s));
		child.once("error", () => fail(new Refusal(NOT_THERE)));
		child.once("close", (code) => {
			if (code === 0) return done(out);
			fail(
				new Refusal(
					`Railway refused "${args.slice(0, 2).join(" ")}":\n${(err || (o.quiet ? "" : out)).trim().split("\n").slice(-8).join("\n")}`,
				),
			);
		});
		child.stdin.on("error", () => {});
		child.stdin.end(o.input ?? "");
	});
}

const NOT_THERE =
	"The Railway command is not on this computer. With the person's agreement: npm install -g @railway/cli, then: railway login";

/** The answer of a command, which may write a line or two before it. */
async function json<T>(
	args: string[],
	o: Parameters<typeof railway>[1] = {},
): Promise<T> {
	const out = await railway([...args, "--json"], o);
	const start = out.search(/^[[{]/m);
	try {
		return JSON.parse(out.slice(start)) as T;
	} catch {
		throw new Refusal(
			`Railway gave an unexpected answer to "${args.slice(0, 2).join(" ")}". An older or newer version of its command? railway upgrade`,
		);
	}
}

const at = (p: Place) => [
	"--project",
	p.project,
	"--environment",
	p.environment,
];

export type Service = {
	id: string;
	name: string;
	status: string | null;
	latestDeployment: { id: string; status: string } | null;
	source: { image: string | null } | null;
	volumeMigrating: boolean;
	regions: { name: string }[];
};

export const services = (p: Place) =>
	json<Service[]>(["service", "list", ...at(p)]);

/** The workspace to create in: the only one, or the one that was named. */
async function workspace(wanted?: string): Promise<string> {
	if (read("railway", ["--version"]) === null) throw new Refusal(NOT_THERE);
	const me = await json<{ workspaces: { id: string; name: string }[] }>([
		"whoami",
	]).catch(() => {
		throw new Refusal(
			"Railway does not know this computer yet. Run: railway login (its page opens, the person signs in).",
		);
	});
	const found = me.workspaces.filter(
		(w) => !wanted || [w.id, w.name].includes(wanted),
	);
	if (found.length === 1) return found[0].id;
	throw new Refusal(
		`Which Railway workspace? pnpm lw deploy --workspace "<name>": ${me.workspaces.map((w) => w.name).join(", ")}`,
	);
}

/** A folder of our own: some commands only work on the project that the folder they run in is linked to. */
function linkFolder(root: string) {
	const folder = join(root, ".local", "railway");
	mkdirSync(folder, { recursive: true, mode: 0o700 });
	return folder;
}

async function linked(p: Place, root: string) {
	const cwd = linkFolder(root);
	await railway(["link", ...at(p), "--json"], { cwd });
	return { cwd };
}

export async function createProject(
	name: string,
	wanted: string | undefined,
	root = ROOT,
): Promise<Place> {
	if (!/^[a-z0-9-]{3,40}$/.test(name))
		throw new Refusal(
			"The name of the project: small letters, digits, dashes.",
		);
	const cwd = linkFolder(root);
	const place = await workspace(wanted);
	const all = await json<{ name: string; deletedAt?: string | null }[]>([
		"list",
	]);
	if (all.some((p) => p.name === name && !p.deletedAt))
		throw new Refusal(
			`There is already a project "${name}" at Railway, and this copy does not know it. Another copy of the person may use it: look there first, and do not touch it. Otherwise choose another name: pnpm lw deploy --project <name>`,
		);
	const { id } = await json<{ id: string }>(
		["init", "--name", name, "--workspace", place],
		{ cwd },
	);
	const status = await json<{
		id: string;
		environments: { edges: { node: { id: string } }[] };
	}>(["status"], { cwd });
	const environment = status.environments.edges[0]?.node.id;
	if (status.id !== id || !environment)
		throw new Refusal("Railway made a project that cannot be read back.");
	return { project: id, environment };
}

/** A service, found by what it is, made if it is not there yet: a command cut halfway is run again. */
export async function ensureService(
	p: Place,
	is: (s: Service) => boolean,
	add: string[],
	root = ROOT,
): Promise<string> {
	const before = (await services(p)).find(is);
	if (before) return before.id;
	const here = await linked(p, root);
	// it sometimes says it failed when it did not: what counts is the list
	const failed = await railway(["add", ...add, "--json"], here).then(
		() => null,
		(e: unknown) => e,
	);
	for (let i = 0; i < 5; i++) {
		const made = (await services(p)).find(is);
		if (made) return made.id;
		await new Promise((done) => setTimeout(done, 1500));
	}
	throw failed ?? new Refusal(`Railway did not make: ${add.join(" ")}`);
}

/** The public address of a service, made the first time. */
export async function domainOf(p: Place, service: string): Promise<string> {
	const said = await json<{ domain?: string; domains?: string[] }>([
		"domain",
		...at(p),
		"--service",
		service,
		"--port",
		String(PORT),
	]);
	const url = said.domain ?? said.domains?.[0];
	if (!url) throw new Refusal("Railway gave no address to the app.");
	return url.startsWith("http") ? url : `https://${url}`;
}

export type ServiceConfig = {
	deploy?: Record<string, unknown>;
	variables?: Record<string, { value: string }>;
};

/** Several changes in one step, given by the input: no value in the list of processes. */
export const configure = (p: Place, changes: Record<string, ServiceConfig>) =>
	railway(
		["environment", "edit", ...at(p), "--message", "lifewright", "--json"],
		{ input: JSON.stringify({ services: changes }) },
	);

/** Where a service is set to run, whether it runs yet or not. */
export async function regionsOf(p: Place, service: string, root = ROOT) {
	const { services: all } = await json<{
		services: Record<
			string,
			{ deploy?: { multiRegionConfig?: Record<string, unknown> } }
		>;
	}>(
		["environment", "config", "--environment", p.environment],
		await linked(p, root),
	);
	return Object.keys(all[service]?.deploy?.multiRegionConfig ?? {});
}

/** Raw values: for comparing, never for showing. */
export const variablesOf = (p: Place, service: string) =>
	json<Record<string, string>>(
		["variable", "list", ...at(p), "--service", service],
		{ quiet: true },
	);

/** One variable, without starting the app again: the code that follows starts with it. */
export const setVariable = (
	p: Place,
	service: string,
	name: string,
	value: string,
) =>
	railway(
		[
			"variable",
			"set",
			name,
			"--stdin",
			"--skip-deploys",
			...at(p),
			"--service",
			service,
		],
		{ input: value },
	);

/** Sends a folder to be built and run. Returns the deployment. */
export async function upload(p: Place, service: string, folder: string) {
	const { deploymentId } = await json<{ deploymentId: string }>(
		[
			"up",
			".",
			"--path-as-root",
			"--no-gitignore",
			"--detach",
			...at(p),
			"--service",
			service,
		],
		{ cwd: folder },
	);
	return deploymentId;
}

/** Why a deployment failed: a setting that Railway refuses, else the last lines of the app or its build. */
export async function whyFailed(p: Place, service: string, deployment: string) {
	const all = await json<{ id: string; meta?: { configErrors?: string[] } }[]>([
		"deployment",
		"list",
		...at(p),
		"--service",
		service,
		"--limit",
		"5",
	]).catch(() => []);
	const refused = all.find((d) => d.id === deployment)?.meta?.configErrors;
	if (refused?.length) return refused.join("\n");
	return (
		(await logsOf(p, service, deployment, "--deployment")) ||
		(await logsOf(p, service, deployment, "--build")) ||
		"Railway does not say why."
	);
}

async function logsOf(
	p: Place,
	service: string,
	deployment: string,
	kind: "--build" | "--deployment",
) {
	const out = await railway([
		"logs",
		kind,
		deployment,
		"--lines",
		"25",
		...at(p),
		"--service",
		service,
	]).catch(() => "");
	return out.trim();
}

/** The secrets of an app that is online, when this computer does not have those of today. */
export async function adoptFromServer(id: string, root = ROOT) {
	const hosting = readHosting(root);
	const app = hosting?.apps[id];
	// settings: null until it ran there once, and until then the secrets are those of this computer
	if (!hosting || !app?.settings || hasSecretsOf(id, app.settings, root))
		return;
	adoptSecrets(id, await variablesOf(hosting, app.service), app.settings, root);
}
