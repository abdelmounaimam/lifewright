import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { moduleSchema } from "@lifewright/core/module";

import { askKeys, keysOf, missingKeys, saveKeys } from "./keys.ts";
import { testCopy } from "./test-copy.ts";

const copy = testCopy();
after(copy.remove);
const bank = moduleSchema.parse({
	version: 1,
	id: "money",
	name: "Money",
	tagline: "Where it goes.",
	kinds: ["app"],
	status: "draft",
	app: { port: 3301, accent: 10, connector: true },
	needs: [
		{
			id: "bank",
			what: "Access to your <bank>",
			why: "To read your expenses.",
			required: true,
			cost: "free",
			url: "https://bank.example.com",
			env: ["BANK_ID", "BANK_KEY"],
		},
	],
});

test("the person types a key in a page of this computer; only the app that declared it reads it", async () => {
	let opened: (url: string) => void = () => {};
	const address = new Promise<string>((done) => {
		opened = done;
	});
	const asked = askKeys(bank, opened, copy.root);
	const url = await address;
	assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/.{32}$/);
	assert.equal((await fetch(new URL("/", url))).status, 404);
	const form = await (await fetch(url)).text();
	assert.match(form, /Access to your &#60;bank&#62;/);
	assert.match(form, /type="password"/);

	const sent = await fetch(url, {
		method: "POST",
		body: new URLSearchParams({ BANK_KEY: " k1 ", PATH: "/evil", BANK_ID: "" }),
	});
	assert.doesNotMatch(await sent.text(), /k1/);
	assert.deepEqual(await asked, ["BANK_KEY"]);
	assert.deepEqual(keysOf(bank, copy.root), { BANK_KEY: "k1" });
	assert.deepEqual(missingKeys(bank, copy.root), ["BANK_ID"]);
	await assert.rejects(fetch(url), "the page is closed");

	saveKeys(bank, { BANK_ID: "id" }, copy.root);
	assert.deepEqual(missingKeys(bank, copy.root), []);
	assert.deepEqual(keysOf({ ...bank, needs: [] }, copy.root), {});
	assert.deepEqual(keysOf({ ...bank, id: "food" }, copy.root), {});
});

test("a key of several lines is kept whole: pasted without its line breaks, or as a file; anything else is refused", async () => {
	const signer = moduleSchema.parse({
		...bank,
		id: "signer",
		needs: [
			{
				...bank.needs[0],
				steps: ["Sign up.", "Save the <file>."],
				env: ["BANK_NAME", "BANK_PRIVATE_KEY"],
			},
		],
	});
	const key = generateKeyPairSync("rsa", {
		modulusLength: 2048,
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
		publicKeyEncoding: { type: "spki", format: "pem" },
	}).privateKey.trim();
	const kept = () => keysOf(signer, copy.root).BANK_PRIVATE_KEY;

	let opened: (url: string) => void = () => {};
	const address = new Promise<string>((done) => {
		opened = done;
	});
	const asked = askKeys(signer, opened, copy.root);
	const url = await address;
	const form = await (await fetch(url)).text();
	assert.match(
		form,
		/<ol><li>Sign up\.<\/li><li>Save the &#60;file&#62;\.<\/li>/,
	);
	assert.match(form, /<textarea id="BANK_PRIVATE_KEY"/);
	assert.match(form, /<input type="file" data-for="BANK_PRIVATE_KEY"/);
	assert.match(form, /name="BANK_NAME"[^>]*type="text"/);

	const send = (fields: Record<string, string>) =>
		fetch(url, { method: "POST", body: new URLSearchParams(fields) });
	const cut = await send({
		BANK_NAME: "Harbour",
		BANK_PRIVATE_KEY: key.slice(0, 200),
	});
	assert.equal(cut.status, 400);
	const said = await cut.text();
	assert.match(said, /BANK_PRIVATE_KEY is not a whole key/);
	assert.ok(!said.includes(key.slice(40, 90)), "never shown back");
	assert.deepEqual(keysOf(signer, copy.root), {}, "nothing is half kept");

	// the page is still open; a line field would have dropped the line breaks
	const done = await send({
		BANK_NAME: "Harbour",
		BANK_PRIVATE_KEY: key.replaceAll("\n", ""),
	});
	assert.equal(done.status, 200);
	assert.deepEqual(await asked, ["BANK_NAME", "BANK_PRIVATE_KEY"]);
	assert.equal(kept(), key);

	// a path means nothing on the server the app is sent to: the content is kept
	const file = join(copy.root, "app.pem");
	writeFileSync(file, `${key}\n`);
	saveKeys(signer, { BANK_PRIVATE_KEY: file }, copy.root);
	assert.equal(kept(), key);
	assert.throws(
		() => saveKeys(signer, { BANK_PRIVATE_KEY: `${file}.gone` }, copy.root),
		/not a whole key/,
	);
	assert.equal(kept(), key);
});
