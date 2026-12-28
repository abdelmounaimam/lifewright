// A new code, with apps of a few lines that say which code they were started with.

import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import type { Profile } from "@lifewright/core/profile";
import type { Entry } from "@lifewright/core/registry";

import { renew, sayBehind } from "./new-code.ts";
import {
	addressOf,
	anyPort,
	portOf,
	runningApps,
	settingsOf,
	sourcesOf,
	startApp,
	stopApp,
} from "./run.ts";
import {
	adoptSecrets,
	renewCode,
	secretsFor,
	secretsGiven,
} from "./secrets.ts";
import { testCopy } from "./test-copy.ts";

const APP = `
import { existsSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
mkdirSync(process.env.DATA_DIR, { recursive: true });
if (existsSync(process.env.DATA_DIR + "/broken")) { console.log("the disk is full"); process.exit(1); }
createServer((req, res) => res.end(process.env.ACCESS_CODES)).listen(Number(process.env.PORT), process.env.HOST);
`;

const profile = {
	version: 1,
	owner: "sam",
	people: {
		sam: { name: "Sam", modules: {} },
		kim: { name: "Kim", modules: {} },
	},
	modules: ["hats", "shoes", "coats"],
} as unknown as Profile;

let copy: ReturnType<typeof testCopy>;
let entries: Entry[];

async function built(id: string): Promise<Entry> {
	const path = `apps/${id}`;
	const entry = {
		path,
		module: { id, name: id, needs: [], app: { port: await anyPort() } },
	} as unknown as Entry;
	copy.write(`${path}/module.json`, "{}");
	const folder = join(path, ".running", sourcesOf(entry, copy.root));
	copy.write(join(folder, "server", "index.mjs"), APP);
	return entry;
}

beforeEach(async () => {
	copy = testCopy();
	copy.write("pnpm-lock.yaml", "");
	copy.write("packages/a", "");
	entries = [await built("hats"), await built("shoes"), await built("coats")];
	const online = { service: "s", url: "https://coats.example", live: true };
	copy.write(
		"profile/hosting.json",
		JSON.stringify({
			version: 1,
			provider: "railway",
			project: "p",
			environment: "e",
			database: "d",
			region: null,
			apps: { coats: { ...online, from: null, code: "c", settings: null } },
		}),
	);
});
afterEach(async () => {
	for (const id of runningApps(copy.root)) await stopApp(id, copy.root);
	copy.remove();
});

const secrets = () => secretsFor(["sam", "kim"], [], copy.root);
const codesIn = async (entry: Entry) =>
	(await fetch(addressOf(portOf(entry, copy.root) ?? 0))).text();
async function said(who?: string) {
	let text = "";
	await renew(
		who,
		profile,
		{ entries, problems: [] },
		(line) => (text += `${line}\n`),
		copy.root,
	);
	return text;
}

test("a lost phone: another code, here at once, and what is online is named and not touched", async () => {
	const [hats, shoes] = entries;
	const before = secrets().codes;
	await startApp(hats, profile, copy.root);
	const text = await said("SAM");
	const { codes } = secrets();
	assert.notEqual(codes.sam, before.sam);
	assert.equal(codes.kim, before.kim);
	assert.ok(text.includes(`Sam: ${codes.sam}`));
	assert.ok(!text.includes(before.sam));
	assert.match(text, /hats: closed to every device, and started again/);
	assert.match(text, /STILL OPEN on the internet[^]*pnpm lw deploy coats\./);
	assert.match(text, /pnpm lw connect <id>/);
	assert.ok((await codesIn(hats)).includes(codes.sam));
	assert.deepEqual(runningApps(copy.root), ["hats"], "shoes stays stopped");
	assert.match(
		settingsOf(shoes, profile, copy.root).ACCESS_RENEWED,
		/^sam:\d+$/,
	);
	assert.equal(
		secretsFor([], ["hats"], copy.root).backups.hats,
		settingsOf(hats, profile, copy.root).BACKUP_TOKEN,
	);
	await assert.rejects(said("lee"), /Nobody[^]*"lee"[^]*sam, kim/);
});

test("an app that does not start again is closed, never left open with the code of before", async () => {
	const [hats] = entries;
	await startApp(hats, profile, copy.root);
	copy.write(".data/hats/broken", "");
	try {
		assert.match(await said(), /hats: [^]*STOPPED[^]*the disk is full/);
		assert.equal(process.exitCode, 1);
	} finally {
		process.exitCode = 0;
	}
	assert.deepEqual(runningApps(copy.root), []);
});

test("what waits online is said until it is sent, and its code of before never comes back here", () => {
	const { root } = copy;
	const old = secrets().codes.sam;
	assert.equal(settingsOf(entries[0], profile, root).ACCESS_RENEWED, undefined);
	const code = renewCode("sam", ["coats"], root);
	const behind = () => {
		let text = "";
		sayBehind((line) => (text += line), root);
		return text;
	};
	assert.match(behind(), /coats/);
	// another computer changed a setting of the app since, with the code it knew
	adoptSecrets("coats", { ACCESS_CODES: `sam:${old},kim:theirs` }, "2", root);
	assert.equal(secrets().codes.sam, code);
	assert.equal(secrets().codes.kim, "theirs");
	assert.match(behind(), /coats/);
	secretsGiven("coats", "3", root);
	assert.equal(behind(), "");
	// a later one, made on another computer
	const later = `sam:${Date.now() + 1000}`;
	adoptSecrets(
		"coats",
		{ ACCESS_CODES: "sam:later", ACCESS_RENEWED: later },
		"4",
		root,
	);
	assert.equal(secrets().codes.sam, "later");
	assert.equal(settingsOf(entries[0], profile, root).ACCESS_RENEWED, later);
	assert.equal(behind(), "");
});
