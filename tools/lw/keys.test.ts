import assert from "node:assert/strict";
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
