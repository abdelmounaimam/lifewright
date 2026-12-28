import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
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
import { findProgram, Refusal } from "./shell.ts";
import { testCopy } from "./test-copy.ts";

const NEW = "0".repeat(40);
// the settings of whoever runs the tests are not read
const settings = mkdtempSync(join(tmpdir(), "lifewright-git-"));
process.env.GIT_CONFIG_GLOBAL = join(settings, "config");
process.env.GIT_CONFIG_SYSTEM = join(settings, "none");
writeFileSync(process.env.GIT_CONFIG_GLOBAL, "");
after(() => rmSync(settings, { recursive: true }));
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
	mine.commit();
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

test("a copy of a file of the project is not private, and a note copied out of a personal folder is", () => {
	const mine = testCopy();
	after(mine.remove);
	const licence =
		"Permission is granted to anyone, free of charge, to use this";
	const note = "what the doctor said on that day, in full and in order";
	mine.write("LICENSE", licence);
	mine.commit();
	const pushOf = (branch: string) => {
		const id = mine.git("rev-parse", branch);
		return personalInPush(
			`refs/heads/x ${id} refs/heads/x ${NEW}\n`,
			mine.root,
		);
	};
	mine.git("checkout", "-q", "-b", "code");
	mine.write("apps/a.ts", "export const a = 1;");
	mine.commit();
	mine.git("checkout", "-q", "main");
	mine.write("knowledge/plants/LICENSE", licence);
	mine.write("life/note.md", note);
	mine.commit();
	assert.deepEqual(pushOf("code"), []);

	mine.git("checkout", "-q", "code");
	mine.write("docs/note.md", note);
	mine.commit();
	assert.deepEqual(pushOf("code"), ["docs/note.md (it is life/note.md)"]);
	// both at once, or moved to a personal folder because it is private: private too
	mine.git("checkout", "-q", "main");
	const [both, moved] = [`${note}, twice`, `${note}, moved`];
	mine.write("docs/both.md", both);
	mine.write("life/both.md", both);
	mine.write("docs/moved.md", moved);
	mine.commit();
	mine.git("branch", "leak");
	mine.git("mv", "docs/moved.md", "life/moved.md");
	mine.commit();
	mine.git("checkout", "-q", "--orphan", "alone");
	mine.git("rm", "-r", "-q", "-f", ".");
	mine.write("both.md", both);
	mine.write("moved.md", moved);
	mine.commit();
	assert.equal(pushOf("alone").length, 2);
});

/** A copy whose hooks leave a line in a file when they run. */
function withHooks(folder: (root: string) => string) {
	const mine = testCopy();
	after(mine.remove);
	const said = join(mine.root, ".git", "said");
	const hooks = folder(mine.root);
	mkdirSync(hooks, { recursive: true });
	const own = (name: string, body = "") =>
		writeFileSync(
			join(hooks, name),
			`#!/bin/sh\necho "${name} $*" >> '${said}'\n${body}`,
			{ mode: 0o755 },
		);
	const bare = mkdtempSync(join(tmpdir(), "lifewright-remote-"));
	after(() => rmSync(bare, { recursive: true }));
	const ssh = join(bare, "ssh.sh");
	writeFileSync(ssh, '#!/bin/sh\nfor last; do :; done\neval "$last"\n', {
		mode: 0o755,
	});
	mine.git("init", "-q", "--bare", join(bare, "x.git"));
	const git = (args: string[], env = {}) =>
		spawnSync(
			"git",
			["-c", "user.name=Sam", "-c", "user.email=sam@example.com", ...args],
			{
				cwd: mine.root,
				encoding: "utf8",
				env: {
					PATH: process.env.PATH,
					GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
					GIT_CONFIG_SYSTEM: process.env.GIT_CONFIG_SYSTEM,
					GIT_SSH: ssh,
					GIT_SSH_VARIANT: "simple",
					...env,
				},
			},
		);
	return {
		mine,
		own,
		git,
		push: (branch: string, env = {}) =>
			git(["push", `ssh://git@server.test${bare}/x.git`, branch], env),
		commit: (message: string) => {
			mine.git("add", "-A");
			return git(["commit", "-q", "-m", message]).status;
		},
		said: () => (existsSync(said) ? readFileSync(said, "utf8") : ""),
	};
}

test("hooks for the whole computer go on, the guard is on, and their setting is not touched", () => {
	const theirs = join(settings, "their hooks");
	const global = process.env.GIT_CONFIG_GLOBAL ?? "";
	writeFileSync(global, `[core]\n\thooksPath = ${theirs}\n`);
	after(() => writeFileSync(global, ""));
	const { mine, own, push, commit, said } = withHooks(() => theirs);
	own("pre-commit");
	own("commit-msg", 'grep -q wip "$1" && exit 1\nexit 0\n');
	own("pre-push", `cat >> '${join(mine.root, ".git", "said")}'\n`);
	// as a version that did not chain left it
	mine.git("config", "core.hooksPath", join(mine.root, ".git", "hooks"));
	for (let i = 0; i < 2; i++) assert.equal(installGuard(mine.root), null);

	mine.write("index.html", "hello");
	assert.equal(commit("one"), 0);
	assert.match(said(), /pre-commit \ncommit-msg /);
	mine.write("index.html", "bye");
	assert.notEqual(commit("wip"), 0, "what theirs refuses is refused");
	assert.equal(commit("two"), 0);
	assert.equal(push("main").status, 0);
	assert.match(said(), /pre-push ssh:.*\nrefs\/heads\/main /);
	mine.write("life/me.md", "private");
	commit("three");
	const refused = push("main");
	assert.equal(refused.status, 1);
	assert.match(refused.stderr, /Push stopped[^]*life\/me\.md/);
	assert.match(readFileSync(global, "utf8"), /their hooks/);

	// they stop using them: this copy goes back to its own
	writeFileSync(global, "");
	assert.equal(installGuard(mine.root), null);
	assert.throws(() => mine.git("config", "--local", "core.hooksPath"));
	assert.equal(push("main").status, 1);
});

test("a pre-push that was there runs after the guard, and its file is not touched", () => {
	const { mine, own, push, said } = withHooks((r) => join(r, ".git", "hooks"));
	own("pre-push");
	own("pre-commit");
	const file = join(mine.root, ".git/hooks/pre-push");
	const before = readFileSync(file, "utf8");
	assert.equal(installGuard(mine.root), null);
	mine.write("a", "a");
	mine.commit();
	assert.match(said(), /^pre-commit/);
	assert.equal(push("main").status, 0);
	assert.match(said(), /pre-push/);
	mine.write("life/me.md", "private");
	mine.commit();
	assert.equal(push("main").status, 1);
	assert.equal(readFileSync(file, "utf8"), before);
});

test("a setting of the copy itself is theirs: it stays, the guard says that it is off and how to have both", () => {
	const { mine, own, push, said } = withHooks((r) => join(r, ".husky"));
	own("pre-push");
	mine.git("config", "core.hooksPath", ".husky");
	const why = installGuard(mine.root) ?? "";
	assert.equal(mine.git("config", "core.hooksPath"), ".husky");
	assert.match(guardAnyway(mine.root) ?? "", /OFF: .*\.husky/);
	const line = /: ("\$\(git .*)$/.exec(why)?.[1] ?? "";
	own("pre-push", `${line}\n`);
	assert.equal(installGuard(mine.root), null);
	mine.write("life/me.md", "private");
	mine.commit();
	assert.equal(push("main").status, 1);
	assert.match(said(), /pre-push/);
});

test("git that does not find Node: the one that installed the guard is used; with none, it says how to repair", () => {
	const { mine, push } = withHooks((r) => join(r, ".git", "hooks"));
	assert.equal(installGuard(mine.root), null);
	mine.write("a", "a");
	mine.commit();
	// what git and its hooks need, and nothing more, as a desktop client gives them
	const bin = join(settings, "bin");
	mkdirSync(bin);
	for (const name of ["git", "sh", "cat", "grep", "tail", "cut", "env"]) {
		const real = findProgram(name);
		if (real) symlinkSync(real, join(bin, name));
	}
	assert.equal(push("main", { PATH: bin }).status, 0);
	const script = join(mine.root, ".git/lifewright/pre-push");
	writeFileSync(
		script,
		readFileSync(script, "utf8").replaceAll(process.execPath, "/gone/node"),
	);
	mine.write("a", "b");
	mine.commit();
	const none = push("main", { PATH: bin });
	assert.equal(none.status, 1);
	assert.match(none.stderr, /Push stopped, nothing was sent[^]*nodejs\.org/);
	assert.doesNotMatch(none.stderr, /not found/);
	assert.equal(push("main").status, 0, "the one of the person");
});

test(
	"where the git folder cannot be written, a guard that is there is on, and one that is not is said",
	{
		skip:
			(process.platform === "win32" || process.getuid?.() === 0) &&
			"the rights of a file do not stop them",
	},
	() => {
		const mine = testCopy();
		const hooks = join(mine.root, ".git", "hooks");
		const home = join(mine.root, ".git", "lifewright");
		const lock = (mode: number) => {
			for (const file of [hooks, home])
				if (existsSync(file)) chmodSync(file, mode);
			for (const file of [join(home, "pre-push"), join(home, "guard.ts")])
				if (existsSync(file)) chmodSync(file, mode);
		};
		try {
			assert.equal(installGuard(mine.root), null);
			// it is of another version, or was written with other programs at hand
			writeFileSync(join(home, "guard.ts"), "// older");
			lock(0o500);
			assert.equal(installGuard(mine.root), null);
			lock(0o700);
			rmSync(join(hooks, "pre-push"));
			lock(0o500);
			assert.match(installGuard(mine.root) ?? "", /cannot be written.*sandbox/);
			assert.match(guardAnyway(mine.root) ?? "", /OFF.*Push nothing/);
		} finally {
			lock(0o700);
			mine.remove();
		}
	},
);
