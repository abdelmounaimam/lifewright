import assert from "node:assert/strict";
import {
	cpSync,
	existsSync,
	linkSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { parseEnv } from "node:util";

import { identify } from "@lifewright/core/process";
import { readRegistry } from "@lifewright/core/registry";

import { COMPOSE_FILE, composeText, readCompose } from "./compose.ts";
import {
	appsInSet,
	containerOf,
	dockerProblem,
	isInDocker,
	needsDocker,
	sayByHand,
	takeOut,
	wantDocker,
	wantsDocker,
} from "./containers.ts";
import { anotherCode, belongsElsewhere, firstStart } from "./first-start.ts";
import { replaceFile, writeLocal } from "./local.ts";
import { holdsHere, placeOf, runningApp, runningApps } from "./run.ts";
import { ROOT } from "./shell.ts";
import { testCopy } from "./test-copy.ts";

test("compose.yaml has every app of apps/, as its module.json says", () => {
	const { entries } = readRegistry(ROOT);
	assert.equal(
		readCompose(),
		composeText(entries),
		`${COMPOSE_FILE} is not up to date. Run: pnpm lw compose`,
	);
	for (const { module: m, origin, path } of entries)
		if (origin === "apps" && m.app) {
			assert.match(readCompose(), new RegExp(`APP: ${path}\n`));
			assert.ok(readCompose().includes(`:-${m.app.port}}:3000`), m.id);
		}
});

test("nothing is open to the network, and the database not even to this computer", () => {
	const ports = [...readCompose().matchAll(/^ {4}ports:\n((?: {6}- .*\n)+)/gm)];
	assert.ok(ports.length > 0);
	for (const [, lines] of ports)
		for (const line of lines.trim().split("\n"))
			assert.match(line, /- "127\.0\.0\.1:/);
	const database = /\n {2}database:\n([\s\S]*?)\n {2}\w/.exec(readCompose());
	assert.ok(database && !database[1].includes("ports:"));
});

test("an app sees its own secrets, and those of no other", () => {
	const text = readCompose();
	for (const { module: m, origin } of readRegistry(ROOT).entries) {
		if (origin !== "apps" || !m.app) continue;
		const service = new RegExp(`\n {2}${m.id}:\n([^]*?)\n {2}?\\w`).exec(text);
		assert.match(service?.[1] ?? "", new RegExp(`subpath: ${m.id}\\n`));
		assert.doesNotMatch(service?.[1] ?? "", /secrets:\/run/);
	}
});

test("the first start makes the secrets once, says the code alone, and only the first time", () => {
	const folder = mkdtempSync(join(tmpdir(), "lifewright-first-"));
	const apps = [
		"food http://127.0.0.1:3303 Plateful",
		"money http://127.0.0.1:3302 Head room",
	];
	const env = (id: string) =>
		parseEnv(readFileSync(join(folder, id, "app.env"), "utf8"));
	const start = (given: string[]) => {
		let said = "";
		firstStart(folder, given, (text) => (said += text));
		return said;
	};
	try {
		// a start before it was cut, or found the disk full: its files are empty, and nobody heard the code
		writeFileSync(join(folder, "database"), "");
		mkdirSync(join(folder, "food"));
		writeFileSync(join(folder, "food/app.env"), "");
		// where the version before kept it, open to every app
		writeFileSync(join(folder, "food.env"), "SESSION_SECRET=x");
		writeFileSync(join(folder, "money"), "");
		assert.throws(() => start(apps));
		rmSync(join(folder, "money"));

		const said = start(apps);
		const food = env("food");
		const [, code] = (food.ACCESS_CODES ?? "").split(":");
		assert.match(code, /^([a-z2-9]{4}-){3}[a-z2-9]{4}$/);
		assert.ok(said.includes(code));
		assert.ok(said.includes("Head room: http://127.0.0.1:3302"));
		const password = readFileSync(join(folder, "database"), "utf8");
		assert.ok(password.length > 20);
		assert.ok(food.DATABASE_URL?.includes(`:${password}@database:5432/`));
		for (const secret of [
			password,
			food.SESSION_SECRET,
			food.VAPID_PRIVATE_KEY,
		])
			assert.ok(secret && !said.includes(secret));
		assert.equal(env("money").ACCESS_CODES, food.ACCESS_CODES);
		assert.notEqual(env("money").SESSION_SECRET, food.SESSION_SECRET);

		// another app comes with an update: the others keep theirs
		assert.equal(start([...apps, "home http://127.0.0.1:3305 Home"]), "");
		assert.deepEqual(env("food"), food);
		assert.equal(env("home").ACCESS_CODES, food.ACCESS_CODES);
		assert.equal(existsSync(join(folder, "food.env")), false);

		// a lost phone
		let again = "";
		anotherCode(folder, (text) => (again += text));
		const { ACCESS_CODES, ACCESS_RENEWED, ...same } = env("food");
		assert.notEqual(ACCESS_CODES, food.ACCESS_CODES);
		assert.ok(again.includes((ACCESS_CODES ?? "me:").slice(3)));
		assert.match(again, /docker compose restart/);
		assert.match(ACCESS_RENEWED ?? "", /^me:\d+$/);
		assert.deepEqual({ ...same, ACCESS_CODES: food.ACCESS_CODES }, { ...food });
		assert.equal(env("home").ACCESS_CODES, ACCESS_CODES);
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
});

test("an app is in one place, and a cut move leaves it where it was", () => {
	const copy = testCopy();
	const { root } = copy;
	const service = (port: number, more = {}) => ({
		image: "x",
		ports: [`127.0.0.1:${port}:3000`],
		environment: {},
		...more,
	});
	const write = (on: boolean, services: object) =>
		writeLocal(root, "docker.json", { name: "n", "x-on": on, services });
	try {
		assert.equal(wantsDocker(root), false);
		assert.equal(placeOf("food", root), "folder");
		assert.equal(holdsHere("food", root), false);

		write(true, { database: {} });
		assert.equal(placeOf("food", root), "docker", "it holds nothing yet");
		copy.write(".data/food/x", "");
		assert.equal(placeOf("food", root), "folder", "not moved yet");
		assert.deepEqual(appsInSet(root), []);

		write(true, { food: service(3303, { profiles: ["moving"] }) });
		assert.equal(isInDocker("food", root), false);
		assert.equal(placeOf("food", root), "folder", "on its way");

		write(false, { food: service(3303) });
		assert.equal(placeOf("food", root), "docker", "it is still there");
		assert.ok(holdsHere("food", root));
		assert.equal(containerOf("food", root)?.container, "n-food-1");
		assert.equal(containerOf("food", root)?.port, 3303);
	} finally {
		copy.remove();
	}
});

test("docker compose typed by hand finds the set of the person, or refuses to start another", () => {
	const copy = testCopy();
	const { root } = copy;
	const env = () => ({
		...parseEnv(readFileSync(join(root, ".env"), "utf8")),
	});
	try {
		writeFileSync(join(root, ".env"), "THEIRS=1\n");
		sayByHand(root);
		assert.deepEqual(env(), { THEIRS: "1", LIFEWRIGHT_WITHOUT_DOCKER: "1" });
		writeLocal(root, "docker.json", { name: "n", "x-on": true, services: {} });
		sayByHand(root);
		sayByHand(root);
		assert.deepEqual(env(), {
			THEIRS: "1",
			COMPOSE_FILE: ".local/docker.json",
			COMPOSE_PROJECT_NAME: "n",
		});
		// asked to leave Docker, and not moved yet: the apps are still there
		writeLocal(root, "docker.json", {
			name: "n",
			"x-on": false,
			services: { food: {} },
		});
		assert.ok(needsDocker(root));
		sayByHand(root);
		assert.equal(env().COMPOSE_FILE, ".local/docker.json");
	} finally {
		copy.remove();
	}
});

test("a set belongs to one folder: another clone of the same name is refused, and told what to do", () => {
	const folder = mkdtempSync(join(tmpdir(), "lifewright-first-"));
	const from = (here: string, o = {}) => belongsElsewhere(folder, here, o);
	try {
		assert.equal(from(""), null, "a compose that does not say where it is");
		assert.equal(from("/home/sam/lifewright"), null);
		assert.equal(from("/home/sam/lifewright"), null);
		assert.equal(from("/home/sam/lifewright/apps"), null, "a folder of it");
		const why = from("/home/sam/try/lifewright") ?? "";
		assert.match(why, /its own: \/home\/sam\/lifewright\n/);
		assert.match(why, /COMPOSE_PROJECT_NAME=lifewright-\w+/);
		assert.ok(from("/home/sam/lifewright-2"), "a name that starts the same");
		assert.equal(from("/home/sam/life", { takes: true }), null, "it moved");
		assert.equal(from("/home/sam/life"), null);
		assert.ok(from("/home/sam/lifewright"));
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
});

test("a file is replaced in one step, or stays as it was", () => {
	const folder = mkdtempSync(join(tmpdir(), "lifewright-file-"));
	const at = (name: string) => join(folder, name);
	const text = (name: string) => readFileSync(at(name), "utf8");
	try {
		writeFileSync(at("a"), "before");
		// another name of the same file: what is written in place shows there too
		linkSync(at("a"), at("same"));
		symlinkSync(at("a"), at("link"));
		replaceFile(at("link"), "after");
		assert.equal(text("a"), "after");
		assert.equal(text("same"), "before");
		mkdirSync(at("b"));
		assert.throws(() => replaceFile(at("b"), "x"));
		assert.deepEqual(readdirSync(folder).sort(), ["a", "b", "link", "same"]);
	} finally {
		rmSync(folder, { recursive: true, force: true });
	}
});

/** A Docker that only says what is asked here. */
function withFakeDocker(answers: Record<string, string>, work: () => void) {
	const folder = mkdtempSync(join(tmpdir(), "lifewright-docker-"));
	const { PATH } = process.env;
	try {
		writeFileSync(
			join(folder, "docker"),
			`#!/bin/sh\ncase "$*" in\n${Object.entries(answers)
				.map(([args, said]) => `"${args}"*) echo "${said}";;`)
				.join("\n")}\n*) exit 1;;\nesac\n`,
			{ mode: 0o700 },
		);
		process.env.PATH = `${folder}${delimiter}${PATH}`;
		work();
	} finally {
		process.env.PATH = PATH;
		rmSync(folder, { recursive: true, force: true });
	}
}
const noFake = process.platform === "win32" && "the fake is a script";

test(
	"a Docker that would open the apps to the network, or not read the set, is refused",
	{
		skip: noFake,
	},
	() => {
		const problem = (api: string, compose: string) => {
			let said: string | null = "";
			withFakeDocker(
				{ version: api, "compose version --short": compose },
				() => (said = dockerProblem()),
			);
			return said;
		};
		assert.equal(problem("1.48", "2.26.0"), null);
		assert.equal(problem("1.52", "v5.0.0-desktop.1"), null);
		assert.equal(problem("1.48", "2.33"), null);
		assert.match(problem("1.47", "2.33.1") ?? "", /version 28/);
		assert.match(problem("1.48", "2.25.9") ?? "", /2\.26\.0/);
		assert.match(problem("1.48", "v2.17.3") ?? "", /2\.26\.0/);
	},
);

test(
	"what a cut move left running is not the app, and can be stopped",
	{
		skip: noFake,
	},
	() => {
		const copy = testCopy();
		const { root } = copy;
		const food = (more = {}) => ({
			name: "n",
			"x-on": true,
			services: { food: { ports: ["127.0.0.1:4000:3000"], ...more } },
		});
		const container = (runs: boolean) => ({ "container inspect": `${runs} 0` });
		try {
			// to Docker: the new container is up, the folder still has the truth
			copy.write(".data/food/x", "");
			writeLocal(root, "docker.json", food({ profiles: ["moving"] }));
			withFakeDocker(container(true), () => {
				assert.equal(runningApp("food", root), null);
				assert.deepEqual(runningApps(root), ["food"]);
			});
			// and back: the new process is up, Docker still has the truth
			writeLocal(root, "docker.json", food());
			writeLocal(root, "run/food.json", { ...identify(), port: 4001 });
			withFakeDocker(container(false), () => {
				assert.equal(runningApp("food", root), null);
				assert.deepEqual(runningApps(root), ["food"]);
			});
			withFakeDocker(container(true), () =>
				assert.equal(runningApp("food", root)?.port, 4000),
			);
		} finally {
			copy.remove();
		}
	},
);

test("a copy of the folder does nothing to the apps of the first one; a folder that moved keeps them", () => {
	const copy = testCopy();
	const { root } = copy;
	const other = `${root}-copy`;
	try {
		writeLocal(root, "docker.json", {
			name: "n",
			"x-on": true,
			"x-folder": root,
			services: {},
		});
		cpSync(root, other, { recursive: true });
		assert.throws(() => wantDocker(false, other), /is a copy of/);
		assert.throws(() => takeOut("food", other), /is a copy of/);
		assert.ok(wantsDocker(other));
		wantDocker(false, root);
		assert.equal(wantsDocker(root), false);

		rmSync(other, { recursive: true });
		renameSync(root, other);
		wantDocker(false, other);
		assert.ok(!existsSync(root));
	} finally {
		rmSync(other, { recursive: true, force: true });
		copy.remove();
	}
});
