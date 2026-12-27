// What a person answered, or did not yet. null is "not said yet" everywhere: a field left empty stays unknown, and is
// never written as "nothing".

export const NOT_SAID = "Not said yet";

/** One answer a line; nothing typed: not said. */
export function linesOf(text: string): string[] | null {
	const lines = text
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean)
		.slice(0, 30)
		.map((line) => line.slice(0, 120));
	return lines.length ? lines : null;
}

/** Only what differs from before: what was not touched stays as it was answered at setup, and follows it. */
export function changed<T extends object>(next: T, before: object): Partial<T> {
	const was = before as Record<string, unknown>;
	return Object.fromEntries(
		Object.entries(next).filter(
			([key, value]) =>
				JSON.stringify(value) !== JSON.stringify(was[key] ?? null),
		),
	) as Partial<T>;
}
