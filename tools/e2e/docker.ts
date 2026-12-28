// The two ways in with Docker, for real. First someone who has only Docker: a fresh clone, `docker compose
// up`, the code, a weigh-in, everything taken down and up again. Then someone's own copy: apps used without
// Docker go into it with what they hold, are used, saved, broken, brought back, and come out again.
//
//   node tools/e2e/docker.ts [--keep]
//
// It clones what is committed. It only touches the two sets of containers it makes, whose names start with
// "lifewright-e2e-", and removes them at the end. Ports 3640 to 3660.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { writeProfileFile } from "@lifewright/core/profile/server";
import { readRegistry } from "@lifewright/core/registry";

import { closeSet, databaseCopy, openAgain } from "../lw/containers.ts";
import { writeLocal } from "../lw/local.ts";
import { putPlan } from "../lw/test-plan.ts";
import { connectTo } from "./assistant.ts";
import { hasPicture, sendPicture, takesPictures } from "./pictures.ts";
import { labelled, linesOf, removeSets } from "./sets.ts";

const source = resolve(import.meta.dirname, "..", "..");
const root = mkdtempSync(join(tmpdir(), "lifewright-docker-"));
const name = `lifewright-e2e-${randomBytes(3).toString("hex")}`;
const sets = [`${name}-try`, name];
const env = { PATH: process.env.PATH, HOME: process.env.HOME, PWD: root };

const started = Date.now();
const step = (what: string) =>
	console.log(`[${((Date.now() - started) / 1000).toFixed(0)}s] ${what}`);
function expect(ok: boolean, what: string, said = "") {
	if (!ok) throw new Error(`expected: ${what}\n${said}`);
	step(`ok: ${what}`);
}
const run = (command: string, args: string[], more = {}, input?: string) =>
	execFileSync(command, args, {
		cwd: root,
		encoding: "utf8",
		env: { ...env, ...more },
		input,
		maxBuffer: 256 * 1024 * 1024,
		stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
	});
function refused(command: string, args: string[], more = {}, cwd = root) {
	const r = spawnSync(command, args, {
		cwd,
		encoding: "utf8",
		env: { ...env, ...more },
	});
	if (r.status === 0) throw new Error(`expected a refusal: ${args.join(" ")}`);
	return `${r.stdout}${r.stderr}`;
}
// the name is only read the first time
const own = { COMPOSE_PROJECT_NAME: name };
const lw = (...args: string[]) =>
	run(process.execPath, ["tools/lw/lw.ts", ...args], own);
/** The same command, killed with all it started after this long. False: it had finished. */
async function lwCut(after: number, ...args: string[]) {
	const child = spawn(process.execPath, ["tools/lw/lw.ts", ...args], {
		cwd: root,
		env: { ...env, ...own },
		stdio: "ignore",
		detached: true,
	});
	const ended = new Promise((done) => child.once("exit", done));
	const timer = setTimeout(() => process.kill(-(child.pid ?? 0), 9), after);
	await ended;
	clearTimeout(timer);
	return child.signalCode === "SIGKILL";
}
const docker = (...args: string[]) => run("docker", args);
const lwRefused = (more: object, ...args: string[]) =>
	refused(process.execPath, ["tools/lw/lw.ts", ...args], { ...own, ...more });
const values = (x: unknown): string[] =>
	typeof x === "string" ? [x] : Object.values(x as object).flatMap(values);
/** Docker tells anyone who asks how a container was started. */
function showsNothing(set: string, secrets: string[], more = {}) {
	const ids = linesOf(docker("ps", "-aq", "--filter", labelled(set)));
	const shown =
		docker("inspect", ...ids) + run("docker", ["compose", "config"], more);
	expect(
		ids.length > 0 &&
			secrets.length > 5 &&
			!secrets.some((s) => shown.includes(s)),
		"docker inspect and docker compose config show no secret",
	);
}
const running = (set: string) =>
	linesOf(
		docker("ps", "--filter", labelled(set), "--format", "{{.Names}}"),
	).sort();

async function signIn(address: string, code: string) {
	const res = await fetch(`${address}/api/access`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			origin: address,
			// not kept: the server behind it is replaced again and again here
			connection: "close",
		},
		body: JSON.stringify({ code }),
	});
	return (res.headers.get("set-cookie") ?? "").split(";")[0];
}
/** What the training app knows of their weight, and who told it. */
async function weightIn(address: string, code: string) {
	const cookie = await signIn(address, code);
	const res = await fetch(`${address}/api/body-weight`, {
		headers: { cookie, connection: "close" },
	});
	return (await res.json()) as { from: string; weights?: { kg: number }[] };
}

async function answer(...addresses: string[]) {
	const until = Date.now() + 40_000;
	for (const address of addresses)
		while (!(await fetch(`${address}/api/health`).catch(() => null))?.ok) {
			if (Date.now() > until) throw new Error(`${address} does not answer`);
			await new Promise((done) => setTimeout(done, 200));
		}
}

// ---- what must never leave this folder ----

const PRIVATE = [
	"life/me.md",
	"profile/profile.md",
	"knowledge/plants/texts/a.txt",
	"clients/shop/index.ts",
	"backups/food.ndjson",
	".local/secrets.txt",
	".data/food/a",
	".env.old",
	"apps/food/.env",
	"apps/food/.env.production",
	"apps/food/key.pem",
	"packages/core/.env.local",
	"notes.md",
];

function onlyCodeInside() {
	for (const file of PRIVATE) {
		mkdirSync(dirname(join(root, file)), { recursive: true });
		writeFileSync(join(root, file), "PRIVATE");
	}
	const list = join(root, "..", `${name}-context`);
	run(
		"docker",
		["build", "-q", "-f", "-", "--output", `type=local,dest=${list}`, "."],
		{},
		"FROM scratch\nCOPY . /\n",
	);
	const sent = readdirSync(list, { recursive: true, encoding: "utf8" }).map(
		(f) => f.replaceAll("\\", "/"),
	);
	rmSync(list, { recursive: true, force: true });
	expect(
		sent.includes("apps/food/module.json") &&
			sent.includes("packages/app/package.json"),
		`Docker is given the code (${sent.length} files and folders)`,
	);
	const tops = [...new Set(sent.map((f) => f.split("/")[0]))].sort();
	expect(
		tops.join() ===
			"apps,package.json,packages,patches,pnpm-lock.yaml,pnpm-workspace.yaml,tools,tsconfig.base.json",
		`and nothing else: ${tops.join(", ")}`,
	);
	expect(
		!PRIVATE.some((f) => sent.includes(f)) &&
			!sent.some((f) => /(^|\/)(\.env.*|\.git|node_modules|.*\.pem)$/.test(f)),
		"no .env, no key, nothing of the person",
	);
	for (const top of ["life", "profile", "knowledge", "clients", "backups"])
		rmSync(join(root, top), { recursive: true });
	for (const file of PRIVATE) rmSync(join(root, file), { force: true });
	for (const top of [".local", ".data"])
		rmSync(join(root, top), { recursive: true });
}

// ---- someone who has only Docker ----

async function withDockerAlone() {
	const [set] = sets;
	const apps = readRegistry(root).entries.flatMap((e, i) =>
		e.module.app ? [{ id: e.module.id, port: 3640 + i }] : [],
	);
	const ports = Object.fromEntries(
		apps.map((a) => [`PORT_${a.id.toUpperCase()}`, String(a.port)]),
	);
	const settings = { ...ports, COMPOSE_PROJECT_NAME: set };
	const compose = (...args: string[]) =>
		run("docker", ["compose", ...args], settings);
	const address = (id: string) =>
		`http://127.0.0.1:${apps.find((a) => a.id === id)?.port}`;

	compose("up", "-d", "--wait");
	step(`${apps.length} apps built and healthy`);
	const said = compose("logs", "--no-log-prefix", "first-start");
	const code = /([a-z2-9]{4}-){3}[a-z2-9]{4}/.exec(said)?.[0] ?? "";
	for (const { id } of apps)
		expect(
			Boolean(await signIn(address(id), code)),
			`${id}: the code opens it`,
		);
	const assistant = await connectTo(address("food"), code);
	await assistant.ask("log_weight", { kg: 71.3 });
	const seen = await weightIn(address("training"), code);
	expect(
		seen.from === "food" && seen.weights?.[0]?.kg === 71.3,
		"a weigh-in of the food app is in the training app",
		JSON.stringify(seen),
	);

	const inside = (file: string) =>
		run(
			"docker",
			[
				...["compose", "run", "--rm", "--entrypoint", "cat", "first-start"],
				`/run/lifewright/${file}`,
			],
			settings,
		);
	const { codes, ...secrets } = JSON.parse(inside(".local/secrets.json")) as {
		codes: { me: string };
	};
	const all = compose("logs");
	expect(
		all.split(codes.me).length === 2 &&
			![...values(secrets), inside("database")].some((s) => all.includes(s)),
		"the logs say the code once, and no other secret",
	);
	showsNothing(set, [codes.me, ...values(secrets)], settings);
	const seenByFood = run(
		"docker",
		["compose", "exec", "food", "find", "/run/lifewright", "-type", "f"],
		settings,
	);
	expect(
		seenByFood.trim() === "/run/lifewright/app.env",
		"an app is given its own secrets, and not those of the others",
		seenByFood,
	);
	const open = docker(
		...["ps", "--filter", labelled(set), "--format", "{{.Ports}}"],
	);
	expect(
		!open.includes("0.0.0.0") && !open.includes("[::]:"),
		"open to this computer only",
		open,
	);
	const image = docker(
		...["run", "--rm", "--entrypoint", "sh", `${set}-food`, "-c"],
		"id -un; find /app",
	);
	expect(
		image.startsWith("node\n/app\n") &&
			!/\.env|\.pem|\/(apps|packages|life|profile)\//.test(image),
		"the image holds the built server, and does not run as root",
	);

	compose("down");
	compose("up", "-d", "--wait");
	expect(
		(await weightIn(address("training"), code)).weights?.[0]?.kg === 71.3,
		"taken down and up again: the same code, and the weigh-in is there",
	);
	const again = compose("run", "--rm", "first-start", "code");
	expect(again.trim() === code, "and the code is said when it is asked for");

	const other = join(root, "..", `${name}-other`);
	mkdirSync(other);
	copyFileSync(join(root, "compose.yaml"), join(other, "compose.yaml"));
	const before = running(set);
	const why = refused(
		"docker",
		["compose", "up"],
		{ ...settings, PWD: other },
		other,
	);
	rmSync(other, { recursive: true });
	expect(
		why.includes(root) &&
			why.includes("COMPOSE_PROJECT_NAME=lifewright-") &&
			running(set).join() === before.join(),
		"another clone with the same name is refused, and changes nothing here",
		why,
	);

	const phone = await signIn(address("food"), code);
	const goes = async (cookie: string) =>
		(
			await fetch(`${address("food")}/api/push`, {
				headers: { cookie, connection: "close" },
			})
		).status;
	expect((await goes(phone)) === 200, "a phone is signed in");
	const renewed = compose("run", "--rm", "first-start", "code", "--new");
	const next = /([a-z2-9]{4}-){3}[a-z2-9]{4}/.exec(renewed)?.[0] ?? "";
	compose("restart");
	await answer(...apps.map((a) => address(a.id)));
	expect(
		next !== code &&
			(await goes(phone)) === 401 &&
			!(await signIn(address("food"), code)) &&
			(await assistant.ask("log_weight", { kg: 71.4 }).then(
				() => false,
				() => true,
			)) &&
			(await goes(await signIn(address("food"), next))) === 200,
		"it is lost, and a new code shuts it out, with the old code and the assistant",
	);
	return { address: address("food"), compose };
}

// ---- someone's own copy ----

const GARDEN = "http://127.0.0.1:3650";
const FOOD = "http://127.0.0.1:3651";
const TRAINING = "http://127.0.0.1:3652";
const IDS = ["food", "my_garden", "training"];

async function ownCopy(tryOut: Awaited<ReturnType<typeof withDockerAlone>>) {
	run("git", ["remote", "remove", "origin"]);
	run("git", ["config", "user.name", "Sam"]);
	run("git", ["config", "user.email", "sam@lifewright.invalid"]);
	run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"]);
	putPlan(join(root, "extensions", "my_garden"));
	lw("new", "garden", "--name", "Garden", "--tagline", "What grows.");
	takesPictures(join(root, "extensions", "my_garden"));
	run("pnpm", ["install", "--no-frozen-lockfile", "--prefer-offline"]);
	run("cp", ["-r", "templates/life", "life"]);
	const place = {
		language: "en",
		locale: "en-CA",
		timeZone: "America/Toronto",
		country: "CA",
		currency: "CAD",
	};
	const profile = {
		version: 1 as const,
		owner: "sam",
		people: {
			// what a file of settings would spoil
			sam: { name: `Sam "$HOME" O'Neil \\ é`, ...place },
			kim: { name: "Kim", ...place },
		},
		modules: ["my_garden", "food", "training"],
	};
	writeProfileFile(root, profile);
	const ports = { my_garden: 3650, food: 3651, training: 3652 };
	writeLocal(root, "ports.json", { ...ports, food: 3640 });
	expect(
		refused(process.execPath, ["tools/lw/lw.ts", "start", "food"]).includes(
			`docker compose -p ${sets[0]} -f compose.yaml stop`,
		),
		"a port that the first set has: how to stop it is said",
	);
	tryOut.compose("-f", "compose.yaml", "stop");
	writeLocal(root, "ports.json", ports);

	lw("start");
	step("their apps run without Docker");
	const codes = lw("code");
	const code = /Kim: (.*)/.exec(codes)?.[1] ?? "";
	const garden = async (who = code) =>
		(await connectTo(GARDEN, who)).ask("read_log", {});
	await (
		await connectTo(GARDEN, code)
	).ask("add_entry", { body: "planted basil" });
	const cookie = await signIn(GARDEN, code);
	const picture = await sendPicture(GARDEN, cookie);
	await (
		await connectTo(GARDEN, code)
	).ask("add_entry", { body: `photo ${picture}` });
	await (await connectTo(FOOD, code)).ask("log_weight", { kg: 64.2 });
	expect(
		(await weightIn(TRAINING, code)).from === "app",
		"each app has its own database: training knows nothing of the weigh-in",
	);
	expect(
		refused("docker", ["compose", "up"], {
			COMPOSE_PROJECT_NAME: sets[0],
		}).includes("pnpm lw start --docker"),
		"docker compose up does not start an empty set beside them",
	);

	const moved = lw("start", "--docker");
	expect(
		moved.split("compared one by one").length === IDS.length + 1,
		"in Docker, with what they held",
		moved,
	);
	const held = async (what: string) => {
		expect((await garden()).includes("planted basil"), `${what}: the garden`);
		expect(await hasPicture(GARDEN, cookie, picture), `${what}: its photo`);
		const weight = await weightIn(TRAINING, code);
		expect(
			weight.from === "food" && weight.weights?.[0]?.kg === 64.2,
			`${what}: the weigh-in, and training reads it`,
			JSON.stringify(weight),
		);
	};
	await held("there");
	const containers = [...IDS, "database"].map((id) => `${name}-${id}-1`).sort();
	expect(
		running(name).join() === containers.join(),
		"three apps, one database",
	);
	const folders = () =>
		readdirSync(join(root, ".data")).filter((f) => /^[a-z_]+$/.test(f));
	expect(folders().length === 0, "the folders of before are set aside");
	expect(lw("code") === codes, "the same codes");
	expect(lw("start").split("already running").length === 4, "a second start");
	const status = lw("status");
	expect(
		status.includes("they run in Docker") && status.includes(GARDEN),
		"the assistant is told",
	);
	expect(
		linesOf(run("docker", ["compose", "ps", "-q"])).length === 4,
		"docker compose alone speaks of the same containers",
	);
	const secrets = JSON.parse(
		readFileSync(join(root, ".local", "secrets.json"), "utf8"),
	) as object;
	showsNothing(name, [...values(secrets), "O'Neil"]);
	expect(lw("check", "my_garden").includes("all good"), "lw check agrees");
	expect(
		lw("doctor").includes("ok    Docker"),
		"lw doctor sees that Docker answers",
	);

	lw("backup");
	const saved = (id: string) =>
		readFileSync(join(root, "backups", `${id}.ndjson`), "utf8");
	const content = (text: string) => text.split("\n").slice(1).join("\n");
	const before = saved("my_garden");
	expect(before.includes("planted basil"), "a backup");
	await (await connectTo(GARDEN, code)).ask("add_entry", { body: "a mistake" });
	lw("restore", "my_garden", "--yes");
	expect(!(await garden()).includes("a mistake"), "a restore");

	const contract = join(root, "extensions/my_garden/src/log/contract.ts");
	const good = readFileSync(contract, "utf8");
	writeFileSync(contract, "export const broken = (");
	expect(
		refused(process.execPath, ["tools/lw/lw.ts", "start"]).includes(
			"What ran before still runs",
		) && (await garden()).includes("planted basil"),
		"a version that does not build leaves the one that runs",
	);
	writeFileSync(contract, good);
	writeProfileFile(root, {
		...profile,
		people: { ...profile.people, lee: { name: "Lee", ...place } },
	});
	lw("start");
	const lee = /Lee: (.*)/.exec(lw("code"))?.[1] ?? "";
	expect(
		Boolean(await signIn(GARDEN, lee)) &&
			!(await garden(lee)).includes("basil"),
		"someone new comes in, and sees nothing of the others",
	);

	lw("stop");
	expect(running(name).length === 0, "stopped, the database too");
	lw("start");
	await held("started again");
	const images = linesOf(
		docker("image", "ls", `${name}-*`, "--format", "{{.Repository}}"),
	).filter((image) => !image.startsWith(sets[0]));
	expect(images.length === IDS.length, "one image for each app is kept");

	// what an update does before the new version, with apps of the set that it was not told about
	const database = `${name}-database-1`;
	const others = closeSet(root);
	expect(others.length === IDS.length, "an update closes the whole set");
	const psql = (...args: string[]) =>
		docker(
			"exec",
			...args.slice(0, -1),
			database,
			"psql",
			"-qtAX",
			"-U",
			"lifewright",
			"-c",
			args.at(-1) ?? "",
		);
	psql("-d", "SELECT pg_sleep(600)");
	while (
		!psql("SELECT 1 FROM pg_stat_activity WHERE query LIKE 'SELECT pg_sleep%'")
	);
	let said = "";
	try {
		databaseCopy.keep(root);
	} catch (e) {
		said = String(e);
	}
	expect(said.includes("(psql)"), "a program left open there is named", said);
	psql(
		"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE 'SELECT pg_sleep%'",
	);
	databaseCopy.keep(root);
	psql("DROP SCHEMA my_garden CASCADE");
	psql("-d", "SELECT pg_sleep(600)");
	databaseCopy.bringBack(root);
	openAgain(others, root);
	await answer(GARDEN, FOOD, TRAINING);
	await held("after an update that failed");

	// the volume is gone: another computer, a Docker made new
	lw("stop");
	docker("rm", ...containers);
	docker("volume", "rm", `${name}_database`);
	const backup = join(root, "backups", "food.ndjson");
	renameSync(backup, `${backup}.away`);
	expect(
		lwRefused({}, "start", "food").includes("start food --empty"),
		"an app that was lost, without a backup, does not start empty in silence",
	);
	renameSync(`${backup}.away`, backup);
	expect(
		lw("start").split("is back").length === IDS.length + 1,
		"a database that was lost: the backups come back by themselves",
	);
	await held("brought back");

	const away = { DOCKER_HOST: `unix://${join(root, "nobody.sock")}` };
	lwRefused(away, "start", "--no-docker");
	expect(
		[lwRefused(away, "stop"), lwRefused(away, "doctor")].every((s) =>
			s.includes("Docker does not answer"),
		),
		"Docker went away before the apps came out: stop and doctor say it",
	);
	// training is not in the profile any more, and still holds something
	writeProfileFile(root, { ...profile, modules: ["my_garden", "food"] });
	const out = lw("start", "--no-docker");
	expect(
		out.split("compared one by one").length === IDS.length + 1,
		"without Docker again, with what they held",
		out,
	);
	expect((await garden()).includes("planted basil"), "the garden is there");
	expect(await hasPicture(GARDEN, cookie, picture), "with its photo");
	expect(
		(await weightIn(TRAINING, code)).from === "app",
		"each app has its own database again",
	);
	lw("backup");
	expect(content(saved("my_garden")) === content(before), "row for row");
	expect(running(name).length === 0, "nothing of it runs in Docker");
	expect(folders().sort().join() === IDS.join(), "each in its folder");

	await (
		await connectTo(GARDEN, code)
	).ask("add_entry", { body: "picked basil" });
	lw("start", "--docker");
	expect(
		(await garden()).includes("picked basil"),
		"and in Docker once more: what it had there before does not come back",
	);
	expect(
		(await weightIn(TRAINING, code)).from === "food",
		"with the app that is not in the profile",
	);

	// cut again and again, each time a little later: closed, taken, put, compared, set aside
	lw("backup");
	const food = content(saved("food"));
	for (const to of ["--no-docker", "--docker"]) {
		let cuts = 0;
		while (await lwCut(400 + cuts * 600, "start", to)) {
			cuts++;
			// whatever it left, the person may look at the app before the move is tried again
			if (cuts % 4 === 0) {
				lw("start", "my_garden");
				const note = `after ${cuts} cuts, ${to}`;
				await (await connectTo(GARDEN, code)).ask("add_entry", { body: note });
				const now = await garden();
				expect(
					now.includes("picked basil") &&
						now.includes(note) &&
						(await hasPicture(GARDEN, cookie, picture)),
					`${to}, cut ${cuts} times: the garden is whole, and takes a new line`,
					now,
				);
			}
		}
		lw("start");
		lw("backup");
		const now = await garden();
		expect(
			cuts > 5 &&
				Array.from({ length: Math.floor(cuts / 4) }).every((_, i) =>
					now.includes(`after ${(i + 1) * 4} cuts, ${to}`),
				) &&
				(await hasPicture(GARDEN, cookie, picture)) &&
				content(saved("food")) === food,
			`${to}, killed ${cuts} times on the way: everything arrived`,
			now,
		);
	}
}

try {
	run("git", ["clone", "-q", source, root]);
	onlyCodeInside();
	const tryOut = await withDockerAlone();
	await ownCopy(tryOut);
	console.log("In Docker, and out of it: all good.");
} catch (e) {
	for (const set of sets)
		for (const container of linesOf(
			docker("ps", "-a", "--filter", labelled(set), "--format", "{{.Names}}"),
		)) {
			const log = spawnSync("docker", ["logs", "--tail", "12", container], {
				encoding: "utf8",
			});
			console.error(`---- ${container}\n${log.stdout}${log.stderr}`);
		}
	throw e;
} finally {
	if (process.argv.includes("--keep")) console.log(`Kept: ${root}, ${name}`);
	else {
		if (existsSync(join(root, "node_modules")))
			try {
				lw("stop");
			} catch {
				// nothing was started
			}
		removeSets(sets);
		rmSync(root, { recursive: true, force: true });
	}
}
