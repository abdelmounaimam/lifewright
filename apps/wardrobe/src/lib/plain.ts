/**
 * A text as the database can hold it: Postgres refuses the character 0, and half of a pair that makes one character.
 * Everything that is written goes through here (src/db/schema.ts).
 */
export const storable = (s: string) =>
	s.replaceAll("\0", "").replace(/\p{Surrogate}/gu, "\ufffd");
