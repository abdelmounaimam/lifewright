import {
	crossSiteRefusal,
	jsonResponse,
	readJsonBody,
} from "@lifewright/platform/http";
import { createFileRoute } from "@tanstack/react-router";

import { restPayload, validId } from "#/lib/push";
import { server } from "#/server/app.server";
import { restKey, scheduler, wantsRest } from "#/server/rest-push.server";

// The rest timer's notification, one per device (its subscription endpoint). PUT: the rest ends in
// `inMs` (counted from now on the server clock, so the phone's clock never matters), replacing the
// device's rest pending. DELETE: no rest on this device. `seq` orders the device's requests: one sent
// before a newer one but arriving after it is ignored.
const json = jsonResponse;
const { readAccess } = server.access;
const { readSubs, vapid } = server.push;

const MAX_REST_MS = 30 * 60 * 1000;

export const Route = createFileRoute("/api/push/rest")({
	server: {
		handlers: {
			PUT: async ({ request }) => {
				const refused = crossSiteRefusal(request, { json: true });
				if (refused) return refused;
				const access = readAccess(request.headers.get("cookie"));
				if (!access) return json(401, { error: "Sign in again." });
				if (!vapid())
					return json(503, { error: "Notifications are off on the server." });
				const b = await readJsonBody(request);
				if (
					!b ||
					typeof b.endpoint !== "string" ||
					typeof b.seq !== "number" ||
					typeof b.inMs !== "number" ||
					!Number.isFinite(b.inMs) ||
					b.inMs > MAX_REST_MS
				)
					return json(400, { error: "Invalid rest" });
				const endpoint = b.endpoint;
				// only a device of this person, which asked for rest notifications
				if (
					!(await readSubs(access.label)).some(
						(s) => s.endpoint === endpoint && s.prefs.on,
					) ||
					!(await wantsRest(access.label))
				)
					return json(404, { error: "This device has no rest notifications." });
				const label = typeof b.label === "string" ? b.label.slice(0, 120) : "";
				const state = scheduler().schedule({
					key: restKey(access.label, endpoint),
					owner: access.label,
					endpoint,
					at: Date.now() + b.inMs,
					seq: b.seq,
					payload: restPayload(
						label,
						validId(b.workoutId) ? b.workoutId : undefined,
					),
				});
				return json(200, { state });
			},
			DELETE: async ({ request }) => {
				const refused = crossSiteRefusal(request, { json: true });
				if (refused) return refused;
				const access = readAccess(request.headers.get("cookie"));
				if (!access) return json(401, { error: "Sign in again." });
				const b = await readJsonBody(request);
				if (typeof b?.seq !== "number")
					return json(400, { error: "Invalid request" });
				if (!vapid()) return json(200, { cancelled: false });
				if (typeof b.endpoint !== "string")
					return json(400, { error: "Invalid request" });
				const endpoint = b.endpoint;
				const s = scheduler();
				const key = restKey(access.label, endpoint);
				// only a device of this person, or a rest still pending for it: an unknown endpoint would
				// otherwise leave an ordering entry behind in the schedule
				const known =
					s.pending().some((j) => j.key === key) ||
					(await readSubs(access.label)).some((x) => x.endpoint === endpoint);
				return json(200, { cancelled: known ? s.cancel(key, b.seq) : false });
			},
		},
	},
});
