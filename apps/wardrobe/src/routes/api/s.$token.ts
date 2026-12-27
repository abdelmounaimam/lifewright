// The link to vote, for a visitor with no account. GET: its pictures and their pieces. POST: the visitor's vote.

import { createFileRoute } from "@tanstack/react-router";

import { castVote, openVote } from "#/friends/visitor.server";

export const Route = createFileRoute("/api/s/$token")({
	server: {
		handlers: {
			GET: ({ request, params }) => openVote(request, params.token),
			POST: ({ request, params }) => castVote(request, params.token),
		},
	},
});
