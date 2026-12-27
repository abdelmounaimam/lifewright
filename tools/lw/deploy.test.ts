import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { regionNear } from "@lifewright/core/hosting";
import type { Entry } from "@lifewright/core/registry";

import { stage } from "./deploy.ts";
import {
	onlineAddress,
	readHosting,
	refuseIfMovingElsewhere,
	thisComputer,
	writeHosting,
} from "./hosting.ts";
import { adoptSecrets, hasSecretsOf, secretsFor } from "./secrets.ts";
import { ROOT } from "./shell.ts";
import { testCopy } from "./test-copy.ts";

test("only the app and the shared packages leave this computer", () => {
	const copy = testCopy();
	try {
		for (const file of [
			"package.json",
			"pnpm-lock.yaml",
			"packages/app/a.ts",
			"extensions/my_garden/src/a.ts",
			"extensions/my_other/src/a.ts",
			"life/about.md",
			"profile/profile.json",
			"backups/my_garden.ndjson",
			"knowledge/a.md",
			".local/secrets.json",
			".data/my_garden/a",
			"extensions/my_garden/.env",
		])
			copy.write(file, "x");
		copy.write("extensions/my_garden/package.json", '{"name":"my_garden"}');
		copy.write("Dockerfile", readFileSync(join(ROOT, "Dockerfile"), "utf8"));
		copy.write(".gitignore", ".local/\n.data/\n.env\n");
		copy.commit();
		copy.write("extensions/my_garden/src/new.ts", "not committed yet");
		rmSync(join(copy.root, "packages/app/a.ts"));

		const folder = stage(
			{ path: "extensions/my_garden", module: { id: "my_garden" } } as Entry,
			copy.root,
		);
		const has = (file: string) => existsSync(join(folder, file));
		for (const file of [
			"package.json",
			"extensions/my_garden/src/a.ts",
			"extensions/my_garden/src/new.ts",
		])
			assert.ok(has(file), file);
		for (const file of [
			"packages/app/a.ts",
			"extensions/my_other",
			"extensions/my_garden/.env",
			"life",
			"profile",
			"backups",
			"knowledge",
			".local",
			".data",
			".git",
		])
			assert.ok(!has(file), file);
		const image = readFileSync(join(folder, "Dockerfile"), "utf8");
		assert.match(image, /^ARG APP=extensions\/my_garden$/m);
		assert.match(image, /^ARG BUILD_SHA=[0-9a-f]{7}$/m);
		assert.doesNotMatch(image, /--mount/, "Railway refuses a cache of ours");
		assert.match(image, /^RUN \\\n\s+pnpm install --frozen-lockfile/m);
		// what a step leaves is kept for each app and each version: a gigabyte each time, when it is the packages
		const steps = image.replaceAll("\\\n", " ").split("\n");
		assert.match(
			steps.find((step) => step.includes("pnpm install")) ?? "",
			/-name node_modules -prune -exec rm/,
		);
	} finally {
		copy.remove();
	}
});

test("what is online says which secrets are right", () => {
	const copy = testCopy();
	try {
		adoptSecrets(
			"food",
			{
				ACCESS_CODES: "sam:aaaa-bbbb,kim:cccc:dddd",
				SESSION_SECRET: "session",
				BACKUP_TOKEN: "token",
				VAPID_PUBLIC_KEY: "public",
				VAPID_PRIVATE_KEY: "private",
			},
			"settings 1",
			copy.root,
		);
		const mine = secretsFor(["sam", "kim", "lee"], ["food"], copy.root);
		assert.equal(mine.codes.sam, "aaaa-bbbb");
		assert.equal(mine.codes.kim, "cccc:dddd");
		assert.equal(mine.sessions.food, "session");
		assert.equal(mine.backups.food, "token");
		assert.deepEqual(mine.vapid, {
			publicKey: "public",
			privateKey: "private",
		});
		assert.ok(hasSecretsOf("food", "settings 1", copy.root));
		assert.ok(
			!hasSecretsOf("food", "settings 2", copy.root),
			"it was changed from another computer since",
		);
		adoptSecrets("food", { ACCESS_CODES: "sam:new" }, "settings 2", copy.root);
		const now = secretsFor(["sam", "kim", "lee"], ["food"], copy.root);
		assert.deepEqual(now.codes, { ...mine.codes, sam: "new" });
		assert.equal(now.sessions.food, "session");
	} finally {
		copy.remove();
	}
});

test("an app is online once its data is there", () => {
	const copy = testCopy();
	try {
		assert.equal(readHosting(copy.root), null);
		copy.write("profile/profile.json", "{}");
		const app = {
			service: "s",
			url: "https://food.example",
			from: null as string | null,
			code: null,
			settings: null,
		};
		const hosting = {
			version: 1 as const,
			provider: "railway" as const,
			project: "p",
			environment: "e",
			database: "d",
			region: null,
			apps: { food: { ...app, live: false } },
		};
		writeHosting(hosting, copy.root);
		assert.equal(onlineAddress("food", copy.root), null);
		refuseIfMovingElsewhere("food", copy.root);
		app.from = thisComputer(copy.root);
		writeHosting(
			{ ...hosting, apps: { food: { ...app, live: false } } },
			copy.root,
		);
		refuseIfMovingElsewhere("food", copy.root);
		app.from = "another";
		writeHosting(
			{ ...hosting, apps: { food: { ...app, live: false } } },
			copy.root,
		);
		assert.throws(
			() => refuseIfMovingElsewhere("food", copy.root),
			/another computer/,
		);
		writeHosting(
			{ ...hosting, apps: { food: { ...app, live: true } } },
			copy.root,
		);
		assert.equal(onlineAddress("food", copy.root), "https://food.example");
		assert.equal(onlineAddress("money", copy.root), null);
		copy.write("profile/hosting.json", "{");
		assert.throws(() => readHosting(copy.root), /cannot be read/);
	} finally {
		copy.remove();
	}
});

test("the region is near the person, or left to the host", () => {
	assert.equal(regionNear("Europe/Paris"), "europe-west4-drams3a");
	assert.equal(regionNear("America/Toronto"), "us-east4-eqdc4a");
	assert.equal(regionNear("Asia/Kolkata"), "asia-southeast1-eqsg3a");
	assert.equal(regionNear("America/Los_Angeles"), null);
	assert.equal(regionNear("UTC"), null);
});
