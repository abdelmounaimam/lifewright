import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import {
	githubName,
	guardAnyway,
	guardPush,
	installGuard,
	personalInPush,
	visibilityOf,
} from "./guard.ts";
import { neverPublic, PERSONAL } from "./personal.ts";
import { Refusal } from "./shell.ts";
import { testCopy } from "./test-copy.ts";

const NEW = "0".repeat(40);
const copy = testCopy();
after(copy.remove);
copy.write("README.md", "hello");
const clean = copy.commit();
copy.write("life/health/notes.md", "private");
const personal = copy.commit();
copy.git("rm", "-q", "-r", "life");
copy.write("README.md", "bye");
const removed = copy.commit();

const push = (local: string, remote = NEW) =>
	`refs/heads/main ${local} refs/heads/main ${remote}\n`;
const guard = (lines: string, as: "private" | "public" | "unknown") =>
	guardPush("somewhere", lines, copy.root, async () => as);

test("commits without personal files go anywhere", async () => {
	await guard(push(clean), "public");
	await guard("", "public");
});

test("personal files go to a private repository only", async () => {
	await guard(push(personal), "private");
	await assert.rejects(guard(push(personal), "public"), Refusal);
	await assert.rejects(guard(push(personal), "unknown"), Refusal);
});

test("every personal folder counts, and the tools that serve them do not", () => {
	const theirs = [...PERSONAL, "extensions"].map((f) => `${f}/x/client.ts`);
	assert.deepEqual(neverPublic([...theirs, "tools/clients/kit.ts"]), theirs);
	assert.ok(theirs.includes("clients/x/client.ts"));
});

test("the secrets and the data of a computer are private in any folder; the example of a file of keys is not", () => {
	const theirs = [
		".local/secrets.json",
		"apps/food/.data/food/base/1",
		"apps/food/.running/ab12/server/index.mjs",
		".env",
		"apps/food/.env.production",
		"apps/food/.ENV",
		"packages/x/.env.d/keys",
	];
	const fine = [
		".env.example",
		"apps/food/.env.example",
		"packages/platform/src/env.server.ts",
		"docs/the.local/x.md",
		"apps/food/src/environment.ts",
	];
	assert.deepEqual(neverPublic([...theirs, ...fine]), theirs);
});

test("the same files under another path: git subtree split does not hide them", async () => {
	const mine = testCopy();
	after(mine.remove);
	const push = (id: string) => `refs/heads/x ${id} refs/heads/x ${NEW}\n`;
	const start = "the first lines that come with the project, for everyone";
	mine.write("templates/life/about.md", start);
	mine.write("life/about.md", start);
	mine.write("life/empty.md", "");
	mine.commit();
	const fine = mine.git("subtree", "split", "--prefix", "life");
	assert.deepEqual(personalInPush(push(fine), mine.root), []);

	mine.write(
		"life/health/notes.md",
		"what the doctor said on that day, in full",
	);
	mine.commit();
	const split = mine.git("subtree", "split", "--prefix", "life");
	assert.deepEqual(personalInPush(push(split), mine.root), [
		"health/notes.md (it is life/health/notes.md)",
	]);
	await assert.rejects(
		guardPush("somewhere", push(split), mine.root, async () => "public"),
		/health\/notes\.md/,
	);
	// only what is new there is read
	const line = `refs/heads/x ${split} refs/heads/x ${split}\n`;
	assert.deepEqual(personalInPush(line, mine.root), []);
});

test("put in place by any command, and a setting that switches it off is said", () => {
	const mine = testCopy();
	after(mine.remove);
	assert.equal(guardAnyway(mine.root), null);
	assert.ok(existsSync(join(mine.root, ".git/hooks/pre-push")));
	// a setting of one worktree is stronger than the one of the copy
	mine.git("config", "extensions.worktreeConfig", "true");
	mine.git("config", "--worktree", "core.hooksPath", "elsewhere");
	assert.match(
		guardAnyway(mine.root) ?? "",
		/OFF: .*core\.hooksPath.*elsewhere/,
	);
	const bare = mkdtempSync(join(tmpdir(), "lifewright-none-"));
	after(() => rmSync(bare, { recursive: true }));
	assert.equal(guardAnyway(bare), null, "no git, nothing to guard");
});

test("a file removed since is still in the history that is pushed", async () => {
	assert.deepEqual(personalInPush(push(removed), copy.root), [
		"life/health/notes.md",
	]);
	await assert.rejects(guard(push(removed), "public"), Refusal);
});

test("only what the remote does not have counts; a deleted branch sends nothing", () => {
	assert.deepEqual(personalInPush(push(personal, personal), copy.root), []);
	assert.deepEqual(personalInPush(push(NEW, personal), copy.root), []);
	// a commit of the remote unknown here: everything is read
	const elsewhere = "1".repeat(40);
	assert.equal(personalInPush(push(personal, elsewhere), copy.root).length, 1);
});

test("commits that cannot be read stop the push", () => {
	assert.throws(() => personalInPush(push("2".repeat(40)), copy.root), Refusal);
});

test("the addresses of GitHub, and those that only look like it", () => {
	for (const url of [
		"https://github.com/sam/life.git",
		"https://token@github.com/sam/life",
		"git@github.com:sam/life.git",
		"ssh://git@github.com/sam/life",
		"https://github.com/sam/life.wiki.git",
	])
		assert.equal(githubName(url), "sam/life", url);
	for (const url of [
		"https://gitlab.com/sam/life",
		"https://notgithub.com/sam/life",
		"https://evil.example/github.com/sam/life",
		"https://gist.github.com/sam/abc123",
	])
		assert.equal(githubName(url), null, url);
});

test("another host is unknown until the person says it is private", async () => {
	const url = "https://git.example.com/sam/life";
	assert.equal(await visibilityOf(url, copy.root), "unknown");
	copy.git("config", "--add", "lifewright.private", url);
	assert.equal(await visibilityOf(url, copy.root), "private");
});

test("what is no commit is not trusted; case and replacements do not hide a file", () => {
	const blob = copy.git("rev-parse", `${personal}:life/health/notes.md`);
	const sent = (id: string, ref = "refs/tags/x") =>
		personalInPush(`${ref} ${id} ${ref} ${NEW}\n`, copy.root);
	assert.equal(sent(blob).length, 1);
	assert.equal(sent(copy.git("rev-parse", `${clean}^{tree}`)).length, 1);
	assert.equal(sent(clean, "refs/notes/commits").length, 1);
	assert.equal(sent(clean).length, 0);
	copy.git("tag", "-a", "v1", "-m", "one", personal);
	assert.equal(sent(copy.git("rev-parse", "v1")).length, 1);
	copy.git("replace", personal, clean);
	assert.equal(sent(personal).length, 1);
	copy.git("replace", "-d", personal);

	copy.write("Life/a.md", "x");
	copy.write("extensions/my_diary/b.ts", "x");
	assert.deepEqual(personalInPush(push(copy.commit(), removed), copy.root), [
		"extensions/my_diary/b.ts",
		"Life/a.md",
	]);
});

test("installed: git itself refuses, from any branch and any folder", () => {
	const mine = testCopy();
	const store = mkdtempSync(join(tmpdir(), "lifewright-remote-"));
	const elsewhere = `${mine.root}-worktree`;
	after(() => {
		mine.remove();
		for (const folder of [store, elsewhere])
			rmSync(folder, { recursive: true, force: true });
	});
	// a server that is not this computer, as far as git knows: "ssh" runs the command right here
	const ssh = join(store, "ssh.sh");
	writeFileSync(ssh, '#!/bin/sh\nfor last; do :; done\neval "$last"\n', {
		mode: 0o755,
	});
	const git = (cwd: string, ...args: string[]) =>
		spawnSync("git", args, {
			cwd,
			encoding: "utf8",
			env: {
				PATH: process.env.PATH,
				HOME: store,
				GIT_SSH: ssh,
				GIT_SSH_VARIANT: "simple",
			},
		});
	const bare = join(store, "life.git");
	const address = `ssh://git@server.test${bare}`;
	git(store, "init", "-q", "--bare", bare);
	const arrived = () => git(bare, "for-each-ref").stdout.trim();

	mine.write("life/me.md", "private");
	mine.commit();
	mine.git("config", "core.hooksPath", "somewhere/else");
	assert.equal(installGuard(mine.root), null);
	mine.git("checkout", "-q", "--orphan", "website");
	mine.git("rm", "-r", "-q", "-f", ".");
	mine.write("sub/index.html", "hello");
	mine.commit();
	mine.git("worktree", "add", "-q", "--detach", elsewhere, "website");

	for (const cwd of [mine.root, join(mine.root, "sub"), elsewhere]) {
		const run = git(cwd, "push", address, "main");
		assert.equal(run.status, 1);
		assert.match(run.stderr, /Push stopped.*life\/me\.md/s);
		assert.equal(arrived(), "");
	}
	assert.equal(git(mine.root, "push", address, "website").status, 0);
	assert.match(arrived(), /refs\/heads\/website$/);
	mine.git("config", "--add", "lifewright.private", address);
	assert.equal(git(mine.root, "push", address, "main").status, 0);
	assert.match(arrived(), /refs\/heads\/main/);
});

test("a hook of someone else is never overwritten", () => {
	const other = testCopy();
	after(other.remove);
	other.write(".git/hooks/pre-push", "#!/bin/sh\nexit 0\n");
	assert.match(installGuard(other.root) ?? "", /join the two by hand/);
});
