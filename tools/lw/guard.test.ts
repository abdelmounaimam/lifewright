import assert from "node:assert/strict";
import { after, test } from "node:test";

import { githubName, guardPush, personalInPush } from "./guard.ts";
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

test("the addresses of GitHub", () => {
	for (const url of [
		"https://github.com/sam/life.git",
		"git@github.com:sam/life.git",
		"ssh://git@github.com/sam/life",
	])
		assert.equal(githubName(url), "sam/life");
	assert.equal(githubName("https://gitlab.com/sam/life"), null);
});
