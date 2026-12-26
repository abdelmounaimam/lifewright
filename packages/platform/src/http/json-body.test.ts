// Run: pnpm test.

import assert from "node:assert/strict";
import { test } from "node:test";

import { plainResponse, readJsonBody, readTextBody } from "./json-body.ts";

const req = (body: string | ReadableStream<Uint8Array>, headers = {}) =>
	new Request("http://x/api", {
		method: "POST",
		body,
		headers,
		// a stream body needs it in node
		duplex: "half",
	} as RequestInit);

test("a small JSON object is read", async () => {
	assert.deepEqual(await readJsonBody(req('{"seq":1}')), { seq: 1 });
});

test("not an object, or not JSON: null", async () => {
	assert.equal(await readJsonBody(req("[1,2]")), null);
	assert.equal(await readJsonBody(req("null")), null);
	assert.equal(await readJsonBody(req("{oops")), null);
	assert.equal(
		await readJsonBody(new Request("http://x/api", { method: "DELETE" })),
		null,
	);
});

test("a body over the cap is refused, declared or not", async () => {
	const big = JSON.stringify({ x: "a".repeat(20_000) });
	assert.equal(await readJsonBody(req(big)), null);
	assert.deepEqual(await readJsonBody(req(big), 50_000), {
		x: "a".repeat(20_000),
	});
	// no length given: counted as it arrives, and the rest is never read
	let pulled = 0;
	const stream = new ReadableStream<Uint8Array>({
		pull(c) {
			pulled++;
			if (pulled > 100) return c.close();
			c.enqueue(new TextEncoder().encode("a".repeat(1000)));
		},
	});
	assert.equal(await readJsonBody(req(stream)), null);
	assert.ok(pulled < 20, String(pulled));
});

test("readTextBody: a declared 5 MB body is refused unread, a streamed one cut off at the cap", async () => {
	assert.equal(
		await readTextBody(
			req("x", { "content-length": String(5 * 1024 * 1024) }),
			16 * 1024,
		),
		null,
	);
	let pulled = 0;
	const stream = new ReadableStream<Uint8Array>({
		pull(c) {
			pulled++;
			if (pulled > 5 * 1024) return c.close();
			c.enqueue(new Uint8Array(1024).fill(97));
		},
	});
	assert.equal(await readTextBody(req(stream), 16 * 1024), null);
	assert.ok(pulled < 40, String(pulled));
	assert.equal(await readTextBody(req("hello"), 16 * 1024), "hello");
});

test("plainResponse, the one plain text refusal, never cached", async () => {
	const res = plainResponse(401, "Sign in again.");
	assert.equal(res.status, 401);
	assert.equal(res.headers.get("content-type"), "text/plain; charset=utf-8");
	assert.equal(res.headers.get("cache-control"), "private, no-store");
	assert.equal(await res.text(), "Sign in again.");
});

test("the default cap is FORM_MAX, the cap the body limit gives push and sign in", async () => {
	const { FORM_MAX } = await import("./json-body.ts");
	assert.equal(
		await readTextBody(req("a".repeat(FORM_MAX))),
		"a".repeat(FORM_MAX),
	);
	assert.equal(await readTextBody(req("a".repeat(FORM_MAX + 1))), null);
});
