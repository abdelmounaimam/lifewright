import assert from "node:assert/strict";
import { after, test } from "node:test";

import { scanFiles, scanHistory, scanText } from "./scan.ts";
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
	key: ["-----BEGIN", "PRIVATE KEY-----"].join(" "),
};

test("finds what must not be published", () => {
	assert.deepEqual(kinds(`write to ${real.email}`), ["email address"]);
	assert.deepEqual(kinds(real.token), ["access token"]);
	assert.deepEqual(kinds(real.iban), ["bank account"]);
	assert.deepEqual(kinds(`call ${real.phone}`), ["phone number"]);
	assert.deepEqual(kinds(real.home), ["home folder of a real account"]);
	assert.deepEqual(kinds(real.key), ["private key"]);
});

test("leaves examples and look-alikes alone", () => {
	for (const fine of [
		"sam@example.com, robot@users.noreply.github.com, git@github.com",
		"h3@2.0.1-rc.22 icon@2x.png pnpm@12.15.0",
		"GB00 WEST 1234 5698 7654 32",
		"/home/you/lifewright",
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
