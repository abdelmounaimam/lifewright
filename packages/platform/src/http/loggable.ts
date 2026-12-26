// An error as it may be written to a log. A failed query carries the values it was given: what a person
// wrote about their meals, their money, their health. A log keeps what helps to find the bug (the name,
// the query, the reason, where), never the values.

/** The first line of a message, without the values that Drizzle adds under it ("params: ..."). */
const reason = (err: Error) => err.message.split(/\n\s*params:/)[0].trim();

export function loggable(err: unknown): string {
	if (!(err instanceof Error)) return typeof err;
	const code = (err as { code?: unknown }).code;
	const lines = [
		`${err.name}${typeof code === "string" ? ` ${code}` : ""}: ${reason(err)}`,
	];
	// the stack repeats the message: only the places are kept
	const places = (err.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l));
	lines.push(...places.slice(0, 12));
	if (err.cause !== undefined) lines.push(`because of ${loggable(err.cause)}`);
	return lines.join("\n");
}
