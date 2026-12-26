import assert from "node:assert/strict";
import {
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { scanFiles, scanHistory, scanText } from "./scan.ts";
import { Refusal } from "./shell.ts";
import { testCopy } from "./test-copy.ts";

const kinds = (text: string, terms: string[] = []) =>
	scanText("file.md", text, terms).map((f) => f.kind);

// written in two parts: this file is scanned too
const real = {
	email: ["sam.doe", "mailbox.org"].join("@"),
	token: ["ghp", "a1".repeat(18)].join("_"),
	iban: ["GB82 WEST", "1234 5698 7654 32"].join(" "),
	phone: ["+44", "7911 123456"].join(" "),
	home: ["", "home", "samdoe", "notes"].join("/"),
	national: ["06 12", "34 56 78"].join(" "),
	card: ["4539 8712", "0034 0004"].join(" "),
	password: ['password = "', 'hunter2hunter2"'].join(""),
	url: ["postgres://me:", "s3cretpass", "@db.mycompany.io/x"].join(""),
	key: ["-----BEGIN", "PRIVATE KEY-----"].join(" "),
};

test("finds what must not be published", () => {
	assert.deepEqual(kinds(`write to ${real.email}`), ["email address"]);
	assert.deepEqual(kinds(real.token), ["access token"]);
	assert.deepEqual(kinds(real.iban), ["bank account"]);
	assert.deepEqual(kinds(`call ${real.phone}`), ["phone number"]);
	assert.deepEqual(kinds(real.home), ["home folder of a real account"]);
	assert.deepEqual(kinds(real.key), ["private key"]);
	assert.deepEqual(kinds(real.national), ["phone number"]);
	assert.deepEqual(kinds(real.card), ["card number"]);
	assert.deepEqual(kinds(real.password), ["password"]);
	assert.ok(kinds(real.url).includes("address with a password"));
});

test("leaves examples and look-alikes alone", () => {
	for (const fine of [
		"sam@example.com, robot@users.noreply.github.com, git@github.com",
		"h3@2.0.1-rc.22 icon@2x.png pnpm@12.15.0",
		"GB00 WEST 1234 5698 7654 32",
		"/home/you/lifewright and /home/app",
		'password: "Your password here", token: "accessToken"',
		"postgres://postgres:test@localhost:5432/postgres",
		"1234 5678 1234 5678 and 2026-12-26 10:00",
		"1 + 2 000 000 and +1.5 kg, 2026-12-26T10:00:00+01:00",
	])
		assert.deepEqual(kinds(fine), [], fine);
});

test("private terms: whole words, any case, in the name of a file too", () => {
	assert.deepEqual(kinds("Ask ZOÉ about it", ["zoé"]), ["private term"]);
	assert.deepEqual(kinds("zoology", ["zoo"]), []);
	assert.equal(scanText("docs/zoé.md", "", ["zoé"]).length, 1);
});

test("a copy: its personal folders are left out, the rest is read, untracked files too", () => {
	const copy = testCopy();
	after(copy.remove);
	copy.write("life/me.md", real.email);
	copy.write("docs/a.md", `fine\n${real.email}`);
	assert.deepEqual(scanFiles(copy.root), [
		{ where: "docs/a.md", line: 2, kind: "email address" },
	]);
});

test("the history: a secret that was removed is still found", () => {
	const copy = testCopy();
	after(copy.remove);
	copy.write("a.md", real.token);
	copy.commit();
	copy.write("a.md", "clean");
	copy.commit();
	assert.deepEqual(scanFiles(copy.root), []);
	assert.deepEqual(
		scanHistory(copy.root).map((f) => f.kind),
		["access token"],
	);
});

test("what could not be read is said, never passed over", () => {
	const copy = testCopy();
	after(copy.remove);
	writeFileSync(join(copy.root, "scan.pdf"), Buffer.from([37, 80, 0, 1]));
	writeFileSync(join(copy.root, "logo.png"), Buffer.from([137, 80, 0, 1]));
	writeFileSync(
		join(copy.root, "export.csv"),
		Buffer.concat([
			Buffer.from([0xff, 0xfe]),
			Buffer.from(real.email, "utf16le"),
		]),
	);
	mkdirSync(join(copy.root, "folder"));
	symlinkSync("folder", join(copy.root, "link"));
	assert.deepEqual(
		scanFiles(copy.root).map((f) => [f.where, f.kind]),
		[
			["export.csv", "email address"],
			["scan.pdf", "not read: look at it yourself"],
		],
	);
	// not a repository: nothing was checked, and that is not a success
	const bare = mkdtempSync(join(tmpdir(), "lifewright-none-"));
	after(() => rmSync(bare, { recursive: true }));
	assert.throws(() => scanFiles(bare), Refusal);
});

test("the secrets of this very copy are looked for", () => {
	const copy = testCopy();
	after(copy.remove);
	copy.write(".gitignore", ".local/");
	copy.write(".local/secrets.json", '{"codes":{"sam":"abcd-efgh-jkmn-pqrs"}}');
	copy.write("notes.md", "the code is abcd-efgh-jkmn-pqrs");
	assert.deepEqual(
		scanFiles(copy.root).map((f) => f.kind),
		["private term"],
	);
});
