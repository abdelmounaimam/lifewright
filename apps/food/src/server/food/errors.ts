// The food domain's typed error: its message reaches the person as is (screens and tools): app.server.ts
// names it in personErrors. `code` lets a caller tell the cases apart.
export type FoodErrorCode =
	| "not_found"
	| "invalid"
	| "incomplete"
	| "conflict"
	| "unavailable"
	| "rate_limited";

export class FoodError extends Error {
	readonly code: FoodErrorCode;
	constructor(code: FoodErrorCode, message: string) {
		super(message);
		this.name = "FoodError";
		this.code = code;
	}
}

export const isFoodError = (err: unknown): err is FoodError =>
	err instanceof Error && err.name === "FoodError";

/** Open Food Facts down or rate limited: the source's SourceUnavailable (matched by name, a copy from
 * another bundle passes too) or the FoodError the service turns it into. The one test every caller
 * (catalog, MCP tools) uses. */
export const isUnavailable = (err: unknown): boolean =>
	err instanceof Error &&
	(err.name === "SourceUnavailable" ||
		(isFoodError(err) && err.code === "unavailable"));
