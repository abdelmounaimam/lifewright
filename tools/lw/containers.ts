// The apps of this copy in Docker: `lw start --docker`. The set is written in .local/docker.json, which
// Docker reads as it is, and which says two things to lw:
//   x-on            the person wants their apps in Docker. An app that holds nothing yet starts there
//   services.<id>   this app is in Docker, and what it holds too. Nowhere else, whatever is in .data/
// One service has "profiles": it is on its way, and its data is still where it was.
//
// The set has a name of its own, which starts with "lifewright-": nothing here ever touches a container, a
// volume or an image of another name. No volume is ever removed, but by `lw erase --everything` (removeAll).
//
// No secret is in the set: Docker shows it to anyone who asks. What an app is told is a file in the volume of
// the secrets, written just before the app starts.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import type { Entry } from "@lifewright/core/registry";

import {
	appService,
	COMPOSE_FILE,
	DATABASE,
	databaseService,
	databaseUrl,
	DB_NAME,
	SECRETS,
	SECRETS_VOLUME,
	type Service,
} from "./compose.ts";
import { thisComputer } from "./hosting.ts";
import { readLocal, replaceFile, writeLocal } from "./local.ts";
import { secretsFor } from "./secrets.ts";
import { read, Refusal, ROOT } from "./shell.ts";

const FILE = "docker.json";
/** What `docker compose` typed by hand reads in this folder. */
const HAND_FILE = ".env";
const OURS = /^(?:# lw:|COMPOSE_FILE=|LIFEWRIGHT_WITHOUT_DOCKER=)/;
/** Before 28, a computer of the same network can reach the ports that are open to this one only:
 * https://docs.docker.com/engine/network/port-publishing/ */
const ENGINE = { version: 28, api: 48 };
/** The first that gives a container one folder of a volume ("subpath"). */
const COMPOSE = [2, 26, 0];
const MOVING = ["moving"];
const HELD = { "x-held": true };
/** The account that runs the apps in their image. */
const NODE_USER = 1000;
const BEFORE_UPDATE = "before_update";
/** The first time, the image of the database is downloaded. */
const CALL_WITHIN_MS = 15 * 60_000;

type ContainerSet = {
	name: string;
	"x-on": boolean;
	/** the folder of this copy */
	"x-folder"?: string;
	services: Record<string, Service>;
	volumes: Record<string, object>;
};

const setOf = (root: string) =>
	readLocal<ContainerSet | null>(root, FILE, null);

/** Whether the person wants the apps of this copy in Docker. */
export const wantsDocker = (root = ROOT) => setOf(root)?.["x-on"] ?? false;

/** Whether an app and what it holds are in Docker. */
export function isInDocker(id: string, root = ROOT): boolean {
	const service = setOf(root)?.services[id];
	return service !== undefined && !service.profiles;
}

/** Whether Docker must answer for lw to know what runs: asked to leave it, apps are there until they moved. */
export const needsDocker = (root = ROOT) =>
	wantsDocker(root) || appsInSet(root).some((id) => isInDocker(id, root));

// ---- the commands of Docker ----

function docker(args: string[], root: string, input?: string) {
	const run = spawnSync("docker", args, {
		cwd: root,
		encoding: "utf8",
		input,
		stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
		timeout: CALL_WITHIN_MS,
		maxBuffer: 64 * 1024 * 1024,
		windowsHide: true,
	});
	return {
		ok: run.status === 0,
		out: (run.stdout ?? "").trim(),
		said: `${run.stdout ?? ""}${run.stderr ?? ""}`.trim(),
	};
}

const lastLines = (text: string, count = 25) =>
	text.split("\n").slice(-count).join("\n");

function must(what: string, args: string[], root: string, input?: string) {
	const r = docker(args, root, input);
	if (r.ok) return r.out;
	refuseWithoutDocker();
	throw new Refusal(`${what}:\n${lastLines(r.said)}`);
}

const compose = (root: string, ...args: string[]) => {
	const { name } = setOf(root) as ContainerSet;
	return ["compose", "-p", name, "-f", join(root, ".local", FILE), ...args];
};

/** What is wrong with Docker on this computer; null: it answers and is recent enough. */
export function dockerProblem(): string | null {
	const version = read("docker", [
		"version",
		"--format",
		"{{.Server.APIVersion}}",
	]);
	if (version === null)
		return read("docker", ["--version"]) === null
			? "Docker is not on this computer. With the person's agreement, install it (https://docs.docker.com/get-started/get-docker/)."
			: "Docker does not answer: open Docker Desktop, or start its service. On Linux, this account must be allowed to use it (the docker group).";
	const [major, minor] = version.split(".").map(Number);
	if (major === 1 && minor < ENGINE.api)
		return `This Docker is too old: version ${ENGINE.version} or later is needed. Before it, the other computers of the network could reach the apps.`;
	const compose = read("docker", ["compose", "version", "--short"]);
	if (compose === null)
		return "Docker is there without its compose command: install the plugin docker compose.";
	const has = compose.replace(/^v/, "").split(/[.+-]/).map(Number);
	const at = COMPOSE.findIndex((n, i) => has[i] !== n);
	return at >= 0 && has[at] < COMPOSE[at]
		? `The compose command of this Docker is too old (${compose}): version ${COMPOSE.join(".")} or later is needed.`
		: null;
}

export function refuseWithoutDocker() {
	const problem = dockerProblem();
	if (problem) throw new Refusal(problem);
}

// ---- the set ----

/** Says where the apps go from now on. What they hold does not move here: move.ts does it. */
export function wantDocker(on: boolean, root = ROOT) {
	if (on) refuseWithoutDocker();
	refuseIfCopied(root);
	const set = setOf(root);
	if (!set && !on) return;
	writeSet(
		set
			? { ...set, "x-on": on }
			: {
					name:
						process.env.COMPOSE_PROJECT_NAME ??
						`lifewright-${thisComputer(root)}`,
					"x-on": on,
					services: {},
					volumes: { [DATABASE]: {}, [SECRETS_VOLUME]: {} },
				},
		root,
	);
}

function writeSet(set: ContainerSet, root: string) {
	writeLocal(root, FILE, { ...set, "x-folder": root });
	sayByHand(root);
}

/** A copy of this folder has the same set, which belongs to the first one: what one does to it would be done
 * to the other. A folder that moved is not a copy: nothing is left where it was. */
function refuseIfCopied(root: string) {
	const set = setOf(root);
	const from = set?.["x-folder"];
	if (!from || setOf(from)?.name !== set.name) return;
	const [here, there] = [root, from].map((f) =>
		statSync(join(f, ".local", FILE)),
	);
	// two ways to write the path of one folder
	if (here.ino === there.ino && here.dev === there.dev) return;
	throw new Refusal(
		`This folder is a copy of ${from}, and its apps in Docker are those of ${from}. Nothing is done to them from here: use that folder. To give this one apps of its own, which start from its backups, remove .local/${FILE} and .local/computer.json here.`,
	);
}

/**
 * So that `docker compose` typed in this folder speaks of the same containers as lw. And when the apps run
 * without Docker, so that it refuses: an empty set beside them would look like a loss.
 */
export function sayByHand(root = ROOT) {
	const name = `COMPOSE_PROJECT_NAME=${setOf(root)?.name}`;
	const file = join(root, HAND_FILE);
	const before = existsSync(file) ? readFileSync(file, "utf8") : "";
	const others = before
		.split("\n")
		.filter((l) => l && !OURS.test(l) && l !== name);
	const after = [
		...others,
		"# lw: which apps `docker compose` finds in this folder. Written by pnpm lw start",
		...(needsDocker(root)
			? // the last name counts: the person may have given one to the set of compose.yaml
				[`COMPOSE_FILE=.local/${FILE}`, name]
			: ["LIFEWRIGHT_WITHOUT_DOCKER=1"]),
		"",
	].join("\n");
	if (after !== before) replaceFile(file, after);
}

/** The image of an app, made now if this code never was. */
export function builtImage(entry: Entry, code: string, root: string): string {
	const { name } = setOf(root) as ContainerSet;
	const image = `${name}-${entry.module.id}:${code}`;
	if (docker(["image", "inspect", image], root).ok) return image;
	const r = spawnSync(
		"docker",
		["build", "--build-arg", `APP=${entry.path}`, "-t", image, "."],
		{
			cwd: root,
			encoding: "utf8",
			maxBuffer: 256 * 1024 * 1024,
			windowsHide: true,
			env: { ...process.env, BUILDKIT_PROGRESS: "plain" },
		},
	);
	if (r.status !== 0) {
		refuseWithoutDocker();
		throw new Refusal(
			`${entry.module.name} could not be built. What ran before still runs.\n${lastLines(`${r.stdout ?? ""}${r.stderr ?? ""}`.trim())}`,
		);
	}
	return image;
}

/** The images of the versions before. */
export function forgetOldImages(image: string, root: string) {
	const [repository] = image.split(":");
	const all = docker(
		["image", "ls", repository, "--format", "{{.Repository}}:{{.Tag}}"],
		root,
	);
	for (const old of all.out.split("\n"))
		if (old.startsWith(`${repository}:`) && old !== image)
			docker(["image", "rm", old], root);
}

/** The container of an app, whether it runs or not; null: the set has none. */
export function containerOf(id: string, root = ROOT) {
	const set = setOf(root);
	const service = set?.services[id];
	if (!set || !service) return null;
	const [, port] = String((service.ports as string[])[0]).split(":");
	return {
		container: `${set.name}-${id}-1`,
		port: Number(port),
		/** what it was started with */
		like: service["x-like"] as string,
	};
}

type Wanted = { image: string; port: number; env: Record<string, string> };

/** What an app is told, as a program that Node runs before the server: any text is safe in it. */
const settingsFile = ({ env }: Wanted, root: string) =>
	`Object.assign(process.env, ${JSON.stringify({ ...env, DATABASE_URL: databaseUrl(passwordOf(root)) })});\n`;

/** How a container started with this would be known. */
export const likeOf = (o: Wanted, root: string) =>
	createHash("sha256")
		.update(JSON.stringify([o.image, settingsFile(o, root)]))
		.digest("hex")
		.slice(0, 16);

/** Puts a file in the volume of the secrets, for one account of the containers: in the folder of an app, the only
 * one that its container sees, or beside them. It goes through the input of the command: nothing shows it. A
 * file of this computer could be closed to them (another account number, a Docker without root). */
function putSecret(
	folder: string,
	file: string,
	text: string,
	user: number,
	root: string,
) {
	must(
		"Docker could not keep a secret of the apps",
		compose(
			root,
			...["run", "--rm", "-T", "--no-deps", "--user", "0"],
			...["--volume", `${SECRETS_VOLUME}:/keep`, "--entrypoint", "sh"],
			DATABASE,
			"-c",
			// before, the file of an app was beside those of the others
			`umask 077 && cd /keep && mkdir -p "./$1" && chown ${user} "./$1" && cat > "./$1/$2.new" && chown ${user} "./$1/$2.new" && mv "./$1/$2.new" "./$1/$2" && rm -f "./$1.cjs"`,
			"sh",
			folder,
			file,
		),
		root,
		text,
	);
}

/** Starts the container of an app, and the database before it. */
export function startContainer(
	{ module: { id, name } }: Entry,
	o: Wanted,
	root: string,
) {
	startDatabase(root);
	const settings = "settings.cjs";
	putSecret(id, settings, settingsFile(o, root), NODE_USER, root);
	const set = setOf(root) as ContainerSet;
	const moving = !isInDocker(id, root) && existsSync(join(root, ".data", id));
	set.services[id] = appService(id, String(o.port), {
		image: o.image,
		command: ["node", `--require=${SECRETS}/${settings}`, "server/index.mjs"],
		"x-like": likeOf(o, root),
		...(hasHeld(id, root) && HELD),
		...(moving && { profiles: MOVING }),
	});
	writeSet(set, root);
	must(
		`${name} did not start`,
		compose(root, "up", "-d", "--no-deps", "--force-recreate", id),
		root,
	);
	return containerOf(id, root);
}

/** Whether an app that is in Docker answered there once: from then on, a database without it has lost it. */
export const hasHeld = (id: string, root = ROOT) =>
	setOf(root)?.services[id]?.["x-held"] === true;

/** The app answers: the database has what it holds. */
export function noteHeld(id: string, root: string) {
	const set = setOf(root) as ContainerSet;
	Object.assign(set.services[id], HELD);
	writeSet(set, root);
}

/** Whether a container runs, and whether Docker had to start it again. */
export function stateOf(container: string) {
	const [running, again] = (
		read("docker", [
			"container",
			"inspect",
			"--format",
			"{{.State.Running}} {{.RestartCount}}",
			container,
		]) ?? ""
	).split(" ");
	return { running: running === "true", fell: Number(again ?? 0) > 0 };
}

/** What to do about the set that `docker compose up` alone started from this folder, if it runs. */
export function tryOut(root: string): string | null {
	const [name] = (
		read("docker", [
			"ps",
			"--filter",
			`label=com.docker.compose.project.working_dir=${root}`,
			"--format",
			'{{.Label "com.docker.compose.project"}}',
		]) ?? ""
	).split("\n");
	return name
		? `It is the set without a profile that docker compose up started from this folder. Close it, what was written in it stays in Docker: docker compose -p ${name} -f ${COMPOSE_FILE} stop`
		: null;
}

/** The apps of the set, those on their way too. */
export const appsInSet = (root = ROOT) =>
	Object.keys(setOf(root)?.services ?? {}).filter((id) => id !== DATABASE);

export const logOf = (id: string, root: string) =>
	docker(compose(root, "logs", "--no-log-prefix", "--tail", "15", id), root)
		.said;

/** Asks a container to stop, and waits: its server closes by itself, in ten seconds at most. */
export function stopContainer(container: string, root: string) {
	refuseIfCopied(root);
	must(`${container} was not stopped`, ["stop", container], root);
	stopDatabase(root);
}

/** Alone, the database serves nobody. */
function stopDatabase(root: string) {
	const used = appsInSet(root).some((id) => {
		const app = containerOf(id, root);
		return app && stateOf(app.container).running;
	});
	if (!used) docker(compose(root, "stop", DATABASE), root);
}

// ---- the database ----

const passwordOf = (root: string) => secretsFor([], [], root).database;

export function startDatabase(root = ROOT) {
	refuseIfCopied(root);
	const set = setOf(root) as ContainerSet;
	set.services[DATABASE] = databaseService();
	writeSet(set, root);
	// it reads its password when it starts
	if (!stateOf(`${set.name}-${DATABASE}-1`).running)
		putSecret("", DATABASE, passwordOf(root), 0, root);
	must(
		"The database did not start",
		compose(root, "up", "-d", "--wait", DATABASE),
		root,
	);
}

/** One or more statements, each by itself. The answer has a line for each row. */
const sql = (root: string, database: string, ...statements: string[]) =>
	must(
		"The database refused",
		compose(
			root,
			"exec",
			"-T",
			DATABASE,
			"psql",
			"-qtAX",
			"-v",
			"ON_ERROR_STOP=1",
			"-U",
			DB_NAME,
			"-d",
			database,
			...statements.flatMap((s) => ["-c", s]),
		),
		root,
	);

/** Whether the database really has something of an app. The set may say yes and its volume be gone. */
export function databaseHas(id: string, root = ROOT): boolean {
	startDatabase(root);
	return (
		sql(
			root,
			DB_NAME,
			`SELECT count(*) FROM pg_namespace WHERE nspname = '${id}'`,
		) === "1"
	);
}

/** Why an app that was in Docker is not started: its data is gone, and nothing can bring it back by itself. */
export function whyLost(id: string, name: string, root: string) {
	const { name: set } = setOf(root) as ContainerSet;
	const kept = sql(
		root,
		DB_NAME,
		`SELECT nspname FROM pg_namespace WHERE starts_with(nspname, '${id}_before_') ORDER BY 1 DESC`,
	).split("\n")[0];
	if (!kept) stopDatabase(root);
	return [
		`${name} was in Docker on this computer, and the database there (volume ${set}_${DATABASE}) has nothing of it any more. It has no backup either. It is not started: an empty app would hide it.`,
		kept
			? `That database has something of it under another name, ${kept}: a move took it out. Look first where it went (.data/${id}, a copy of this folder). If it went nowhere, this puts it back: docker compose exec database psql -U ${DB_NAME} -c 'ALTER SCHEMA "${kept}" RENAME TO "${id}"'`
			: "Docker may have been installed again, or the volume removed. Look for a copy of this folder, and for a backup of this computer.",
		`If the person accepts that it starts again with nothing: pnpm lw start ${id} --empty`,
	].join("\n");
}

/** The app is not in Docker any more. What the database still has of it is the past, kept under another
 * name, which is returned. */
export function takeOut(id: string, root = ROOT): string | null {
	refuseIfCopied(root);
	const set = setOf(root);
	if (!set) return null;
	const app = containerOf(id, root);
	if (app) {
		delete set.services[id];
		// where its data is changes here, in one step
		writeSet(set, root);
		docker(["rm", "-f", app.container], root);
	}
	const kept = databaseHas(id, root) ? `${id}_before_${Date.now()}` : null;
	if (kept) sql(root, DB_NAME, `ALTER SCHEMA "${id}" RENAME TO "${kept}"`);
	stopDatabase(root);
	return kept;
}

/** An app that was on its way is there. */
export function arrived(id: string, root: string) {
	const set = setOf(root) as ContainerSet;
	delete set.services[id].profiles;
	Object.assign(set.services[id], HELD);
	writeSet(set, root);
}

const SESSIONS = `FROM pg_stat_activity WHERE datname = '${DB_NAME}' AND backend_type = 'client backend' AND pid <> pg_backend_pid()`;

/** Stops the containers that still run, those of apps outside of the profile too: they share the database.
 * Returns the ones to open again. */
export function closeSet(root: string): string[] {
	const open = appsInSet(root).filter((id) => {
		const app = containerOf(id, root);
		return app && stateOf(app.container).running;
	});
	for (const id of open)
		must(
			`${id} was not stopped`,
			["stop", containerOf(id, root)?.container ?? ""],
			root,
		);
	return open.filter((id) => isInDocker(id, root));
}

/** Opens again what closeSet stopped, as it was. */
export function openAgain(ids: string[], root: string) {
	if (!ids.length) return;
	startDatabase(root);
	for (const id of ids)
		must(
			`${id} did not start again`,
			["start", containerOf(id, root)?.container ?? ""],
			root,
		);
}

/** The whole database, as it was before a new version opened it. Every app is stopped. */
export const databaseCopy = {
	keep(root: string) {
		startDatabase(root);
		try {
			sql(
				root,
				"postgres",
				`DROP DATABASE IF EXISTS ${BEFORE_UPDATE}`,
				`CREATE DATABASE ${BEFORE_UPDATE} TEMPLATE ${DB_NAME}`,
			);
		} catch (e) {
			const who = sql(
				root,
				"postgres",
				`SELECT DISTINCT coalesce(nullif(application_name, ''), 'without a name') ${SESSIONS}`,
			);
			if (!who) throw e;
			throw new Refusal(
				`A program has the database of the apps open (${who.split("\n").join(", ")}), and it cannot be copied meanwhile. Close it, then try again.`,
			);
		}
	},
	bringBack(root: string) {
		startDatabase(root);
		sql(
			root,
			"postgres",
			// what the apps held comes before a program that someone left open
			`SELECT pg_terminate_backend(pid) ${SESSIONS}`,
			`ALTER DATABASE ${DB_NAME} RENAME TO failed_update_${Date.now()}`,
			`ALTER DATABASE ${BEFORE_UPDATE} RENAME TO ${DB_NAME}`,
		);
	},
	forget: (root: string) =>
		void sql(root, "postgres", `DROP DATABASE IF EXISTS ${BEFORE_UPDATE}`),
};

// ---- the end: lw erase --everything ----

type InDocker = {
	containers: string[];
	volumes: string[];
	networks: string[];
	images: string[];
	/** volumes of a set of Lifewright that has no container any more: no one can say from which folder */
	maybe: string[];
};

type Inspected = {
	Id: string;
	Image: string;
	Config: { Image: string; Labels: Record<string, string> | null };
	Mounts: { Type: string; Name?: string }[];
	NetworkSettings: { Networks: Record<string, object> };
};

const FOLDER_LABEL = "com.docker.compose.project.working_dir";
const PROJECT_LABEL = "com.docker.compose.project";

/**
 * All that Docker has from this folder: the set of `lw start --docker`, and one that `docker compose up` made
 * here by hand. It starts from the containers that say this folder, never from the name of a project alone:
 * another folder of the same name has volumes of its own.
 */
export function allInDocker(root = ROOT): InDocker {
	const set = setOf(root);
	if (set) {
		refuseIfCopied(root);
		// what it holds would stay, and nothing would say so any more
		refuseWithoutDocker();
	}
	const lines = (args: string[]) =>
		(read("docker", args) ?? "").split("\n").filter(Boolean);
	const ids = [
		root,
		join(root, ".local"),
		...(set?.["x-folder"] ? [join(set["x-folder"], ".local")] : []),
	].flatMap((folder) =>
		lines(["ps", "-aq", "--filter", `label=${FOLDER_LABEL}=${folder}`]),
	);
	const containers = ids.length
		? (JSON.parse(
				must(
					"Docker did not say what it has",
					["inspect", "--type", "container", ...new Set(ids)],
					root,
				),
			) as Inspected[])
		: [];
	const there = (kind: "volume" | "network", names: string[]) =>
		[...new Set(names)].filter(
			(name) => read("docker", [kind, "inspect", name]) !== null,
		);
	const built = (image: string, project: string) =>
		image.startsWith(`${project}-`) || image.startsWith(`${project}_`);
	const volumes = there("volume", [
		...containers.flatMap((c) =>
			c.Mounts.flatMap((m) => (m.Type === "volume" && m.Name) || []),
		),
		// the apps may have come out of Docker: their containers are gone, what they held is kept there
		...(set
			? Object.keys(set.volumes).map((volume) => `${set.name}_${volume}`)
			: []),
	]);
	const all = lines(["volume", "ls", "-q"]);
	const left = all
		.filter((v) => v.endsWith(`_${SECRETS_VOLUME}`))
		.map((v) => v.slice(0, -SECRETS_VOLUME.length - 1))
		.filter(
			(project) =>
				all.includes(`${project}_${DATABASE}`) &&
				!volumes.includes(`${project}_${DATABASE}`) &&
				!lines(["ps", "-aq", "--filter", `label=${PROJECT_LABEL}=${project}`])
					.length,
		);
	return {
		maybe: left.flatMap((p) => [`${p}_${DATABASE}`, `${p}_${SECRETS_VOLUME}`]),
		containers: containers.map((c) => c.Id),
		volumes,
		networks: there("network", [
			...containers.flatMap((c) =>
				Object.keys(c.NetworkSettings.Networks).filter((n) => n !== "bridge"),
			),
			...(set ? [`${set.name}_default`] : []),
		]),
		images: [
			...new Set([
				...containers
					.filter((c) =>
						built(c.Config.Image, c.Config.Labels?.[PROJECT_LABEL] ?? "\0"),
					)
					.map((c) => c.Config.Image),
				...(set
					? lines([
							...["image", "ls", `${set.name}-*`],
							...["--format", "{{.Repository}}:{{.Tag}}"],
						])
					: []),
			]),
		],
	};
}

/** Removes it. A volume that something else uses is refused by Docker, and that is said. */
export function removeAll(all: InDocker, root: string) {
	const remove = (what: string, args: string[], names: string[]) => {
		if (names.length) must(`${what} not removed`, [...args, ...names], root);
	};
	remove("The containers were", ["rm", "-f"], all.containers);
	remove("What the apps held in Docker was", ["volume", "rm"], all.volumes);
	remove("The network was", ["network", "rm"], all.networks);
	remove("The images were", ["image", "rm", "-f"], all.images);
}
