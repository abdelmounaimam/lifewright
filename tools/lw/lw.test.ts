// The command as the assistant runs it, and what it says on a copy at each stage.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { type Answers, type Module, notAsked } from "@lifewright/core/module";
import { writeProfileFile } from "@lifewright/core/profile/server";
import { readRegistry } from "@lifewright/core/registry";

import { doctor, isHealthy, nodeIsRecent } from "./doctor.ts";
import { timerName } from "./schedule.ts";
import { secretsFor } from "./secrets.ts";
import { ROOT } from "./shell.ts";
import { status } from "./status.ts";
import { testCopy } from "./test-copy.ts";

const copy = testCopy();
after(copy.remove);
copy.write("package.json", '{"repository":"github:someone/lifewright"}');

const lw = (...args: string[]) =>
	spawnSync(process.execPath, ["tools/lw/lw.ts", ...args], {
		cwd: ROOT,
		encoding: "utf8",
	});

test("the command: help, an unknown command, a wrong option", () => {
	assert.equal(lw().status, 0);
	assert.match(lw("nope").stdout, /pnpm lw <command>/);
	assert.equal(lw("nope").status, 1);
	assert.equal(lw("constructor").status, 1);
	const food = JSON.parse(lw("modules", "food").stdout);
	assert.equal(food.module.id, "food");
	assert.match(food.screens[1].address, /\/foods$/);
	assert.equal(lw("modules", "nope").status, 1);
	const wrong = lw("modules", "--nope");
	assert.equal(wrong.status, 1);
	assert.doesNotMatch(wrong.stderr, /at .*lw\.ts/);
});

test("the number of questions the first pages promise is the true one", () => {
	const words =
		"zero one two three four five six seven eight nine ten eleven twelve".split(
			" ",
		);
	// the line to confirm, what must be respected, the year to come (the setup skill, section 2)
	const ABOUT_THEM = 3;
	/** how many are asked, for each way to answer those that others hang on */
	const counts = (m: Module, answers: Answers = {}): number[] => {
		const next = notAsked(m, answers).first[0];
		if (!next) return [Object.keys(answers).length];
		const said = m.questions.some((q) => q.onlyIf?.question === next.id)
			? next.type === "choice"
				? [null, ...next.options.map((o) => o.value)]
				: [null, "something"]
			: [null];
		return said.flatMap((v) => counts(m, { ...answers, [next.id]: v }));
	};
	const first = readRegistry(ROOT)
		.entries.filter((e) => e.origin === "apps")
		.flatMap((e) => counts(e.module));
	const said = `${words[ABOUT_THEM + Math.min(...first)]} to ${words[ABOUT_THEM + Math.max(...first)]} questions`;
	for (const page of ["README.md", ".agents/skills/setup/SKILL.md"])
		assert.ok(
			readFileSync(join(ROOT, page), "utf8").toLowerCase().includes(said),
			`${page} must say "${said}"`,
		);
});

test("what an earlier answer makes useless is not asked", () => {
	const asked = (id: string, answers: Answers) => {
		const m = readRegistry(ROOT).entries.find((e) => e.module.id === id);
		assert.ok(m);
		const { first, later } = notAsked(m.module, answers);
		return [...first, ...later].map((q) => q.id);
	};
	assert.deepEqual(asked("food", { goal: "look" }), ["neverEat", "kitchen"]);
	for (const goal of ["lose", "keep", "gain", null])
		assert.ok(asked("food", { goal }).includes("height"), `${goal}`);
	assert.ok(!asked("wardrobe", { budget: null }).includes("budgetBy"));
	assert.ok(asked("wardrobe", { budget: 200 }).includes("budgetBy"));
	assert.ok(asked("money", { housing: 640 }).includes("homeDay"));
	assert.ok(!asked("money", { housing: 0 }).includes("homeDay"));
	for (const [payDay, is] of [
		[null, true],
		[27, false],
	])
		assert.equal(
			asked("money", { payEvery: "month", payDay }).includes("payInIt"),
			is,
		);
});

test("a fresh copy welcomes the person", async () => {
	assert.match(await status(copy.root), /belongs to nobody yet/);
});

test("a copy with a profile but no packages says what to do", async () => {
	writeProfileFile(copy.root, {
		version: 1,
		owner: "sam",
		people: {
			sam: {
				name: "Sam",
				language: "fr",
				locale: "fr-CA",
				timeZone: "America/Toronto",
				country: "CA",
				currency: "CAD",
				principles: ["no alcohol"],
			},
		},
		assistant: { name: "Ada" },
		modules: ["gone"],
	});
	assert.match(await status(copy.root), /pnpm install/);
});

test("set up: who the assistant is, for whom, and the principles", async () => {
	copy.write("node_modules/@lifewright/core/package.json", "{}");
	const said = await status(copy.root);
	assert.match(said, /You are Ada, the assistant of Sam\. Speak fr\./);
	assert.match(said, /no alcohol/);
	assert.match(said, /gone \(missing/);
	const checks = await doctor(copy.root);
	assert.equal(isHealthy(checks), false);
	assert.ok(checks.some((c) => c.what === 'Module "gone"' && !c.ok));
});

test("the questions nobody asked are said, those that wait apart, until they are answered", async () => {
	copy.write(
		"apps/food/module.json",
		readFileSync(join(ROOT, "apps/food/module.json"), "utf8"),
	);
	const file = join(copy.root, "profile/profile.json");
	const before = readFileSync(file, "utf8");
	const answered = (food: object) => {
		const profile = JSON.parse(before);
		profile.modules = ["food"];
		profile.people.sam.modules = { food };
		copy.write("profile/profile.json", JSON.stringify(profile));
	};
	const first = { goal: "lose", weight: 68, height: null, birthYear: 1992 };
	answered({ ...first, goal: undefined });
	assert.match(await status(copy.root), /needs them: food \(goal\)/);
	answered(first);
	const said = await status(copy.root);
	assert.doesNotMatch(said, /first screen of the app needs/, "null was asked");
	assert.match(said, /wait for the day.*food \(energyTarget, .*kitchen\)/);
	const waits = (await doctor(copy.root)).find((c) => c.what.includes("wait"));
	assert.equal(waits?.optional, true, "a set up copy is healthy with them");
	answered({
		...first,
		energyTarget: null,
		proteinTarget: null,
		neverEat: ["pork"],
		kitchen: null,
	});
	assert.doesNotMatch(await status(copy.root), /wait for the day/);
	copy.write("profile/profile.json", before);
	rmSync(join(copy.root, "apps"), { recursive: true });
});

test(
	"an app taken out of the profile that still works by itself is said, with how to stop it",
	{ skip: process.platform !== "linux" && "where the timers are is another" },
	async () => {
		copy.write(
			"apps/jobs/module.json",
			readFileSync(join(ROOT, "apps/jobs/module.json"), "utf8"),
		);
		const file = join(copy.root, "profile/profile.json");
		const before = readFileSync(file, "utf8");
		const left = async () =>
			(await doctor(copy.root)).find((c) => c.what.includes("not one of"));
		const config = process.env.XDG_CONFIG_HOME;
		process.env.XDG_CONFIG_HOME = join(copy.root, "config");
		try {
			const profile = JSON.parse(before);
			profile.modules = [];
			copy.write("profile/profile.json", JSON.stringify(profile));
			assert.equal(await left(), undefined, "nothing of it is left");
			const name = timerName("jobs", copy.root);
			copy.write(`config/systemd/user/${name}.timer`, "");
			assert.match((await left())?.fix ?? "", /pnpm lw work jobs --never\./);
			profile.modules = ["jobs"];
			copy.write("profile/profile.json", JSON.stringify(profile));
			assert.equal(await left(), undefined, "it is one of theirs");
		} finally {
			if (config === undefined) delete process.env.XDG_CONFIG_HOME;
			else process.env.XDG_CONFIG_HOME = config;
			copy.write("profile/profile.json", before);
			rmSync(join(copy.root, "apps"), { recursive: true });
			rmSync(join(copy.root, "config"), { recursive: true });
		}
	},
);

test("the repository of the project is not a copy of one's own; privacy is proven, not assumed", async () => {
	const own = async () =>
		(await doctor(copy.root)).find((c) => c.what.includes("GitHub"));
	assert.equal((await own())?.ok, false);
	copy.git("remote", "add", "origin", "https://github.com/someone/lifewright");
	assert.match((await own())?.fix ?? "", /setup skill/);
	const mine = "https://git.example.com/sam/life";
	copy.git("remote", "set-url", "origin", mine);
	assert.match((await own())?.fix ?? "", /could not be checked/);
	copy.git("config", "--add", "lifewright.private", mine);
	assert.equal((await own())?.ok, true);
});

test("a conversation that starts puts the guard on and closes the folders", async () => {
	copy.write("life/me.md", "x");
	chmodSync(join(copy.root, "life"), 0o755);
	await status(copy.root);
	assert.ok(existsSync(join(copy.root, ".git/hooks/pre-push")));
	if (process.platform !== "win32")
		assert.equal(statSync(join(copy.root, "life")).mode & 0o777, 0o700);
	copy.git("config", "core.hooksPath", ".husky");
	assert.match(await status(copy.root), /NOT on/);
	copy.git("config", "--unset", "core.hooksPath");
});

test("a developer's copy never offers the setup", async () => {
	copy.write(".local/developer", "");
	assert.match(await status(copy.root), /Development copy/);
});

test("secrets are made once, and only this account reads them", () => {
	const first = secretsFor(["sam"], ["food"], copy.root);
	assert.match(first.codes.sam, /^([a-z2-9]{4}-){3}[a-z2-9]{4}$/);
	const second = secretsFor(["sam", "kim"], ["food", "money"], copy.root);
	assert.equal(second.codes.sam, first.codes.sam);
	assert.equal(second.sessions.food, first.sessions.food);
	assert.deepEqual(second.vapid, first.vapid);
	assert.notEqual(second.sessions.money, second.sessions.food);
	const file = join(copy.root, ".local/secrets.json");
	assert.equal(existsSync(`${file}.new`), false);
	assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), second);
	if (process.platform !== "win32")
		assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("the version of Node", () => {
	assert.equal(nodeIsRecent("22.18.0"), true);
	assert.equal(nodeIsRecent("26.0.1"), true);
	assert.equal(nodeIsRecent("22.17.9"), false);
	assert.equal(nodeIsRecent("20.19.0"), false);
});
