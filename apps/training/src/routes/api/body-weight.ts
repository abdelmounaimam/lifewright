import { createFileRoute } from "@tanstack/react-router";

import { server } from "#/server/app.server";
import { bodyWeightSource } from "#/server/body-weight.server";
import { answer } from "#/server/owner-header.server";

// Where the signed in person's body weight comes from (src/gym/body-weight.ts): { from: "app" } on a
// database of the app's own (the screens use the logbook's weigh-ins), or { from: "food", weights }
// with the food app's weigh-ins when the database holds them. The answer names its owner
// (x-book-owner), like the logbook's: the phone keeps it with that person's copy only. Never cached.
export const Route = createFileRoute("/api/body-weight")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const access = server.access.readAccess(request.headers.get("cookie"));
				if (!access) return answer(401, { error: "Sign in again." });
				return answer(200, await bodyWeightSource(access.label), access.label);
			},
		},
	},
});
