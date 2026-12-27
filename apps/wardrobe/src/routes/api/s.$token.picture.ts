// GET /api/s/<token>/picture?outfit=<id>&w=<width>: one of the pictures of a link, while it is open.

import { createFileRoute } from "@tanstack/react-router";

import { votePicture } from "#/friends/visitor.server";

export const Route = createFileRoute("/api/s/$token/picture")({
	server: {
		handlers: {
			GET: ({ request, params }) => votePicture(request, params.token),
		},
	},
});
