import assert from "node:assert/strict";
import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import { test } from "node:test";

import { tidyPem } from "./pem.ts";

const key = generateKeyPairSync("rsa", {
	modulusLength: 2048,
	privateKeyEncoding: { type: "pkcs8", format: "pem" },
	publicKeyEncoding: { type: "spki", format: "pem" },
}).privateKey;

test("a key keeps working whatever happened to its line breaks", () => {
	const ways: Record<string, string> = {
		"as it is": key,
		"lines gone": key.replaceAll("\n", ""),
		"lines made spaces": key.replaceAll("\n", " "),
		"written \\n": key.replaceAll("\n", "\\n"),
		"Windows lines": key.replaceAll("\n", "\r\n"),
		"spaces around": `  ${key}\n\n`,
	};
	for (const [how, text] of Object.entries(ways)) {
		assert.equal(tidyPem(text), key, how);
		createPrivateKey(tidyPem(text) ?? "");
	}
});

test("what is not one whole key is refused", () => {
	for (const text of [
		"",
		"/home/alex/key.pem",
		key.slice(0, -10),
		key.slice(40),
		key.replace("END PRIVATE", "END PUBLIC"),
		key + key,
	])
		assert.equal(tidyPem(text), null);
});
