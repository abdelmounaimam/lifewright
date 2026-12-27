// The body of a small request, read up to a size cap: a bigger body is refused before it is held in
// memory whole (its declared length first, then the bytes as they arrive, the rest never read). And
// the two shapes of a short answer that no cache keeps.

/** The sign-in forms, the OAuth endpoints, the push subscriptions; also the default cap of
 * readTextBody and readJsonBody, so a route and its reader agree. */
export const FORM_MAX = 16 * 1024;

/**
 * The body, empty when there is none, or null when it is over `max` bytes (answer 413). The declared
 * content-length is checked first; a body that lies about it, or streams without one, is cut off as
 * soon as it passes the cap.
 */
export async function readBody(
	request: Request,
	max: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
	const declared = Number(request.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > max) {
		await request.body?.cancel().catch(() => {});
		return null;
	}
	const reader = request.body?.getReader();
	if (!reader) return new Uint8Array();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > max) {
			await reader.cancel().catch(() => {});
			return null;
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(size);
	let at = 0;
	for (const c of chunks) {
		bytes.set(c, at);
		at += c.byteLength;
	}
	return bytes;
}

/** The body as text, "" when there is none, or null when it is over `max` bytes. */
export async function readTextBody(
	request: Request,
	max = FORM_MAX,
): Promise<string | null> {
	const bytes = await readBody(request, max);
	return bytes && new TextDecoder().decode(bytes);
}

/** The body as a JSON object, or null: too big, not JSON, or not an object. */
export async function readJsonBody(
	request: Request,
	max = FORM_MAX,
): Promise<Record<string, unknown> | null> {
	const text = await readTextBody(request, max);
	if (!text) return null;
	try {
		const x: unknown = JSON.parse(text);
		return x && typeof x === "object" && !Array.isArray(x)
			? (x as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

/** A short plain text answer (a refusal, an error) that no cache keeps: the one shape of the server
 * function gate, the same origin check, the body cap and a CSV export. */
export const plainResponse = (
	status: number,
	body: string,
	headers?: Record<string, string>,
) =>
	new Response(body, {
		status,
		headers: {
			"content-type": "text/plain; charset=utf-8",
			"cache-control": "private, no-store",
			...headers,
		},
	});

/** A JSON answer that no cache keeps (push, sign in: their screens read its `error`). */
export const jsonResponse = (
	status: number,
	body: unknown,
	headers?: Record<string, string>,
) =>
	new Response(JSON.stringify(body), {
		status,
		headers: {
			"content-type": "application/json",
			"cache-control": "private, no-store",
			...headers,
		},
	});
