// Run: pnpm test. Response compression: what is compressed, with what, and that streams stay
// streams.

import assert from "node:assert/strict";
import { test } from "node:test";
import { brotliDecompressSync, gunzipSync } from "node:zlib";

import {
	COMPRESS_MIN_BYTES,
	compressibleType,
	compressResponse,
	pickEncoding,
} from "./compress.ts";

const page = "<!doctype html><html><body>".padEnd(60_000, "<p>App</p>");
const get = (ae?: string, method = "GET") =>
	new Request("http://x/", {
		method,
		headers: ae === undefined ? {} : { "accept-encoding": ae },
	});
const bytes = async (r: Response) => Buffer.from(await r.arrayBuffer());

test("pickEncoding: br first, then gzip, honouring q=0, * and identity", () => {
	assert.equal(pickEncoding("gzip, deflate, br, zstd"), "br");
	assert.equal(pickEncoding("gzip"), "gzip");
	assert.equal(pickEncoding("br;q=0, gzip;q=0.8"), "gzip");
	assert.equal(pickEncoding("*"), "br");
	assert.equal(pickEncoding("*;q=0, gzip"), "gzip");
	assert.equal(pickEncoding("identity"), null);
	assert.equal(pickEncoding(""), null);
	assert.equal(pickEncoding(null), null);
});

test("compressibleType: pages, JSON, server function frames, text; never event streams", () => {
	for (const t of [
		"text/html; charset=utf-8",
		"application/json",
		"application/manifest+json",
		"application/x-tss-framed; v=1",
		"text/plain; charset=utf-8",
		"text/csv; charset=utf-8",
	])
		assert.equal(compressibleType(t), true, t);
	for (const t of ["text/event-stream", "image/png", "application/wasm", null])
		assert.equal(compressibleType(t), false, String(t));
});

test("a page is compressed with br or gzip, Vary set, length dropped, bytes intact", async () => {
	for (const [ae, enc, decode] of [
		["gzip, deflate, br", "br", brotliDecompressSync],
		["gzip", "gzip", gunzipSync],
	] as const) {
		const res = await compressResponse(
			get(ae),
			new Response(page, {
				headers: {
					"content-type": "text/html; charset=utf-8",
					"content-length": String(Buffer.byteLength(page)),
					etag: '"abc"',
					"set-cookie": "a=1",
				},
			}),
		);
		assert.equal(res.headers.get("content-encoding"), enc);
		assert.equal(res.headers.get("vary"), "Accept-Encoding");
		assert.equal(res.headers.get("content-length"), null);
		assert.equal(res.headers.get("etag"), 'W/"abc"');
		assert.equal(res.headers.get("set-cookie"), "a=1");
		const body = await bytes(res);
		assert.ok(body.length < Buffer.byteLength(page) / 10, String(body.length));
		assert.equal(decode(body).toString(), page);
	}
});

test("left alone: no Accept-Encoding, small, already encoded, event stream, HEAD, 304, no-transform", async () => {
	const html = { "content-type": "text/html" };
	const same = async (req: Request, res: Response) =>
		assert.equal(await compressResponse(req, res), res);
	const plain = await compressResponse(
		get(undefined),
		new Response(page, { headers: html }),
	);
	assert.equal(plain.headers.get("content-encoding"), null);
	// still varies on it: a cache must not hand this raw copy to a client that takes gzip
	assert.equal(plain.headers.get("vary"), "Accept-Encoding");
	await same(
		get("gzip"),
		new Response("x".repeat(500), {
			headers: { ...html, "content-length": "500" },
		}),
	);
	await same(
		get("gzip"),
		new Response(page, { headers: { ...html, "content-encoding": "br" } }),
	);
	await same(
		get("gzip"),
		new Response("data: 1\n\n", {
			headers: { "content-type": "text/event-stream" },
		}),
	);
	await same(get("gzip", "HEAD"), new Response(page, { headers: html }));
	await same(get("gzip"), new Response(null, { status: 304, headers: html }));
	await same(
		get("gzip"),
		new Response(page, {
			headers: { ...html, "cache-control": "no-transform" },
		}),
	);
});

test("a one shot JSON without a length: under 1 KB sent as is, over it compressed", async () => {
	const json = { "content-type": "application/json" };
	const small = JSON.stringify({ ok: true });
	const r1 = await compressResponse(
		get("gzip"),
		new Response(small, { headers: json }),
	);
	assert.equal(r1.headers.get("content-encoding"), null);
	assert.equal(await r1.text(), small);
	assert.equal(r1.headers.get("vary"), "Accept-Encoding");
	// a stream whose first chunks are small still gets read up to the cap
	const big = JSON.stringify({ rows: Array(500).fill("2 450 kcal") });
	const chunks = [big.slice(0, 10), big.slice(10, 600), big.slice(600)];
	const stream = new ReadableStream<Uint8Array>({
		pull(c) {
			const next = chunks.shift();
			if (next === undefined) c.close();
			else c.enqueue(new TextEncoder().encode(next));
		},
	});
	const r2 = await compressResponse(
		get("gzip"),
		new Response(stream, { headers: json }),
	);
	assert.equal(r2.headers.get("content-encoding"), "gzip");
	assert.equal(gunzipSync(await bytes(r2)).toString(), big);
	assert.ok(Buffer.byteLength(big) > COMPRESS_MIN_BYTES);
});

test("streaming is kept: each chunk can be decoded before the next one is written", async () => {
	let push: ((s: string) => void) | undefined;
	let end: (() => void) | undefined;
	const source = new ReadableStream<Uint8Array>({
		start(c) {
			push = (s) => c.enqueue(new TextEncoder().encode(s));
			end = () => c.close();
		},
	});
	const res = await compressResponse(
		get("gzip"),
		new Response(source, { headers: { "content-type": "text/html" } }),
	);
	assert.equal(res.headers.get("content-encoding"), "gzip");
	const reader = res.body?.getReader();
	assert.ok(reader);
	const received: Buffer[] = [];
	const readUntil = async (text: string) => {
		for (;;) {
			const { value, done } = await reader.read();
			assert.equal(done, false, `ended before ${text}`);
			received.push(Buffer.from(value));
			// a sync flushed gzip prefix inflates to everything written so far
			const sofar = await inflatePrefix(Buffer.concat(received));
			if (sofar.includes(text)) return;
		}
	};
	push?.("<html><head>shell</head>");
	await readUntil("shell");
	push?.("<body>suspense boundary resolved</body></html>");
	await readUntil("suspense boundary resolved");
	end?.();
	for (;;) if ((await reader.read()).done) break;
});

/** The text a gzip stream prefix inflates to (no end of stream needed). */
async function inflatePrefix(buf: Buffer): Promise<string> {
	const { createGunzip } = await import("node:zlib");
	return new Promise((resolve) => {
		const g = createGunzip();
		let out = "";
		g.on("data", (d: Buffer) => {
			out += d.toString();
		});
		g.on("error", () => resolve(out));
		g.write(buf, () => setImmediate(() => resolve(out)));
	});
}
