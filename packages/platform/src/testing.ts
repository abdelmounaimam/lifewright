// For an app's tests only, never imported by app code: an MCP client connected in memory to a server
// built by createMcpServer (@lifewright/platform/mcp), and the text helpers its tests share. Each app's
// src/server/mcp/test-kit.ts builds on it with its tools and its fake service. Also the fake OpenID
// provider of Google sign-in (google/fake-provider.ts), for the tests of an app's wiring. And the
// database checks every app runs once (db/testing.ts): the owner and day rule, the schema drift test,
// the upgrade of a database of the old layout, a throwaway real Postgres database.

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export {
	freshPostgresDatabase,
	migrateLegacyLayout,
	ownerDayViolations,
	type OwnerColumn,
	publishedViewProblems,
	quietTables,
	schemaDrift,
	type SeedValues,
	seedEveryTable,
	snapshotRows,
	upgradeFromPublic,
	type UpgradeWhere,
} from "./db/testing";
export { type FakeProvider, startFakeProvider } from "./google/fake-provider";

/** A tool answer as the client reads it. */
export type ToolResult = {
	content: { type: string; text: string }[];
	isError?: boolean;
};

/** Text with its no-break spaces (U+00A0, U+202F) as plain spaces. */
export const sp = (x: string) => x.replace(/[  ]/g, " ");

/** The texts of an answer, no-break spaces as plain spaces. */
export const texts = (r: ToolResult) => r.content.map((c) => sp(c.text));

/**
 * A client connected in memory to `server`. `call` answers `{ error, out }`: whether the tool refused,
 * and its texts; `callTexts` answers the texts only.
 */
export async function connectInMemory(server: McpServer) {
	const [a, b] = InMemoryTransport.createLinkedPair();
	await server.connect(a);
	const client = new Client({ name: "test", version: "1.0.0" });
	await client.connect(b);
	const raw = async (name: string, args: Record<string, unknown>) =>
		(await client.callTool({ name, arguments: args })) as ToolResult;
	return {
		client,
		call: async (name: string, args: Record<string, unknown> = {}) => {
			const r = await raw(name, args);
			return { error: r.isError === true, out: texts(r) };
		},
		callTexts: async (name: string, args: Record<string, unknown> = {}) =>
			texts(await raw(name, args)),
		close: async () => {
			await client.close();
			await server.close();
		},
	};
}
