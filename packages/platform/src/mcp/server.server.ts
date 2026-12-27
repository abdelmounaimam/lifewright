// The MCP transport: the app's /api/mcp route, stateless Streamable HTTP. Each request is authenticated
// (OAuth bearer token, oauth.server.ts), gets a fresh McpServer with every tool of the app bound to the
// caller, and is answered as JSON. Nothing here knows any tool.
//
// An app whose tools are not written with the tool kit (generated from another schema library, such
// as a ts-rest contract on zod 3) gives `build` instead of `tools`: it builds its own
// server for the caller, or answers a Response of its own (an account that may not use its tools).
// Authentication, the rate limit, the transport and the CORS headers stay the same.

import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";

import { loggable } from "../http/loggable";
import {
	createErrorPolicy,
	type ErrorPolicy,
	validationMessage,
} from "../http/server-fn-errors";
import type { PlatformOAuth } from "../oauth.server";
import type { McpTool, ToolContext } from "./define";

/** Calls per label over 10 minutes: plenty for a conversation, a stop for a runaway loop. */
const CALLS_PER_10_MIN = 240;

/** What the transport needs of a server an app builds itself (McpServer and the low-level Server both are). */
export type McpServerLike = Pick<Server, "connect" | "close">;

type McpServerOptions<D> = {
	/** the server's name and version, as clients list them */
	name: string;
	version: string;
	/** what the model is told about the app (its rules, its tone, which tool for what), or told to one caller */
	instructions: string | ((label: string) => string | Promise<string>);
	getDb: () => Promise<D>;
	oauth: Pick<
		PlatformOAuth,
		"json" | "labelForToken" | "preflight" | "unauthorized"
	>;
	/** which errors are written for the person; left out: UserError alone */
	errors?: Pick<ErrorPolicy, "isForThePerson">;
} & (
	| {
			/** the tools, or how to know them now, for one caller: an app may have more once it holds
			 * something, and none about what this person did not ask for */
			tools: McpTool<D>[] | ((label: string) => Promise<McpTool<D>[]>);
			build?: never;
	  }
	| {
			tools?: never;
			/** the app's own server for this caller, or the answer that refuses them */
			build: (ctx: ToolContext<D>) => Promise<McpServerLike | Response>;
	  }
);

export function createMcpServer<D>(o: McpServerOptions<D>) {
	const { isForThePerson } = o.errors ?? createErrorPolicy();
	/** What the model may read of an error: "Choose one of the times." is an answer it can act on. */
	const refusal = (err: unknown) =>
		isForThePerson(err)
			? err.message
			: err instanceof Error
				? validationMessage(err)
				: null;
	const calls = new Map<string, number[]>();
	function rateOk(label: string, now = Date.now()) {
		const recent = (calls.get(label) ?? []).filter((t) => now - t < 600_000);
		if (recent.length >= CALLS_PER_10_MIN) return false;
		recent.push(now);
		calls.set(label, recent);
		return true;
	}

	/** An MCP server with the tools bound to one caller. */
	async function buildServer(ctx: ToolContext<D>) {
		const server = new McpServer(
			{ name: o.name, version: o.version },
			{
				instructions:
					typeof o.instructions === "string"
						? o.instructions
						: await o.instructions(ctx.label),
			},
		);
		const tools =
			typeof o.tools === "function"
				? await o.tools(ctx.label)
				: (o.tools ?? []);
		const seen = new Set<string>();
		for (const t of tools) {
			if (seen.has(t.name)) throw new Error(`[mcp] two tools named ${t.name}`);
			seen.add(t.name);
			server.registerTool(
				t.name,
				{
					title: t.title,
					description: t.description,
					// strict: an argument the tool does not know ("q" for "text", "day" for "date") is refused
					// with its name, never silently dropped
					inputSchema: z.strictObject(t.inputSchema),
					annotations: t.annotations,
				},
				// the SDK has parsed the arguments against inputSchema already
				(async (args: unknown) => {
					try {
						return await t.run(args as never, ctx);
					} catch (err) {
						const text = refusal(err);
						if (text === null) console.error(`[mcp] ${t.name}`, loggable(err));
						return {
							content: [
								{
									type: "text",
									text:
										text ?? `${t.name} failed on the server. Try again later.`,
								},
							],
							isError: true,
						};
					}
				}) as never,
			);
		}
		return server;
	}

	/** One MCP request: authenticate, build the tools for the caller, answer. */
	async function handleMcp(request: Request): Promise<Response> {
		if (request.method === "OPTIONS") return o.oauth.preflight();
		const auth = request.headers.get("authorization");
		const label = await o.oauth.labelForToken(auth, request);
		if (!label) return o.oauth.unauthorized(request, Boolean(auth));
		if (!rateOk(label))
			return o.oauth.json(
				429,
				{ error: "Too many calls" },
				{ "retry-after": "60" },
			);
		const ctx = { label, db: await o.getDb(), request };
		const server = o.build ? await o.build(ctx) : await buildServer(ctx);
		if (server instanceof Response) return server;
		const transport = new WebStandardStreamableHTTPServerTransport({
			sessionIdGenerator: undefined,
			enableJsonResponse: true,
		});
		await server.connect(transport);
		try {
			const res = await transport.handleRequest(request);
			// browser-based clients (MCP Inspector) read the answer from another origin
			res.headers.set("access-control-allow-origin", "*");
			res.headers.set(
				"access-control-expose-headers",
				"www-authenticate, mcp-session-id",
			);
			return res;
		} finally {
			// stateless: nothing to keep once the answer is built
			void server.close();
		}
	}

	return { buildServer, handleMcp };
}
