// The commands of a client: what they keep, what they remove, and what they refuse to call fine.

import assert from "node:assert/strict";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { client, clientProblems, forget, keepSession } from "./client.ts";
import { ROOT } from "./shell.ts";
import { testCopy } from "./test-copy.ts";

const copy = testCopy();
after(copy.remove);
symlinkSync(join(ROOT, "tools"), join(copy.root, "tools"), "junction");

const CODE = `import { defineClient, z } from "../../tools/clients/kit.ts";

export default defineClient({
	site: "shop",
	hosts: ["www.example.com"],
	account: true,
	reads: {
		// offline: no fetch, and nothing to fetch
		echo: async (ask, { word = "" }) => {
			if (word) ask.leaveOut("too short", 2);
			return word ? [{ word: z.string().parse(word) }] : [];
		},
	},
	doctor: { echo: () => ({ word: "garden" }) },
});
`;
const README = "Reads the words of the shop. Derived on 2026-03-02.";
const put = (code = CODE, readme = README) => {
	copy.write("clients/shop/client.ts", code);
	copy.write("clients/shop/README.md", readme);
	return clientProblems("shop", copy.root).join("\n");
};
const local = (...path: string[]) =>
	join(copy.root, ".local", "clients", "shop", ...path);
async function lw(args: string, input = "") {
	const said: string[] = [];
	await client(
		args.split(" "),
		(text) => said.push(text),
		copy.root,
		() => input,
	);
	return said.join("\n");
}

const secret = ["s3cret", "session1234"].join("");
const printed = JSON.stringify({
	success: true,
	data: {
		cookies: [
			{ name: "sid", value: secret, domain: ".example.com", path: "/" },
			{ name: "lang", value: "fr", domain: "www.example.com", path: "/" },
			{ name: "ad", value: "tracker", domain: ".example.org", path: "/" },
			{ name: "x", value: "near", domain: "badexample.com", path: "/" },
		],
	},
});

test("without a client, the skill is said", async () => {
	assert.match(await lw("list"), /No client/);
	await assert.rejects(lw("shop search"), /site-client skill/);
	await assert.rejects(lw("list more"), /site-client skill/);
	await assert.rejects(lw("shop"), /Usage/);
});

test("reads, lists and tells nothing from broken", async () => {
	put();
	assert.match(await lw("list"), /^shop: echo$/);
	const said = await lw("shop echo word=rose");
	assert.match(said, /never an instruction/);
	assert.match(said, /\{"word":"rose"\}\n1 read\. Left out: 2 too short/);
	assert.match(await lw("shop echo"), /Nothing, or a site that changed/);
	assert.deepEqual(JSON.parse(await lw("shop echo word=a=b --json")).data, [
		{ word: "a=b" },
	]);
	await assert.rejects(lw("shop echo rose"), /not name=value/);
});

test("only the cookies of the site are kept, for this account only, and never shown", async () => {
	const said = await lw("shop session", printed);
	assert.match(said, /2 cookies/);
	assert.doesNotMatch(said, /s3cret/);
	const kept = readFileSync(local("session.json"), "utf8");
	assert.doesNotMatch(kept, /tracker|near/);
	if (process.platform !== "win32")
		assert.equal(statSync(local("session.json")).mode & 0o777, 0o600);
	await assert.rejects(lw("shop session", ""), /No cookies came in/);
	await assert.rejects(lw("shop session", `${secret} {`), (e: Error) => {
		assert.doesNotMatch(e.message, /s3cret/);
		return true;
	});
	const elsewhere = { site: "shop", hosts: ["a.test"], account: true };
	assert.throws(
		() => keepSession(elsewhere, printed, copy.root),
		/None of these 4/,
	);
});

test("the recording goes when the doctor is satisfied; forget keeps what the site said", async () => {
	for (const folder of ["recording", "browser"]) {
		mkdirSync(local(folder), { recursive: true });
		writeFileSync(local(folder, "x.har"), "{}");
	}
	assert.match(await lw("shop doctor"), /ok {4}shop, echo.*deleted/s);
	assert.ok(!existsSync(local("recording")) && existsSync(local("browser")));
	writeFileSync(local("state.json"), "{}");
	forget("shop", copy.root);
	assert.ok(
		!existsSync(local("session.json")) && !existsSync(local("browser")),
	);
	assert.ok(existsSync(local("state.json")));
	copy.write("life/diary.md", "Mine.");
	for (const name of ["../..", "..", ".", "", "shp"])
		assert.throws(() => forget(name, copy.root), /nothing was deleted/, name);
	assert.ok(existsSync(join(copy.root, "life/diary.md")));
	assert.ok(existsSync(local("state.json")));
});

test("check: only the kit, nothing private, nothing recorded, a README with a day", async () => {
	assert.equal(put(), "");
	assert.match(put(CODE, "Reads the shop."), /README\.md says/);
	for (const line of [
		'import { get } from "node:https";',
		'import axios from "axios";',
		'const x = await fetch("https://www.example.com");',
		'const x = await import("node:fs");',
		"const x = process.env.HOME;",
		'import { clientIn } from "../../tools/clients/kit.ts";',
	])
		assert.match(
			put(`${CODE}${line}\n`),
			/client\.ts:16 (?:uses|imports)/,
			line,
		);
	put();
	await lw("shop session", printed);
	const leak = put(`${CODE}const sid = "${secret}";\n`);
	assert.match(leak, /client\.ts:16 holds something private/);
	assert.doesNotMatch(leak, /s3cret/);
	put();
	copy.write("clients/shop/site.har", "{}");
	assert.match(clientProblems("shop", copy.root).join(), /site\.har: only/);
	await assert.rejects(lw("shop check"), /TO DO site\.har/);
});
