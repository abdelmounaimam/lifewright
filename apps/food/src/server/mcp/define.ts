// The answers of the tools of this app: those of the frame, said for a chat.

import {
	data as dataOf,
	fail as failOf,
	text as textOf,
	toolKit,
} from "@lifewright/app/mcp";

import type { tables } from "#/db/schema";

export { DELETE, READ, WRITE } from "@lifewright/app/mcp";

export const { defineTool } = toolKit<typeof tables>();
export type FoodTool = ReturnType<typeof defineTool>;

/**
 * Some languages group thousands with U+202F, and some clients then read "1,830" as "1830": a chat gets
 * U+00A0 instead. Every tool answer goes through it.
 */
export const forChat = (t: string): string => t.replaceAll("\u202f", "\u00a0");

export const text = (t: string) => textOf(forChat(t));

/** A sentence, then the same facts as JSON. */
export const data = (summary: string, value: unknown) =>
	dataOf(forChat(summary), JSON.parse(forChat(JSON.stringify(value))));

/** A refusal the model reads and can relay. */
export const fail = (t: string) => failOf(forChat(t));
