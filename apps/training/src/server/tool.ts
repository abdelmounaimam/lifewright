// One tool of the app, for the two who call it: the conversation in the app (agent.server.ts) and the assistant
// through the connector (mcp.server.ts). Each wraps the answer its own way.

import type { z } from "zod";

import type { UiBlock } from "#/lib/genui";

/** What a tool did: the facts for the model, one line for the list of steps, the card for the person. */
export type AppOutcome = {
	text: string;
	summary: string;
	ui?: UiBlock;
	error?: boolean;
};

export type LogTool = {
	name: string;
	description: string;
	inputSchema: z.ZodRawShape;
	run: (args: never) => Promise<AppOutcome>;
};

/** Typed inside, erased outside: tools of every shape fit in one list. */
export const tool = <S extends z.ZodRawShape>(
	name: string,
	description: string,
	inputSchema: S,
	run: (args: z.infer<z.ZodObject<S>>) => Promise<AppOutcome>,
): LogTool => ({ name, description, inputSchema, run });
