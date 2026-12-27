// An app that starts on a computer where its data is not yet, with a built app of a few lines: it keeps its
// rows and its pictures in its folder, as the real one does.

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import type { Profile } from "@lifewright/core/profile";
import type { Entry } from "@lifewright/core/registry";

import { backup, startHere } from "./backup.ts";
import {
	anyPort,
	folderOf,
	runningApp,
	runningApps,
	sourcesOf,
	stopApp,
} from "./run.ts";
import { testCopy } from "./test-copy.ts";

const APP = `
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
const files = join(process.env.DATA_DIR, "files");
const rows = join(process.env.DATA_DIR, "rows");
mkdirSync(files, { recursive: true });
const none = '{"at":"2026-01-01T00:00:00Z","tables":{}}\\n{"end":{}}\\n';
createServer(async (req, res) => {
	const parts = [];
	for await (const part of req) parts.push(part);
	const body = Buffer.concat(parts);
	const asked = new URL(req.url, "http://app").searchParams;
	const id = asked.get("file");
	if (id && req.method === "PUT") writeFileSync(join(files, id), body);
	else if (id) return existsSync(join(files, id)) ? res.end(readFileSync(join(files, id))) : res.writeHead(404).end('{"error":"no"}');
	else if (asked.has("files")) return res.end(JSON.stringify({ files: readdirSync(files) }));
	else if (req.method === "POST") writeFileSync(rows, body);
	else if (req.url.startsWith("/api/backup")) return res.end(existsSync(rows) ? readFileSync(rows) : none);
	res.end("{}");
}).listen(Number(process.env.PORT), process.env.HOST);
`;

const profile = {
	version: 1,
	owner: "sam",
	people: { sam: { name: "Sam" } },
	modules: ["hats", "shoes"],
} as unknown as Profile;

const picture = () => {
	const bytes = randomBytes(1000);
	return { id: createHash("sha256").update(bytes).digest("hex"), bytes };
};
/** A backup that names these pictures. */
const naming = (...ids: string[]) =>
	[
		{
			at: "2026-02-03T00:00:00Z",
			tables: { stored_files: ["owner", "id", "size"] },
		},
		...ids.map((id) => ({ t: "stored_files", r: ["sam", id, "1000"] })),
		{ end: { stored_files: ids.length } },
	]
		.map((line) => `${JSON.stringify(line)}\n`)
		.join("");

let copy: ReturnType<typeof testCopy>;
let apps: Record<"hats" | "shoes", Entry>;

/** An app that is built already. */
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
	copy.write(".gitignore", ".local/\n.data/\n.running/\n");
	apps = { hats: await built("hats"), shoes: await built("shoes") };
	copy.commit();
});
afterEach(async () => {
	for (const id of runningApps(copy.root)) await stopApp(id, copy.root);
	copy.remove();
});

/** What the app of hats holds. */
const held = () =>
	readFileSync(join(folderOf("hats", copy.root), "rows"), "utf8");
const pictures = () =>
	readdirSync(join(folderOf("hats", copy.root), "files")).sort();

test("a new computer: a picture that nobody has whole is said, and keeps away nothing but itself", async () => {
	const [good, gone] = [picture(), picture()];
	const text = naming(good.id, gone.id);
	copy.write("backups/hats.ndjson", text);
	mkdirSync(join(copy.root, "backups/hats.files"));
	writeFileSync(join(copy.root, "backups/hats.files", good.id), good.bytes);
	writeFileSync(join(copy.root, "backups/hats.files", gone.id), "damaged");

	await assert.rejects(
		startHere(apps.hats, profile, copy.root),
		/It is not started[^]*1 of the 2 pictures in the backup of hats is lost[^]*ask\. Only after their yes: pnpm lw start hats --without-lost/,
	);
	assert.equal(runningApp("hats", copy.root), null);

	// a backup of every app is not stopped by it, and writes nothing over it
	const [hats, shoes] = await backup(
		[apps.hats, apps.shoes],
		profile,
		{},
		copy.root,
	);
	assert.equal(hats.waits, true);
	assert.deepEqual([...hats.missing], [gone.id]);
	assert.equal(
		readFileSync(join(copy.root, "backups/hats.ndjson"), "utf8"),
		text,
	);
	assert.equal(shoes.waits, undefined);
	assert.ok(existsSync(join(copy.root, "backups/shoes.ndjson")));

	const { back, lost } = await startHere(apps.hats, profile, copy.root, {
		withoutLost: true,
	});
	assert.ok(back);
	assert.deepEqual([...lost], [gone.id]);
	assert.deepEqual(pictures(), [good.id]);
	assert.ok(held().includes(good.id) && !held().includes(gone.id));
	const aside = join(copy.root, ".local/damaged/hats.files");
	assert.deepEqual(
		readdirSync(aside).map((f) => readFileSync(join(aside, f), "utf8")),
		["damaged"],
	);
	const [now] = await backup([apps.hats], profile, {}, copy.root);
	assert.deepEqual([now.files, now.missing.size, now.waits], [1, 0, undefined]);
});

test("a start that was cut brings the backup back, and keeps what was written meanwhile", async () => {
	const [saved, since] = [picture(), picture()];
	copy.write("backups/hats.ndjson", naming(saved.id));
	mkdirSync(join(copy.root, "backups/hats.files"));
	writeFileSync(join(copy.root, "backups/hats.files", saved.id), saved.bytes);
	// it was open, and empty, when the command was cut
	copy.write(".data/hats.empty", "");
	copy.write(".data/hats/rows", naming(since.id));
	mkdirSync(join(copy.root, ".data/hats/files"));
	writeFileSync(join(copy.root, ".data/hats/files", since.id), since.bytes);

	assert.ok((await startHere(apps.hats, profile, copy.root)).back);
	assert.ok(held().includes(saved.id));
	const aside = join(copy.root, ".local/before-restore");
	const kept = readdirSync(aside).find((f) => f.endsWith(".ndjson")) ?? "";
	assert.ok(readFileSync(join(aside, kept), "utf8").includes(since.id));
	assert.ok(existsSync(join(aside, "hats.files", since.id)));
	assert.equal(existsSync(join(copy.root, ".data/hats.empty")), false);
	rmSync(join(copy.root, "backups"), { recursive: true });
	assert.equal((await startHere(apps.hats, profile, copy.root)).already, true);
});
