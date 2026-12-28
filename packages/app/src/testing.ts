// What an app's tests need (node --test, the database in memory). Never imported by app code.
//
//   test("the database is what the code says", async () => {
//     assert.deepEqual(await databaseProblems(server, { views: [dailyCounts] }), []);
//   });
//   const assistant = await connectTools(server, "alex");
//   const { error, out } = await assistant.call("read_log");

import type { Schema } from "@lifewright/platform/db";
import { createMcpServer, type McpTool } from "@lifewright/platform/mcp";
import {
	connectInMemory,
	ownerDayViolations,
	publishedViewProblems,
	quietTables,
	schemaDrift,
} from "@lifewright/platform/testing";

import type { AppServer, Caller } from "./server/index";
import type { AppTool } from "./server/mcp";

export {
	type FakeProvider,
	freshPostgresDatabase,
	startFakeProvider,
} from "@lifewright/platform/testing";

/** The frame's tables that belong to no single owner, or say it another way. */
const FRAME_WITHOUT_OWNER = {
	app_meta: "server state, one value per key",
	oauth_clients: "assistants that registered themselves, shared by everyone",
	oauth_codes: "bound to an access label (column label), single use",
	oauth_tokens: "bound to an access label (column label), checked on every use",
	knowledge_packs: "the app's own: everyone who uses it reads the same",
	erased_files: "names of pictures that are gone, for the backups",
	stored_bytes: "bytes under their sha256: stored_files says whose they are",
};
const FRAME_QUIET = [
	...Object.keys(FRAME_WITHOUT_OWNER),
	"push_subscriptions",
	"stored_files",
];

/**
 * What is wrong with the app's real, migrated database, in words; empty when nothing is:
 * - a table or a column that src/db/schema.ts describes differently from the migrations;
 * - a table without an owner, a day that is not YYYY-MM-DD text;
 * - a table whose writes no open screen follows (`SELECT live_table('…')` is missing);
 * - a view that is not published, or not as declared;
 * - a view that reads the knowledge of the app: it would leave the app through it.
 * `withoutOwner` and `quiet` name the exceptions, each with its reason.
 */
export async function databaseProblems<T extends Schema>(
	server: AppServer<T>,
	o: {
		views?: Parameters<typeof publishedViewProblems>[1];
		withoutOwner?: Record<string, string>;
		quiet?: Record<string, string>;
	} = {},
): Promise<string[]> {
	const d = await server.getDatabase();
	const quiet = await quietTables(d);
	const showing = await d.runner.transaction((tx) =>
		tx.query<{ name: string }>(
			`SELECT DISTINCT view_name AS name FROM information_schema.view_table_usage
			  WHERE table_schema = $1 AND table_name = 'knowledge_packs'`,
			[d.schema],
		),
	);
	const silent = new Set([...FRAME_QUIET, ...Object.keys(o.quiet ?? {})]);
	return [
		...(await schemaDrift(d, server.tables)),
		...(await ownerDayViolations(d, {
			...FRAME_WITHOUT_OWNER,
			...o.withoutOwner,
		})),
		...(await publishedViewProblems(d, o.views ?? [])),
		...showing.map(
			({ name }) =>
				`${name}: a published view never reads knowledge_packs, nobody agreed to that`,
		),
		...quiet
			.filter((t) => !silent.has(t))
			.map((t) => `${t}: open screens never hear of its writes (live_table)`),
	];
}

/** The assistant's side of the connector, in memory, signed in as `owner`: `call(tool, arguments)`. */
export const connectTools = async <T extends Schema>(
	server: AppServer<T>,
	owner: string,
) =>
	connectInMemory(
		await server.buildMcpServer({
			label: owner,
			db: await server.getDb(),
			request: new Request("http://localhost/api/mcp"),
		}),
	);

/**
 * The same with a list of tools and the person they run for, for tools that are tested on something else than
 * the app's database (a service made of fixed answers). What arrives is checked as the real connector
 * checks it.
 */
export async function connectToolList<T extends Schema>(
	tools: readonly AppTool<T>[],
	me: Partial<Caller<T>> = {},
) {
	const { buildServer } = createMcpServer<unknown>({
		name: "test",
		version: "1.0.0",
		instructions: "",
		getDb: async () => undefined,
		oauth: {} as never,
		tools: tools.map((t): McpTool<unknown> => ({
			...t,
			run: (args) => t.run(args, me as Caller<T>),
		})),
	});
	return connectInMemory(
		await buildServer({
			label: me.owner ?? "me",
			db: undefined,
			request: new Request("http://localhost/api/mcp"),
		}),
	);
}
