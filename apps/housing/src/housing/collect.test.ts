// The collect with clients made for the test: no site is read here.

import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { collectFrom, NONE } from "../../worker/collect";

const folder = await mkdtemp(join(tmpdir(), "clients-"));
after(() => rm(folder, { recursive: true }));

const client = async (site: string, homes: string, more = "") => {
	await mkdir(join(folder, site), { recursive: true });
	await writeFile(
		join(folder, site, "client.ts"),
		`export default { site: "${site}", reads: ["homes"], read: async () => (${homes}), doctor: async () => [{ ok: true }], ${more} };`,
	);
};
const collect = (from = folder) =>
	collectFrom(from)({
		log: () => {},
		signal: new AbortController().signal,
		about: {},
		answers: {},
	} as unknown as Parameters<ReturnType<typeof collectFrom>>[0]);

test("no client: it says what to do, in one plain sentence", async () => {
	await assert.rejects(collect(join(folder, "none")), { message: NONE });
	await client("other", "{}", 'reads: ["prices"]');
	await assert.rejects(collect(), { message: NONE });
});

test("each site says how it answered, and one that fails stops nobody", async () => {
	const ad = `{ id: "1", url: "https://a.example/1", rent: 800 }`;
	await client(
		"a",
		`{ data: [${ad}, { id: "2", url: "no" }], leftOut: { sold: 3 } }`,
	);
	await client(
		"b",
		"{}",
		'read: async () => { throw new Error("it asks you to sign in again"); }',
	);
	await client("c", "{ data: [], leftOut: {} }");
	await client(
		"d",
		"{ data: [], leftOut: {} }",
		"doctor: async () => [{ ok: false }]",
	);
	await client("e", `{ data: [{ rent: "800" }], leftOut: {} }`);
	const { items, sources, leftOut } = await collect();
	assert.deepEqual(items, [
		{ id: "a:1", url: "https://a.example/1", rent: 800 },
	]);
	assert.deepEqual(leftOut, {
		sold: 3,
		"not in the shape of a home": 2,
	});
	assert.deepEqual(
		sources?.map((s) => [s.name, s.ok, s.found, s.problem]),
		[
			["a", true, 2, undefined],
			["b", false, 0, "it asks you to sign in again"],
			// a quiet day, on a site that still answers
			["c", true, 0, undefined],
			["d", false, 0, "it showed nothing, and its client needs a repair"],
			["e", false, 1, "none of its homes is in the shape the app takes"],
		],
	);
});
