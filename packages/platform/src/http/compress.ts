// Response compression for what the server builds on the fly: pages (text/html), server function
// answers (application/json, application/x-tss-framed), API JSON, plain text and CSV. Static files are
// precompressed at build time where the app's vite.config.ts asks for it (compressPublicAssets); neither
// Node nor most hosts' edge compresses the rest, so a page would go out raw (60 KB for 9 KB gzipped). Called
// by the outermost request middleware of the app's src/start.ts, so it sees the final headers.
//
// br when the client takes it, else gzip, never for: an answer already encoded, an event stream (the
// MCP's SSE must reach the client event by event), a HEAD, a body-less status, a range, a body under
// 1 KB (a declared length, or a one shot JSON read up to 1 KB first), `cache-control: no-transform`.
// Streaming is kept: the compressor is flushed once per burst of chunks (setImmediate), so each SSR
// chunk leaves when the renderer produced it, without a flush per tiny chunk.

import { constants, createBrotliCompress, createGzip } from "node:zlib";

/** Bodies smaller than this are sent as they are: the headers would eat the gain. */
export const COMPRESS_MIN_BYTES = 1024;

export type Encoding = "br" | "gzip";

/** The encoding to use from an Accept-Encoding header: br, else gzip, null when neither is allowed
 * (absent, identity only, or `q=0`). `*` allows both. */
export function pickEncoding(acceptEncoding: string | null): Encoding | null {
	if (!acceptEncoding) return null;
	const q = new Map<string, number>();
	for (const part of acceptEncoding.split(",")) {
		const [name, ...params] = part.trim().toLowerCase().split(";");
		if (!name) continue;
		let weight = 1;
		for (const p of params) {
			const [k, v] = p.trim().split("=");
			if (k === "q") weight = Number(v);
		}
		q.set(name, Number.isFinite(weight) ? weight : 0);
	}
	const allowed = (e: Encoding) => (q.get(e) ?? q.get("*") ?? 0) > 0;
	if (allowed("br")) return "br";
	if (allowed("gzip")) return "gzip";
	return null;
}

/** The content types worth compressing (event streams never: see above). */
export function compressibleType(contentType: string | null): boolean {
	if (!contentType) return false;
	const type = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
	if (type === "text/event-stream") return false;
	return (
		type === "text/html" ||
		type === "text/plain" ||
		type === "text/csv" ||
		type === "application/json" ||
		type.endsWith("+json") ||
		type === "application/x-tss-framed"
	);
}

/** One shot bodies: read up to 1 KB first to skip a small answer. Pages and framed server function
 * streams are never held back (they may stream for a while). */
const oneShot = (contentType: string) => {
	const type = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
	return type !== "text/html" && type !== "application/x-tss-framed";
};

const NO_BODY_STATUS = new Set([101, 204, 205, 206, 304]);

/** Adds Accept-Encoding to Vary (the answer depends on it whether or not it was compressed). */
function addVary(headers: Headers) {
	const vary = headers.get("vary");
	if (!vary) headers.set("vary", "Accept-Encoding");
	else if (
		!vary
			.split(",")
			.some((v) => ["accept-encoding", "*"].includes(v.trim().toLowerCase()))
	)
		headers.set("vary", `${vary}, Accept-Encoding`);
}

/** A compressing TransformStream, flushed after each burst of chunks so streaming is kept. */
export function compressStream(
	encoding: Encoding,
): TransformStream<Uint8Array, Uint8Array> {
	const z =
		encoding === "br"
			? createBrotliCompress({
					// 5: most of 11's gain on HTML and JSON at a small fraction of its time, per request
					params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
				})
			: createGzip({ level: 6 });
	const flushKind =
		encoding === "br"
			? constants.BROTLI_OPERATION_FLUSH
			: constants.Z_SYNC_FLUSH;
	let out: TransformStreamDefaultController<Uint8Array> | undefined;
	let scheduled = false;
	let ended = false;
	z.on("data", (c: Buffer) =>
		out?.enqueue(new Uint8Array(c.buffer, c.byteOffset, c.byteLength)),
	);
	z.on("error", (e) => out?.error(e));
	// cancel: the client went away (Node calls it; the DOM typings do not list it yet)
	const transformer: Transformer<Uint8Array, Uint8Array> & {
		cancel?: () => void;
	} = {
		start(c) {
			out = c;
		},
		async transform(chunk) {
			if (!z.write(chunk))
				await new Promise<void>((r) => z.once("drain", () => r()));
			if (!scheduled) {
				scheduled = true;
				setImmediate(() => {
					scheduled = false;
					if (!ended) z.flush(flushKind);
				});
			}
		},
		flush() {
			ended = true;
			return new Promise<void>((resolve, reject) => {
				z.once("end", resolve);
				z.once("error", reject);
				z.end();
			});
		},
		cancel() {
			ended = true;
			z.destroy();
		},
	};
	return new TransformStream<Uint8Array, Uint8Array>(transformer);
}

/** Reads `reader` until `min` bytes or its end: the chunks read, and whether it ended. */
async function peek(
	reader: ReadableStreamDefaultReader<Uint8Array>,
	min: number,
): Promise<{ chunks: Uint8Array[]; size: number; done: boolean }> {
	const chunks: Uint8Array[] = [];
	let size = 0;
	while (size < min) {
		const { done, value } = await reader.read();
		if (done) return { chunks, size, done: true };
		chunks.push(value);
		size += value.byteLength;
	}
	return { chunks, size, done: false };
}

/** The peeked chunks, then the rest of the reader, as one stream. */
function rejoin(
	chunks: Uint8Array[],
	reader: ReadableStreamDefaultReader<Uint8Array>,
): ReadableStream<Uint8Array> {
	let i = 0;
	return new ReadableStream<Uint8Array>({
		async pull(c) {
			if (i < chunks.length) {
				c.enqueue(chunks[i++] as Uint8Array);
				return;
			}
			const { done, value } = await reader.read();
			if (done) c.close();
			else c.enqueue(value);
		},
		cancel(reason) {
			return reader.cancel(reason);
		},
	});
}

const concat = (chunks: Uint8Array[], size: number) => {
	const all = new Uint8Array(size);
	let at = 0;
	for (const c of chunks) {
		all.set(c, at);
		at += c.byteLength;
	}
	return all;
};

/**
 * `response` compressed for `request` when it should be (see the top of the file), else `response`
 * itself (or, for a small one shot body read to decide, the same bytes in a new Response).
 */
export async function compressResponse(
	request: Request,
	response: Response,
): Promise<Response> {
	const headers = response.headers;
	const type = headers.get("content-type");
	if (!compressibleType(type) || !response.body) return response;
	if (
		request.method === "HEAD" ||
		NO_BODY_STATUS.has(response.status) ||
		headers.has("content-encoding") ||
		headers.has("content-range") ||
		/\bno-transform\b/i.test(headers.get("cache-control") ?? "")
	)
		return response;
	const encoding = pickEncoding(request.headers.get("accept-encoding"));
	const out = new Headers(headers);
	addVary(out);
	const declared = headers.get("content-length");
	if (
		encoding === null ||
		(declared !== null && Number(declared) < COMPRESS_MIN_BYTES)
	) {
		try {
			addVary(headers);
		} catch {
			// immutable headers (Response.redirect): sent as they are
		}
		return response;
	}
	let body: ReadableStream<Uint8Array> = response.body;
	if (declared === null && oneShot(type ?? "")) {
		const reader = body.getReader();
		const head = await peek(reader, COMPRESS_MIN_BYTES);
		if (head.done && head.size < COMPRESS_MIN_BYTES) {
			// small: the same bytes, uncompressed
			return new Response(concat(head.chunks, head.size), {
				status: response.status,
				statusText: response.statusText,
				headers: out,
			});
		}
		body = rejoin(head.chunks, reader);
	}
	out.set("content-encoding", encoding);
	out.delete("content-length");
	const etag = out.get("etag");
	if (etag && !etag.startsWith("W/")) out.set("etag", `W/${etag}`);
	return new Response(body.pipeThrough(compressStream(encoding)), {
		status: response.status,
		statusText: response.statusText,
		headers: out,
	});
}
