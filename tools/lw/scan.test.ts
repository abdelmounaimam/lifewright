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

import {
	lookedFor,
	readTerms,
	scanFiles,
	scanHistory,
	scanText,
} from "./scan.ts";
import { Refusal } from "./shell.ts";
import { testCopy } from "./test-copy.ts";

const kinds = (text: string) => scanText("file.md", text).map((f) => f.kind);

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

test("twenty lines that someone may leave behind, all invented", () => {
	const a = (...parts: string[]) => parts.join("");
	const lines: [string, string][] = [
		[
			"secret in a setting",
			a("RAILWAY_TOKEN=", "7d1f8a52-0c3e-4b69-9f27-51e6d0c8ab34"),
		],
		["secret in a setting", a("SESSION_SECRET=", "kQ7vT2mXz9LrB4nWc8HfYs3J")],
		["secret in a setting", a("export BACKUP_TOKEN=", "Zp4xR8wNq2VtK6mJ")],
		["secret in a setting", a("ACCESS_CODES=", "sam:tulip-4471-harbour")],
		["access code", a("the code is ", "tk4m-", "w9xh-c7pd-3rfn")],
		["password", a("Password: ", "blue-Kettle-42")],
		["password", a("mot de passe est ", "Tournesol1987")],
		["password", a("api_key = ", "9f8e7d6c5b4a39281706")],
		["access token", a("glpat", "-Xk29sLmQ7rTvBn4WcY8z")],
		["access token", a("npm", "_8sKd72hGfLqPzXcVbNmA91QwErTyUiOp24Jk")],
		["access token", a("hf", "_QwErTyUiOpAsDfGhJkLzXcVbNmQwErTyUi")],
		["access token", a("sk", "_live_51Hx82KzLmNoPqRsTuVwXyZa")],
		["access token", a("whsec", "_9sJd82kLmPqRsTuVwXyZaBcDeFgHiJk3")],
		["cookie", a("Cookie: food_access=", "eyJsIjoic2FtIn0.k28fJd91LsPq")],
		["session token", a("Authorization: Bearer ", "q8Zk31LmTx92VbNc74RsWd")],
		["number of an identity paper", a("passport no: ", "19AK", "47382")],
		["number of an identity paper", a("n\u00b0 ", "2 85 04 69 123 457 ", "71")],
		["postal address", a("12 rue des Lilas, 690", "03 Lyon")],
		["postal address", a("48 Harbour ", "Street, Leeds LS1 4DY")],
		["phone number", real.national],
	];
	for (const [kind, line] of lines)
		assert.ok(
			kinds(line).includes(kind),
			`${kind}: ${line} gave ${kinds(line).join()}`,
		);
});

test("and what looks like them is left alone", () => {
	for (const fine of [
		"SESSION_SECRET=$(openssl rand -base64 32) and ACCESS_CODES=me:<a long code>",
		"dast-util-from-mark, hast-util-from-html, 2222-4333-8444-5555",
		"7d1f8a52-0c3e-4b69-9f27-51e6d0c8ab34",
		"password: string; const token = tokens.access; the password is wrong",
		"cookie: food_access=<signed>, `cookie: ${name}=${value}`",
		"the passport of 2026-12-26, passport size 35 x 45 mm",
		"12 rue des Lilas, and 5 places left in 75011",
		'const TURKEY = "ciqual:36304", ACCESS_CODES="me:CODE1,partner:CODE2"',
		"Bearer ${token} and Bearer realm=example",
	])
		assert.deepEqual(kinds(fine), [], fine);
});

test("the words of a copy: their list, their names, and what is not looked for is said", () => {
	const copy = testCopy();
	after(copy.remove);
	copy.write(".gitignore", ".local/");
	copy.write(
		"profile/profile.json",
		JSON.stringify({
			people: { me: { name: "Zo\u00e9 Rivi\u00e8re" }, sam: { name: "Sam" } },
		}),
	);
	copy.write("a.md", "ask Zo\u00e9\nzoology\nask sam, and Sam");
	const found = () =>
		scanFiles(copy.root).map((f) => `${f.where}:${f.line} ${f.kind}`);
	assert.deepEqual(found(), ["a.md:1 a name of the profile"]);
	const none = lookedFor(readTerms(copy.root));
	assert.match(
		none,
		/^Nothing found of what was looked for: private key, .*names of the profile \(3\)/,
	);
	assert.match(none, /NOT looked for: your own words/);
	assert.match(none, /NOT looked for: Sam/);

	copy.write(".local/private-terms.txt", "# mine\nzoo\nHarbour Caf\u00e9\n");
	assert.deepEqual(
		found(),
		["a.md:1 a name of the profile"],
		"a part of a word is not it",
	);
	copy.write("docs/harbour caf\u00e9.md", "");
	assert.ok(found().includes("docs/harbour caf\u00e9.md:0 private term"));
	const all = lookedFor(readTerms(copy.root));
	assert.match(all, /private-terms\.txt \(2\)/);
	assert.doesNotMatch(all, /your own words/);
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
	copy.write(".local/secrets.json", '{"codes":{"sam":"tulips-of-may"}}');
	copy.write("notes.md", "the code is tulips-of-may");
	assert.deepEqual(
		scanFiles(copy.root).map((f) => f.kind),
		["private term"],
	);
});
