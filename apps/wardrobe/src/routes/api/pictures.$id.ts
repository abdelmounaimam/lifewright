// GET /api/pictures/<id>?w=<width>: a picture of the person, at the width a screen needs; without `w`, as it is kept.
// `of`: someone they dress, whose outfit or piece it is. Never one of that person's own photos.

import { plainResponse } from "@lifewright/platform/http";
import { createFileRoute } from "@tanstack/react-router";

import { mayPicture } from "#/friends/access.server";
import { givePicture } from "#/pictures/files.server";
import { server } from "#/server/app.server";

export const Route = createFileRoute("/api/pictures/$id")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const owner = server.access.requestLabel(request);
				if (!owner) return plainResponse(401, "Sign in again.");
				const me = await server.as(owner);
				const of = new URL(request.url).searchParams.get("of");
				const from = of ? await mayPicture(me, of, params.id) : me;
				return from
					? givePicture(request, from, params.id)
					: plainResponse(404, "No such picture.");
			},
		},
	},
});
