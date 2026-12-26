import { createFileRoute } from "@tanstack/react-router";

import { server } from "#/server/app.server";
import { exportResponse } from "#/server/food/export.server";

// GET /api/export.csv: their log as a CSV file (one row per line), or their weigh-ins with ?kind=weights.
// Signed in only, their own data only, never cached (src/server/food/export.server.ts).
export const Route = createFileRoute("/api/export.csv")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const owner = server.access.requestLabel(request);
				if (!owner) return new Response("Sign in again.", { status: 401 });
				const kind = new URL(request.url).searchParams.get("kind");
				return exportResponse(await server.as(owner), kind);
			},
		},
	},
});
