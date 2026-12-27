// POST /api/upload?to=reference|draft|piece: one picture, its bytes as the body (src/lib/pictures.ts).

import { UserError } from "@lifewright/app/server";
import {
	crossSiteRefusal,
	jsonResponse,
	loggable,
	readBody,
} from "@lifewright/platform/http";
import { createFileRoute } from "@tanstack/react-router";

import { profileOf } from "#/profile/profile.server";
import { RACK_LIMITS } from "#/rack/contract";
import { rackOf } from "#/rack/rack.server";
import { server } from "#/server/app.server";
import type { Me } from "#/server/me";

async function keep(me: Me, q: URLSearchParams, bytes: Uint8Array) {
	switch (q.get("to")) {
		case "reference":
			return profileOf(me).addPhoto(Number(q.get("slot")), bytes);
		case "draft":
			return rackOf(me).draftFromPicture(bytes, q.get("draft") ?? undefined);
		case "piece":
			return rackOf(me).addPhoto(
				q.get("piece") ?? "",
				bytes,
				q.get("colour") ?? undefined,
			);
		default:
			throw new UserError("invalid", "A picture of what?");
	}
}

export const Route = createFileRoute("/api/upload")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				const refused = crossSiteRefusal(request, { json: false });
				if (refused) return refused;
				const owner = server.access.requestLabel(request);
				if (!owner) return jsonResponse(401, { error: "Sign in again." });
				const me = await server.as(owner);
				const q = new URL(request.url).searchParams;
				try {
					// said before a photo of someone is read at all
					if (q.get("to") === "reference") await profileOf(me).mustBeAdult();
					const bytes = await readBody(request, RACK_LIMITS.uploadBytes);
					if (!bytes)
						return jsonResponse(413, {
							error: "This picture is too big: 20 MB at most.",
						});
					return jsonResponse(200, await keep(me, q, bytes));
				} catch (err) {
					if (err instanceof UserError)
						return jsonResponse(400, { error: err.message });
					console.error("[upload]", loggable(err));
					return jsonResponse(500, {
						error: "The picture did not go through. Try again.",
					});
				}
			},
		},
	},
});
