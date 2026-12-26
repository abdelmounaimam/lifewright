// get_status: is the connection up, and who is signed in.

import { BUILD } from "@lifewright/app/server";

import { data, defineTool, READ } from "../define";
import type { Kit } from "./present";

export const getStatus = ({ app }: Kit) =>
	defineTool({
		name: "get_status",
		title: `${app} status`,
		description: `Health of ${app}: version and build time, database status, the time zone used for months and weeks, and who is signed in. Only to check the connection works: for their money, use get_overview.`,
		inputSchema: {},
		annotations: READ,
		run: async (_args, me) => {
			// read late: the app's server is made with these tools
			const { server } = await import("#/server/app.server");
			const database = await server.dbHealth();
			const kind = await server.getDatabase().then(
				(d) => d.kind,
				() => null,
			);
			return data(
				`${app} ${BUILD.id}, database ${database}${kind ? ` (${kind})` : ""}, signed in as ${me.owner}.`,
				{
					app,
					version: BUILD.id,
					builtAt: new Date(BUILD.builtAt).toISOString(),
					commit: BUILD.sha ?? null,
					database,
					databaseKind: kind,
					timeZone: me.timeZone,
					signedInAs: me.owner,
				},
			);
		},
	});
