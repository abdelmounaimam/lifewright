// The pictures of an app, from a backup to a restore, with an app made of a few lines that keeps the promises
// of the real one (packages/app/tests/files-backup.test.ts holds the real one to them).

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import {
	chmodSync,
	existsSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, test } from "node:test";

import type { Profile } from "@lifewright/core/profile";
import type { Entry } from "@lifewright/core/registry";

import {
	backup,
	backupAndKeep,
	backupProblem,
	erasedSince,
	findBackup,
	restore,
	rowsOf,
	takeBackup,
} from "./backup.ts";
import { filesOf, lostInWords } from "./files.ts";
import { guardPush } from "./guard.ts";
import { keepBackups } from "./keep.ts";
import { handOver, takeAll } from "./move.ts";
import { Refusal } from "./shell.ts";
import { testCopy } from "./test-copy.ts";

const nameOf = (bytes: Uint8Array) =>
	createHash("sha256").update(bytes).digest("hex");
const picture = (size = 1000) => {
	const bytes = randomBytes(size);
	return { id: nameOf(bytes), bytes };
};

/** An app: its rows, its pictures, and what it was asked. */
function fakeApp() {
	const files = new Map<string, Buffer>();
	let named: string[] = [];
	let erased: string[] = [];
	const app = {
		files,
		asked: [] as string[],
		/** those that it cannot give now, for a passing reason */
		fails: new Set<string>(),
		/** how long some take, the first time they are asked for */
		slow: new Map<string, number>(),
		/** the line is cut after this many pictures */
		cutAfter: Infinity,
		keep(...all: { id: string; bytes: Buffer }[]) {
			for (const { id, bytes } of all) files.set(id, bytes);
			named.push(...all.map((p) => p.id));
		},
		forget(id: string) {
			files.delete(id);
			named = named.filter((n) => n !== id);
		},
		erase(id: string) {
			app.forget(id);
			erased.push(id);
		},
		lose() {
			erased = [];
			files.clear();
			named = [];
			app.fails.clear();
		},
		rows: () => {
			const some = named.length > 0;
			return [
				{
					format: 1,
					app: "clothes",
					at: new Date().toISOString(),
					tables: some ? { stored_files: ["owner", "id", "size"] } : {},
				},
				...named.map((id) => ({
					t: "stored_files",
					r: ["sam", id, String(files.get(id)?.length ?? 1000)],
				})),
				...erased.map((id) => ({ t: "erased_files", r: [id, "now"] })),
				{
					end: {
						...(some && { stored_files: named.length }),
						...(erased.length && { erased_files: erased.length }),
					},
				},
				"",
			]
				.map((l) => (l === "" ? "" : JSON.stringify(l)))
				.join("\n");
		},
		address: "",
		close: () => {},
	};
	const server = createServer(async (req, res) => {
		const parts: Buffer[] = [];
		for await (const part of req) parts.push(part as Buffer);
		const body = Buffer.concat(parts);
		const asked = new URL(req.url ?? "", "http://app").searchParams;
		const id = asked.get("file");
		app.asked.push(
			`${req.method} ${id ? "file" : asked.has("files") ? "files" : "rows"}`,
		);
		const refuse = (error: string) =>
			res.writeHead(422).end(JSON.stringify({ error }));
		if (id && app.cutAfter-- <= 0) return req.socket.destroy();
		const takes = app.slow.get(id ?? "") ?? 0;
		app.slow.delete(id ?? "");
		await new Promise((r) => setTimeout(r, takes));
		if (id && req.method === "PUT") {
			if (nameOf(body) !== id) return refuse("damaged");
			files.set(id, body);
			return res.end("{}");
		}
		if (id && app.fails.has(id)) return res.writeHead(500).end();
		if (id && !files.has(id))
			return res.writeHead(404).end(JSON.stringify({ error: "not here" }));
		if (id) return res.end(files.get(id));
		if (asked.has("files")) {
			const whole = [...files].filter(([name, b]) => nameOf(b) === name);
			return res.end(JSON.stringify({ files: whole.map(([name]) => name) }));
		}
		if (req.method === "GET") return res.end(app.rows());
		const names = [...filesOf(body.toString())];
		if (!names.every((n) => files.has(n))) return refuse("did not arrive");
		named = names;
		erased = [];
		return res.end("{}");
	});
	return new Promise<typeof app>((done) =>
		server.listen(0, "127.0.0.1", () => {
			app.address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
			app.close = () => server.close();
			done(app);
		}),
	);
}

let app: Awaited<ReturnType<typeof fakeApp>>;
let copy: ReturnType<typeof testCopy>;
const entry = { module: { id: "clothes", name: "Clothes" } } as Entry;
const nobody = {} as Profile;

before(async () => {
	app = await fakeApp();
});
after(() => app.close());
afterEach(() => copy.remove());
beforeEach(() => {
	copy = testCopy();
	app.lose();
	app.asked = [];
	app.cutAfter = Infinity;
	app.slow.clear();
	copy.git("config", "user.name", "Sam");
	copy.git("config", "user.email", "sam@example.com");
	copy.write(".gitignore", ".local/\n");
	copy.write(
		"profile/hosting.json",
		JSON.stringify({
			version: 1,
			provider: "railway",
			project: "p",
			environment: "e",
			database: "d",
			region: null,
			apps: Object.fromEntries(
				["clothes", "shoes"].map((id) => [
					id,
					{
						service: "s",
						url: app.address,
						live: true,
						from: null,
						code: null,
						settings: null,
					},
				]),
			),
		}),
	);
	copy.commit();
});

const folder = () => join(copy.root, "backups", "clothes.files");
const saved = () => (existsSync(folder()) ? readdirSync(folder()).sort() : []);
const save = (o = {}) => backup([entry], nobody, o, copy.root);
const bringBack = (from?: string, o = {}) =>
	restore(
		entry,
		nobody,
		findBackup("clothes", from, copy.root),
		from,
		copy.root,
		o,
	);
const ids = (...all: { id: string }[]) => all.map((p) => p.id).sort();
const count = (what: string) => app.asked.filter((a) => a === what).length;

test("each picture is saved once; one that the app does not hold any more leaves", async () => {
	const [one, two, three] = [picture(), picture(), picture()];
	app.keep(one, two);
	assert.equal((await save())[0].files, 2);
	assert.deepEqual(saved(), ids(one, two));
	assert.deepEqual(readFileSync(join(folder(), one.id)), one.bytes);

	app.keep(three);
	app.forget(one.id);
	app.asked = [];
	await save();
	assert.equal(count("GET file"), 1, "only the new one is asked for");
	assert.deepEqual(saved(), ids(two, three));

	// the backup before is whole too, for a copy that is not in git
	await bringBack(".local/last-backups/clothes.ndjson");
	assert.deepEqual(app.files.get(one.id), one.bytes);
	assert.deepEqual([...filesOf(app.rows())].sort(), ids(one, two));

	app.lose();
	await assert.rejects(save(), /--anyway/);
	assert.deepEqual(saved(), ids(two, three), "an accident takes nothing along");
	await save({ anyway: true });
	assert.equal(existsSync(folder()), false);
});

test("one that was erased stays nowhere on this computer, and what is kept aside still comes back", async () => {
	const [me, other] = [picture(), picture()];
	app.keep(me, other);
	await save();
	const { kept } = await bringBack(); // sets aside what the app held
	const draft = `.local/moving/clothes.files/${me.id}.12.new`;
	copy.write(draft, "half of it");
	app.erase(me.id);
	await save();
	const left = readdirSync(copy.root, { recursive: true, encoding: "utf8" });
	assert.deepEqual(
		left.filter((f) => f.includes(me.id)),
		[],
	);
	for (const file of [kept, ".local/last-backups/clothes.ndjson"]) {
		await bringBack(file);
		assert.deepEqual([...filesOf(app.rows())], ids(other));
		assert.equal(
			rowsOf(readFileSync(join(copy.root, file), "utf8")),
			1,
			"it says how many it has",
		);
	}
	// the only ones, erased on purpose: nobody is asked
	await save();
	app.erase(other.id);
	await save();
	assert.equal(existsSync(folder()), false);
});

test("a picture that the app has lost or damaged stops neither its rows nor the next app, and is said", async () => {
	const [good, lost, damaged] = [picture(), picture(), picture()];
	app.keep(good);
	await save();
	app.keep(lost, damaged);
	app.files.delete(lost.id);
	app.files.set(damaged.id, randomBytes(1000));
	const other = { module: { id: "shoes", name: "Shoes" } } as Entry;
	const [clothes, shoes] = await backup([entry, other], nobody, {}, copy.root);
	assert.deepEqual([...clothes.missing].sort(), ids(lost, damaged));
	assert.equal(clothes.files, 1);
	assert.equal(shoes.missing.size, 2);
	assert.match(
		lostInWords("clothes", clothes.missing, copy.root),
		/2 pictures .* are lost.*person/,
	);
	assert.deepEqual(saved(), ids(good));
	// it is said each time, and what was saved comes back
	assert.equal((await save())[0].missing.size, 2);
	const { missing } = await bringBack();
	assert.deepEqual([...missing].sort(), ids(lost, damaged));
	assert.deepEqual([...filesOf(app.rows())], ids(good));
	// nor do they keep the app from going somewhere else
	app.keep(lost);
	app.files.delete(lost.id);
	const taken = await takeAll("clothes", app.address, copy.root);
	assert.deepEqual([...taken.missing], ids(lost));
	assert.deepEqual([...filesOf(taken.mine)], ids(good));
});

test("one that nobody has whole keeps nothing else away, once the person said so", async () => {
	const [good, gone] = [picture(), picture()];
	app.keep(good, gone);
	await save();
	assert.equal(backupProblem("clothes", copy.root), null);
	rmSync(join(folder(), gone.id));
	app.lose();
	const words =
		/1 of the 2 pictures in the backup of clothes is lost[^]*Nothing was changed[^]*git fetch[^]*ask\. Only after their yes: pnpm lw restore clothes --yes --without-lost/;
	await assert.rejects(bringBack(), words);
	assert.equal(count("POST rows"), 0);
	assert.match(
		backupProblem("clothes", copy.root) ?? "",
		/1 of its 2 pictures is lost.*ask.*pnpm lw start clothes --without-lost/,
	);
	const { lost } = await bringBack(undefined, { withoutLost: true });
	assert.deepEqual([...lost], ids(gone));
	assert.deepEqual([...filesOf(app.rows())], ids(good));
	assert.deepEqual(app.files.get(good.id), good.bytes);
	await save();
	assert.equal(backupProblem("clothes", copy.root), null);
});

test("damaged in the app and in the backup: what is left is set aside, and said; an erase takes it too", async () => {
	const it = picture();
	app.keep(it);
	await save();
	const [here, there] = [randomBytes(1000), randomBytes(900)];
	writeFileSync(join(folder(), it.id), here);
	app.files.set(it.id, there);
	const [{ missing }] = await save({ anyway: true });
	assert.deepEqual([...missing], ids(it));
	const aside = join(copy.root, ".local/damaged/clothes.files");
	assert.match(
		lostInWords("clothes", missing, copy.root),
		/What is left of it is kept in \.local\/damaged\/clothes\.files/,
	);
	assert.deepEqual(
		readdirSync(aside)
			.map((f) => readFileSync(join(aside, f)).length)
			.sort((a, b) => a - b),
		[900, 1000],
	);
	await save();
	assert.equal(readdirSync(aside).length, 2, "once each");
	app.erase(it.id);
	await save();
	assert.deepEqual(readdirSync(aside), []);
});

test("a backup file that is empty, cut or in a conflict is said, and --anyway writes another", async () => {
	const it = picture();
	app.keep(it);
	await save();
	const file = join(copy.root, "backups/clothes.ndjson");
	const whole = readFileSync(file, "utf8");
	const [first, ...rest] = whole.split("\n");
	for (const [text, why] of [
		["", /it is empty/],
		[
			`<<<<<<< ours\n${whole}=======\n${whole}>>>>>>> theirs\n`,
			/marks of a git conflict/,
		],
		[`${first}\n<<<<<<< ours\n${rest.join("\n")}`, /marks of a git conflict/],
		[whole.slice(0, -20), /cut or changed/],
	] as const) {
		writeFileSync(file, text);
		for (const command of [save, bringBack])
			await assert.rejects(
				async () => command(),
				(e) => e instanceof Refusal && why.test(e.message),
			);
		assert.match(backupProblem("clothes", copy.root) ?? "", why);
		assert.equal((await save({ anyway: true }))[0].files, 1);
		assert.deepEqual(saved(), ids(it));
		assert.equal((await save())[0].files, 1);
	}
	copy.write("elsewhere.ndjson", whole.slice(0, -20));
	assert.throws(
		() => findBackup("clothes", "elsewhere.ndjson", copy.root),
		/not a whole backup/,
	);
});

test("an older backup says whose erased photos it brings back", async () => {
	const [me, other] = [picture(), picture()];
	app.keep(me, other);
	await save();
	const old = findBackup("clothes", undefined, copy.root);
	copy.write("old.ndjson", old);
	copy.write(`old.files/${me.id}`, "");
	writeFileSync(join(copy.root, "old.files", me.id), me.bytes);
	assert.equal(erasedSince("clothes", old, copy.root).size, 0);
	app.erase(me.id);
	// the app knows it before a backup does
	assert.deepEqual(
		[...erasedSince("clothes", old, copy.root, app.rows())],
		[["sam", 1]],
	);
	await save();
	assert.deepEqual([...erasedSince("clothes", old, copy.root)], [["sam", 1]]);
	const { erased } = await bringBack("old.ndjson");
	assert.deepEqual([...erased], [["sam", 1]]);
	assert.ok(app.files.has(me.id));
});

test("a copy that was damaged on the disk never replaces the good one", async () => {
	const [one, two] = [picture(), picture()];
	app.keep(one, two);
	await save();
	keepBackups(copy.root);
	const day = copy.git("rev-parse", "HEAD");
	const damage = () => {
		for (const { id } of [one, two])
			writeFileSync(join(folder(), id), Buffer.alloc(1000));
	};
	const isGood = () => {
		for (const { id, bytes } of [one, two])
			assert.deepEqual(readFileSync(join(folder(), id)), bytes);
	};
	damage();
	// one from the app, the other from git
	app.files.delete(two.id);
	assert.equal((await save())[0].missing.size, 0);
	isGood();
	assert.equal(keepBackups(copy.root), "here");
	assert.equal(
		copy.git("diff", "--stat", day, "--", "backups/clothes.files"),
		"",
	);

	// damaged in the last commit too: the day before has it
	damage();
	copy.commit();
	app.lose();
	await bringBack();
	assert.deepEqual(app.files.get(one.id), one.bytes);
	await save();
	isGood();
});

test("what is set aside before a restore is whole, or the restore waits", async () => {
	const [then, now] = [picture(), picture()];
	app.keep(then);
	await save();
	app.keep(now);
	app.fails.add(now.id);
	await assert.rejects(bringBack(), /it answered 500/);
	assert.deepEqual([...filesOf(app.rows())].sort(), ids(then, now));
	app.fails.clear();
	const { kept, missing } = await bringBack();
	assert.equal(missing.size, 0);
	app.lose();
	await bringBack(kept);
	assert.deepEqual(app.files.get(now.id), now.bytes);
});

test("one command at a time, until the backup is in git", async () => {
	const run = () => backupAndKeep([entry], nobody, {}, copy.root);
	const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
	const [one, two, three] = [picture(), picture(), picture()];
	app.keep(one);
	app.slow.set(one.id, 200);
	const first = run();
	await wait(50);
	// the second would have its pictures tidied away by the first, which never saw them
	app.keep(two, three);
	app.slow.set(three.id, 300);
	const second = run();
	assert.equal((await first).kept, "here");
	assert.equal((await second).kept, "here");
	assert.deepEqual(saved(), ids(one, two, three));
	const there = copy.git(
		"ls-tree",
		"--name-only",
		"HEAD:backups/clothes.files",
	);
	assert.deepEqual(there.split("\n").sort(), saved());

	// a restore waits for it too
	const text = findBackup("clothes", undefined, copy.root);
	const four = picture();
	app.keep(four);
	app.slow.set(four.id, 200);
	const third = run();
	await wait(50);
	const back = restore(entry, nobody, text, undefined, copy.root);
	assert.equal((await third).saved[0].files, 4);
	assert.equal((await back).before, 4);
});

test("nearly all the pictures gone is an accident, even when there were few", async () => {
	const all = Array.from({ length: 19 }, () => picture());
	app.keep(...all);
	await save();
	for (const { id } of all.slice(1)) app.forget(id);
	await assert.rejects(save(), /holds 1 .*has 19.*--anyway/);
	assert.equal(saved().length, 19);
	app.lose();
	app.keep(...all.slice(0, 5));
	await save({ anyway: true });
	for (const { id } of all.slice(1, 4)) app.forget(id);
	assert.equal((await save())[0].files, 2, "a few are a person's choice");
});

test("a git that is broken or absent is never nothing new", async () => {
	app.keep(picture());
	await save();
	assert.equal(keepBackups(copy.root), "here");
	assert.equal(keepBackups(copy.root), "nothing");
	const index = join(copy.root, ".git", "index");
	const good = readFileSync(index);
	writeFileSync(index, "broken");
	assert.throws(() => keepBackups(copy.root), /git does not answer.*doctor/);
	writeFileSync(index, good);
	assert.equal(keepBackups(copy.root), "nothing");
	rmSync(join(copy.root, ".git"), { recursive: true });
	assert.throws(() => keepBackups(copy.root), Refusal);

	// inside something else that is in git: their photos do not go there
	const outside = testCopy();
	try {
		outside.write("lifewright/backups/clothes.ndjson", "rows");
		assert.throws(
			() => keepBackups(join(outside.root, "lifewright")),
			/no git of its own/,
		);
	} finally {
		outside.remove();
	}
});

test("a restore that is cut goes on from there, and never leaves half of it", async () => {
	const all = Array.from({ length: 6 }, () => picture());
	app.keep(...all);
	await save();
	app.lose();
	app.cutAfter = 4;
	await assert.rejects(bringBack(), /does not answer/);
	assert.equal(app.files.size, 4);
	assert.equal(filesOf(app.rows()).size, 0, "the app names none of them yet");
	app.cutAfter = Infinity;
	app.asked = [];
	await bringBack();
	assert.equal(count("PUT file"), 2, "the others were there");
	assert.equal(filesOf(app.rows()).size, 6);
	assert.equal(
		existsSync(join(copy.root, ".local/moving/clothes.files")),
		false,
	);

	// a disk that lost a bit
	app.lose();
	writeFileSync(join(folder(), all[0].id), randomBytes(1000));
	await assert.rejects(bringBack(), /1 of the 6 pictures .* lost[^]*git fetch/);
	assert.equal(filesOf(app.rows()).size, 0);
});

test("any day comes back with its pictures, from git", async () => {
	const [then, now] = [picture(), picture()];
	app.keep(then);
	await save();
	assert.equal(keepBackups(copy.root), "here");
	const day = copy.git("rev-parse", "HEAD");
	app.lose();
	app.keep(now);
	await save();
	keepBackups(copy.root);
	rmSync(join(copy.root, ".local/last-backups"), { recursive: true });
	assert.deepEqual(saved(), ids(now));

	const { kept } = await bringBack(day);
	assert.deepEqual([...filesOf(app.rows())], ids(then));
	assert.deepEqual(app.files.get(then.id), then.bytes);
	app.files.clear(); // a broken app: it names what it does not have
	await bringBack(kept);
	assert.deepEqual(app.files.get(now.id), now.bytes, "and what it held before");

	// lost from the folder: git has it
	rmSync(folder(), { recursive: true });
	app.lose();
	await bringBack();
	assert.deepEqual(app.files.get(now.id), now.bytes);
});

test("from one place to another: what left is what arrived", async () => {
	const there = await fakeApp();
	try {
		app.keep(picture(), picture());
		const { mine } = await takeAll("clothes", app.address, copy.root);
		there.cutAfter = 1;
		const move = () => handOver(entry, mine, there.address, copy.root);
		await assert.rejects(move(), /does not answer/);
		there.cutAfter = Infinity;
		await move();
		assert.deepEqual(there.files, app.files);
		const text = await takeBackup("clothes", there.address, copy.root);
		assert.deepEqual(filesOf(text), filesOf(mine));
	} finally {
		there.close();
	}
});

test("many are kept and sent in lots, and never to a public place", async () => {
	const far = testCopy();
	try {
		const all = Array.from({ length: 7 }, () => picture(40_000));
		app.keep(...all);
		await save();
		copy.write("life/diary.md", "not finished");
		copy.git("add", "-A", "life");
		copy.git("remote", "add", "origin", join(far.root, ".git"));
		copy.git("checkout", "-q", "-b", "mine");
		const pushes = join(copy.root, ".local", "pushes");
		copy.write(".git/hooks/pre-push", `#!/bin/sh\ncat >> "${pushes}"\n`);
		copy.git("config", "core.hooksPath", ".git/hooks");
		chmodSync(join(copy.root, ".git/hooks/pre-push"), 0o755);

		// the line is cut, then it is back: nothing new, and it is sent
		const refuses = ".git/hooks/pre-receive";
		far.write(refuses, "#!/bin/sh\nexit 1\n");
		chmodSync(join(far.root, refuses), 0o755);
		assert.equal(keepBackups(copy.root, 100_000), "here");
		rmSync(join(far.root, refuses));
		assert.equal(keepBackups(copy.root, 100_000), "sent");
		assert.equal(keepBackups(copy.root, 100_000), "nothing");
		assert.equal(far.git("rev-parse", "mine"), copy.git("rev-parse", "HEAD"));
		const lots = copy
			.git("log", "--format=%s", "HEAD")
			.split("\n")
			.filter((s) => s === "Pictures of the apps");
		assert.equal(lots.length, 3, "two in each, the last with the rows");
		assert.ok(readFileSync(pushes, "utf8").trim().split("\n").length > 1);
		const sent = far.git("ls-tree", "-r", "--name-only", "mine");
		assert.equal(sent.split("clothes.files/").length, 8);
		assert.ok(!sent.includes("diary"), "nor what the person was doing");

		const head = copy.git("rev-parse", "HEAD");
		await assert.rejects(
			guardPush(
				"https://github.com/someone/public",
				`refs/heads/mine ${head} refs/heads/mine ${"0".repeat(40)}\n`,
				copy.root,
				async () => "public",
			),
			/clothes\.files/,
		);
	} finally {
		far.remove();
	}
});
