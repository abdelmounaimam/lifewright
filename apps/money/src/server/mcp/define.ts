// The answers of the tools of this app: those of the frame, said for a chat.

import { data as dataOf, fail as failOf } from "@lifewright/app/mcp";
import { toolKit } from "@lifewright/app/mcp";

import type { tables } from "#/db/schema";

export { DELETE, READ, WRITE } from "@lifewright/app/mcp";

export const { defineTool } = toolKit<typeof tables>();
export type MoneyTool = ReturnType<typeof defineTool>;

/**
 * The engine's words for the app's screens, said for a chat: the assistant has no card to point to, so "the
 * shortfall card" becomes "the shortfall advice". Every tool answer goes through it.
 */
export const forChat = (t: string): string =>
	t.replaceAll("the shortfall card", "the shortfall advice");

/** A sentence, then the same facts as JSON. */
export const data = (summary: string, value: unknown) =>
	dataOf(forChat(summary), JSON.parse(forChat(JSON.stringify(value))));

/** A refusal the model reads and can relay. */
export const fail = (t: string) => failOf(forChat(t));
