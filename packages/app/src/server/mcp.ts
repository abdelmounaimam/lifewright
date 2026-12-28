// The tools an app gives to the assistant. Each one is a name, a description written for the model, the
// arguments (zod) and what it does for the person who is asking:
//
//   const { defineTool } = toolKit<typeof tables>();
//   export const readLog = defineTool({
//     name: "read_log", description: "…", inputSchema: {}, annotations: READ,
//     run: async (_args, me) => data("3 entries today.", await logOf(me).list()),
//   });

import type { Schema } from "@lifewright/platform/db";
import {
	createToolKit,
	type McpTool,
	type Shape,
} from "@lifewright/platform/mcp";

import type { Caller } from "./index";

export { DELETE, READ, WRITE } from "@lifewright/platform/mcp";

type ToolResult = ReturnType<McpTool<unknown>["run"]>;

/** A tool of an app: the platform's, run for a Caller instead of a bare label. */
export type AppTool<T extends Schema, S extends Shape = Shape> = Omit<
	McpTool<unknown, S>,
	"run"
> & {
	run(
		args: Parameters<McpTool<unknown, S>["run"]>[0],
		me: Caller<T>,
	): ToolResult;
};

/** The tool kit bound to an app's tables. */
export const toolKit = <T extends Schema>() => ({
	/** Typed inside, erased outside: tools of every shape fit in one list. */
	defineTool: <S extends Shape>(tool: AppTool<T, S>) =>
		tool as unknown as AppTool<T>,
});

/**
 * The answers of a tool. `text`: a sentence. `data`: a sentence, then the same facts as JSON. `fail`: a
 * refusal the model reads and can recover from (nothing found, a bad day). A UserError thrown by the
 * service, or a check of zod that fails there, reaches the model in the same way: no try around it.
 */
export const { text, data, fail } = createToolKit<unknown>({
	forChat: (t) => t,
});
