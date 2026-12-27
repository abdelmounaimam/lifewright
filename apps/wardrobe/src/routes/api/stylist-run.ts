// GET /api/stylist-run?run=<id>&after=<seq>: what happens in an answer, one event a line.

import { jsonResponse } from "@lifewright/platform/http";
import { createFileRoute } from "@tanstack/react-router";

import { server } from "#/server/app.server";
import { findRun, followRun } from "#/stylist/run.server";

export const Route = createFileRoute("/api/stylist-run")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const owner = server.access.requestLabel(request);
				if (!owner) return jsonResponse(401, { error: "Sign in again." });
				const q = new URL(request.url).searchParams;
				const me = await server.as(owner);
				const run = await findRun(me, q.get("run") ?? "");
				if (!run)
					return jsonResponse(404, {
						error: "This answer is not there any more.",
					});
				const after = Number(q.get("after"));
				return followRun(request, me, run, Number.isInteger(after) ? after : 0);
			},
		},
	},
});
