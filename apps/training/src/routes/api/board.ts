import { createFileRoute } from "@tanstack/react-router";

import { handleBoard } from "#/server/board.server";

// The leaderboards (src/server/board.server.ts): GET the signed in person's membership and the boards
// as they may see them, PUT { name, sex } to join or change them, DELETE to leave. The owner comes from
// the session cookie only. Never cached; every answer names its owner (x-book-owner).
export const Route = createFileRoute("/api/board")({
	server: {
		handlers: {
			GET: ({ request }) => handleBoard(request),
			PUT: ({ request }) => handleBoard(request),
			DELETE: ({ request }) => handleBoard(request),
		},
	},
});
