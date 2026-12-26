// What an MCP tool is: a name, a description for the model, a zod input shape, and a handler that gets
// the parsed arguments and the caller (access label, the app's database). The transport
// (server.server.ts) registers every tool the app lists: adding a tool never touches it. Each app binds
// the kit to its database type and its words for a chat in src/server/mcp/define.ts.

import type {
	CallToolResult,
	ToolAnnotations,
} from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";

export type ToolContext<D> = {
	/** the access label the OAuth token stands for: whose data this is */
	label: string;
	db: D;
	request: Request;
};

export type Shape = z.ZodRawShape;

export type McpTool<D, S extends Shape = Shape> = {
	/** snake_case, unique: what the model calls */
	name: string;
	title?: string;
	/** for the model: what it does, when to call it, what it returns */
	description: string;
	/** the arguments, as a zod shape ({} for none) */
	inputSchema: S;
	/** readOnlyHint for reads, destructiveHint for deletes: clients ask the person before a write */
	annotations?: ToolAnnotations;
	run(
		args: z.infer<z.ZodObject<S>>,
		ctx: ToolContext<D>,
	): Promise<CallToolResult> | CallToolResult;
};

/**
 * The answer kit of an app's tools, its database type `D` bound. `forChat` turns the engine's words
 * for the app's screens into words for a chat (ChatGPT and Claude have no card to point to); every
 * tool answer goes through it.
 */
export function createToolKit<D>(o: { forChat: (t: string) => string }) {
	const { forChat } = o;
	return {
		forChat,
		/** Typed in, erased out: the app's tools.ts holds tools of every shape in one array. */
		defineTool: <S extends Shape>(tool: McpTool<D, S>) =>
			tool as unknown as McpTool<D>,
		/** A text answer. */
		text: (t: string): CallToolResult => ({
			content: [{ type: "text", text: forChat(t) }],
		}),
		/** A text answer and the same data as JSON (structured clients read the second). */
		data: (summary: string, value: unknown): CallToolResult => ({
			content: [
				{ type: "text", text: forChat(summary) },
				{ type: "text", text: forChat(JSON.stringify(value, null, 2)) },
			],
		}),
		/** A refusal the model reads and can recover from (bad input, nothing found). */
		fail: (t: string): CallToolResult => ({
			content: [{ type: "text", text: forChat(t) }],
			isError: true,
		}),
	};
}

export const READ: ToolAnnotations = {
	readOnlyHint: true,
	openWorldHint: false,
};
export const WRITE: ToolAnnotations = {
	readOnlyHint: false,
	destructiveHint: false,
	openWorldHint: false,
};
export const DELETE: ToolAnnotations = {
	readOnlyHint: false,
	destructiveHint: true,
	openWorldHint: false,
};
