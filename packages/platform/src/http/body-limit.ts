// The size cap of every request body, checked by the first request middleware (the app's src/start.ts)
// before anything reads the body: a server function parses its whole body into memory, so a body that
// declares more than its cap is refused at once (413), and a server function call that declares no
// length at all (a chunked upload) is refused too (411: browsers always send it). Other routes that
// accept a body without a declared length read it through readTextBody (json-body.ts), which cuts it
// off while it streams, or only after authentication. Pure, for the tests.

import { FORM_MAX, plainResponse } from "./json-body";

export { FORM_MAX };

/** Server function calls: their arguments are small JSON (the largest, the settings, is a few KB). */
export const SERVER_FN_MAX = 64 * 1024;
/** The MCP endpoint: one JSON-RPC call with a tool's arguments. */
export const MCP_MAX = 256 * 1024;
/** A whole backup coming back: read only once its token is checked. */
export const BACKUP_MAX = 200 * 1024 * 1024;
/** What a run on the person's computer found: read only once its token is checked. */
export const COMPUTER_MAX = 20 * 1024 * 1024;
/** One subject of distilled knowledge: read only once its token is checked. 500 videos and 15,000
 * statements weigh 10 MB, three times that in a script of three bytes a letter. */
export const KNOWLEDGE_MAX = 40 * 1024 * 1024;
/** A picture as a phone sends it (POST /api/files): read only for someone who is signed in. */
export const UPLOAD_MAX = 25 * 1024 * 1024;
/** Anything else. */
export const DEFAULT_MAX = 1024 * 1024;

export type HandlerType = "serverFn" | "router";

export type BodyLimitOptions = {
	/** paths capped at FORM_MAX, matched as prefixes ("/oauth/", "/api/access") */
	formPaths: readonly string[];
	/** exact paths with a cap of their own ("/api/mcp": MCP_MAX) */
	exact?: Readonly<Record<string, number>>;
	/** the cap of every other route (default DEFAULT_MAX): an app that takes photo uploads raises it */
	defaultMax?: number;
};

const NO_BODY = new Set(["GET", "HEAD", "OPTIONS"]);

/** A request that may carry a body (anything but GET, HEAD, OPTIONS). */
export const carriesBody = (method: string) =>
	!NO_BODY.has(method.toUpperCase());

/** The body caps of an app: which of its routes take a form, which a bigger body. */
export function createBodyLimits(o: BodyLimitOptions) {
	/** The cap of a request's body, in bytes. */
	function bodyCap(pathname: string, handlerType: HandlerType): number {
		if (handlerType === "serverFn") return SERVER_FN_MAX;
		const exact = o.exact?.[pathname];
		if (exact !== undefined) return exact;
		if (o.formPaths.some((p) => pathname.startsWith(p))) return FORM_MAX;
		return o.defaultMax ?? DEFAULT_MAX;
	}

	/**
	 * The status that refuses the request (413 over its cap, 411 a server function call without a
	 * declared length), or null when it may go on.
	 */
	function bodyRefusal(r: {
		method: string;
		pathname: string;
		handlerType: HandlerType;
		contentLength: string | null;
	}): 411 | 413 | null {
		const declared = r.contentLength?.trim();
		if (declared && /^\d+$/.test(declared)) {
			// compared as a number only when it is short enough to be exact
			if (
				declared.length > 15 ||
				Number(declared) > bodyCap(r.pathname, r.handlerType)
			)
				return 413;
			return null;
		}
		if (r.handlerType === "serverFn" && carriesBody(r.method)) return 411;
		return null;
	}

	/**
	 * The answer that refuses `request` before its body is read, or null when it may go on.
	 * `connection: close` stops the rest of a refused upload instead of reading it to keep the connection.
	 */
	function refuseBody(
		request: Request,
		pathname: string,
		handlerType: HandlerType,
	): Response | null {
		const status = bodyRefusal({
			method: request.method,
			pathname,
			handlerType,
			contentLength: request.headers.get("content-length"),
		});
		if (!status) return null;
		return plainResponse(
			status,
			status === 413 ? "Request body too large" : "Length required",
			{ connection: "close" },
		);
	}

	return { bodyCap, bodyRefusal, refuseBody };
}

export type BodyLimits = ReturnType<typeof createBodyLimits>;
