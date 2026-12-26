// The session gate of every server function call: without a valid access cookie the call is refused
// before its arguments are parsed, whatever its method. It runs twice in each app: first as a Nitro
// middleware (serverFnMiddleware of nitro.server.ts), before TanStack Start sees the request, then again
// in Start's first request middleware (the app's src/start.ts). Pure, for the tests.

import { plainResponse as plain } from "./json-body";

export const SERVER_FN_BASE = "/_serverFn/";

export type GateOptions = {
	/** who the access cookie says is signed in, or null (the access module's readAccess) */
	readAccess: (cookieHeader: string | null) => { label: string } | null;
	/**
	 * A further check on a signed in call, or null to let it through: an app may refuse a call
	 * from a page loaded for another owner than the cookie's (a 409, then the page reloads).
	 */
	check?: (request: Request, label: string) => Response | null;
};

/**
 * Whether `id` has the shape of a server function id: in a build, the sha256 hex of the function's
 * place in the code (plus `_2`, `_3` when two collide); in dev, base64url JSON (it starts with `eyJ`,
 * the encoding of `{"`). Anything else names no function.
 */
export function isServerFnId(id: string) {
	return (
		/^[0-9a-f]{64}(?:_\d{1,4})?$/.test(id) ||
		(id.length <= 2048 && /^eyJ[A-Za-z0-9_-]+$/.test(id))
	);
}

/** The gate of an app: its access cookie, and its own further check when it has one. */
export function createServerFnGate(o: GateOptions) {
	/**
	 * A plain 401 for a server function call without a session (or the answer of the app's own check),
	 * or null to let the request through. A plain response, not a thrown error: thrown there (or by an
	 * unknown id, a malformed payload), TanStack logs a full stack for every anonymous call, which
	 * anyone could use to flood the logs.
	 */
	function serverFnRefusal(
		request: Request,
		handlerType: "serverFn" | "router",
	): Response | null {
		if (handlerType !== "serverFn") return null;
		const access = o.readAccess(request.headers.get("cookie"));
		if (!access) return plain(401, "Sign in again.");
		return o.check?.(request, access.label) ?? null;
	}

	/**
	 * The answer that stops a /_serverFn/ request before TanStack Start handles it, or null to let it
	 * through: a plain 401 without a session, a plain 404 when the path names no function. Start throws
	 * on an empty id (`/_serverFn/`) before any of its middleware runs, and on an unknown one after,
	 * each time with a stack in the log and a 500.
	 */
	function serverFnGuard(request: Request): Response | null {
		const { pathname } = new URL(request.url);
		if (!pathname.startsWith(SERVER_FN_BASE)) return null;
		const signedOut = serverFnRefusal(request, "serverFn");
		if (signedOut) return signedOut;
		const id = pathname.slice(SERVER_FN_BASE.length).split("/")[0];
		return isServerFnId(id) ? null : plain(404, "Not found.");
	}

	return { serverFnRefusal, serverFnGuard };
}

export type ServerFnGate = ReturnType<typeof createServerFnGate>;

// ---- the payload ----

/** Seroval node types a call of this app carries: numbers, strings, constants (null, undefined,
 * booleans, -0, ±Infinity, NaN), references to a value already given (the same object twice), dates,
 * arrays and plain objects. Every server function takes plain data: anything else (maps, promises,
 * typed arrays, plugins) is not a call of this app. */
const NODE = {
	number: 0,
	string: 1,
	constant: 2,
	reference: 4,
	date: 5,
	array: 9,
	object: 10,
};
const MAX_NODES = 5000;
const MAX_DEPTH = 32;

const isIndex = (x: unknown): x is number =>
	typeof x === "number" && Number.isInteger(x) && x >= 0 && x < 1e6;

/**
 * Whether `json` (the parsed payload) is what TanStack Start's client sends for plain data: Seroval's
 * envelope `{ t: <node>, f: <features>, m: [<ids>] }` around a tree of the node types above, each well
 * formed, object keys strings, ids unique, a reference only to a value already complete (never an
 * ancestor: no cycle). Checked here because Start reads it before any function middleware, and a
 * payload it cannot read becomes a 500 with the parser's message and a stack in the log.
 */
export function isPlainPayload(json: unknown): boolean {
	if (json === null || typeof json !== "object" || Array.isArray(json))
		return false;
	const env = json as Record<string, unknown>;
	if (env.f !== undefined && !isIndex(env.f)) return false;
	if (env.m !== undefined && !(Array.isArray(env.m) && env.m.every(isIndex)))
		return false;
	const ids = new Set<number>();
	const done = new Set<number>();
	let nodes = 0;
	const node = (n: unknown, depth: number): boolean => {
		if (++nodes > MAX_NODES || depth > MAX_DEPTH) return false;
		if (n === null || typeof n !== "object" || Array.isArray(n)) return false;
		const o = n as Record<string, unknown>;
		const open = () => {
			if (!isIndex(o.i) || ids.has(o.i)) return false;
			ids.add(o.i);
			return true;
		};
		const close = (ok: boolean) => {
			if (ok) done.add(o.i as number);
			return ok;
		};
		switch (o.t) {
			case NODE.number:
				return typeof o.s === "number";
			case NODE.string:
				return typeof o.s === "string";
			case NODE.constant:
				return isIndex(o.s) && o.s <= 7;
			case NODE.reference:
				return isIndex(o.i) && done.has(o.i);
			case NODE.date:
				return close(
					open() && typeof o.s === "string" && !Number.isNaN(Date.parse(o.s)),
				);
			case NODE.array:
				return close(
					open() && Array.isArray(o.a) && o.a.every((x) => node(x, depth + 1)),
				);
			case NODE.object: {
				const p = o.p as { k?: unknown; v?: unknown } | null | undefined;
				return close(
					open() &&
						p !== null &&
						typeof p === "object" &&
						Array.isArray(p.k) &&
						Array.isArray(p.v) &&
						p.k.length === p.v.length &&
						p.k.every((k) => typeof k === "string") &&
						p.v.every((x) => node(x, depth + 1)),
				);
			}
			default:
				return false;
		}
	};
	return node(env.t, 0);
}

/**
 * A plain 400 for a server function call whose payload is not one this app sends (bad JSON, a Seroval
 * tree Start cannot read as plain data), or null to let it through. GET carries it in `?payload=`, POST
 * in a JSON body (read from a clone: the body is already capped by its declared length, body-limit.ts).
 * A call without a payload, or a form post, is left to Start. No stack, one line in the log.
 */
export async function serverFnPayloadRefusal(
	request: Request,
	log: (line: string) => void = console.warn,
): Promise<Response | null> {
	const { pathname, searchParams } = new URL(request.url);
	if (!pathname.startsWith(SERVER_FN_BASE)) return null;
	const method = request.method.toUpperCase();
	let text: string | null = null;
	if (method === "GET") text = searchParams.get("payload");
	else if (request.headers.get("content-type")?.includes("application/json"))
		text = await request
			.clone()
			.text()
			.catch(() => "");
	if (text === null) return null;
	let ok = false;
	try {
		ok = isPlainPayload(JSON.parse(text));
	} catch {
		ok = false;
	}
	if (ok) return null;
	log(
		`[server function] malformed call refused (${method} ${pathname.slice(0, 90)})`,
	);
	return plain(400, "That request was malformed.");
}
