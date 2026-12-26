// What a failed server function tells the screen. Errors written for the person (UserError, signed
// out, and the domain errors an app names) reach it as they are; an input refused by a schema
// (ZodError) becomes a UserError with its first message; any other error (a database or network
// failure, a bug, a malformed call) is logged here and the screen gets one generic sentence: no SQL,
// stack or internal detail leaves the server. Used by the function middleware of the app's
// src/start.ts and by its MCP tools. Pure (no server import): start.ts loads it.

import { loggable } from "./loggable";

export const GENERIC_ERROR = "Something went wrong. Try again.";

/** Signed out, or the session expired: the screens read "sign in" and send the person to /signin. */
export class SignedOut extends Error {
	constructor() {
		super("Sign in again.");
		this.name = "SignedOut";
	}
}

/**
 * An error written for the person ("That food is gone."): the screens and the MCP tools show its
 * message as is. `code` lets a caller tell the cases apart. The domain throws it (or a subclass: the
 * name stays "UserError") for anything the person can act on.
 */
export class UserError extends Error {
	readonly code: "not_found" | "invalid" | "conflict" | "rate_limited";
	constructor(code: UserError["code"], message: string) {
		super(message);
		this.name = "UserError";
		this.code = code;
	}
}

type Issue = { message?: unknown; path?: unknown; code?: unknown };
const isIssueList = (x: unknown): x is Issue[] =>
	Array.isArray(x) &&
	x.length > 0 &&
	x.every(
		(i) => i !== null && typeof i === "object" && "message" in i && "path" in i,
	);

/**
 * The first message of a failed input check, when `err` is one: a ZodError (its `issues`), or what
 * TanStack Start throws for a Standard Schema failure (a plain Error whose message is the issues as
 * JSON). Matched by shape, so any copy of zod passes. null for any other error.
 */
export function validationMessage(err: Error): string | null {
	let issues: unknown = null;
	if (err.name === "ZodError")
		issues = (err as Error & { issues?: unknown }).issues;
	else if (err.name === "Error" && err.message.trimStart().startsWith("[")) {
		try {
			issues = JSON.parse(err.message);
		} catch {
			return null;
		}
	}
	if (!isIssueList(issues))
		return err.name === "ZodError" ? "Check what you entered." : null;
	// oxlint-disable-next-line typescript/no-base-to-string -- a message that is not text is shown as String() writes it
	const message = String(issues[0]?.message ?? "").trim();
	return message || "Check what you entered.";
}

/** The class name of a Seroval error (TanStack's wire format failing on a malformed or hostile call),
 * else null. Seroval's classes set no `name`: the constructor names on the prototype chain tell. */
export function serovalErrorName(err: Error): string | null {
	if (err.name.startsWith("Seroval")) return err.name;
	for (
		let p: unknown = Object.getPrototypeOf(err);
		p && p !== Error.prototype;
		p = Object.getPrototypeOf(p)
	) {
		const name = (p as { constructor?: { name?: unknown } }).constructor?.name;
		if (typeof name === "string" && name.startsWith("Seroval"))
			return (err.constructor as { name?: string }).name ?? name;
	}
	return null;
}

/**
 * The app's rule for errors: UserError and SignedOut, plus the names of its own domain errors
 * ("FoodError", "FinanceError"), are written for the person. Matched by name, not instanceof: a copy
 * of the class from another bundle (dev, SSR) must pass too.
 */
export function createErrorPolicy(domainErrors: readonly string[] = []) {
	const forThePerson = new Set(["UserError", "SignedOut", ...domainErrors]);

	/** Whether `err` is written for the person: its message may be shown (screens) or relayed (MCP). */
	const isForThePerson = (err: unknown): err is Error =>
		err instanceof Error && forThePerson.has(err.name);

	/** The error the client may see for `err`; anything not meant for the person is logged first. */
	function publicError(
		err: unknown,
		log: (...args: unknown[]) => void = console.error,
	): unknown {
		// a redirect (a Response) or notFound() (a plain object): TanStack's own control flow
		if (!(err instanceof Error)) return err;
		if (isForThePerson(err)) return err;
		// input refused by a server function's schema: the person can act on it, nothing failed
		const invalid = validationMessage(err);
		if (invalid !== null) return new UserError("invalid", invalid);
		// a payload the wire format refused: nothing failed on our side, one line without a stack
		const seroval = serovalErrorName(err);
		if (seroval !== null) {
			log(`[server function] malformed call refused (${seroval})`);
			return new Error(GENERIC_ERROR);
		}
		log("[server function]", loggable(err));
		return new Error(GENERIC_ERROR);
	}

	return { isForThePerson, publicError };
}

export type ErrorPolicy = ReturnType<typeof createErrorPolicy>;
