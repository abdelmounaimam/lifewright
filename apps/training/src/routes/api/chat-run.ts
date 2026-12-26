import {
	crossSiteRefusal,
	jsonResponse,
	readJsonBody,
} from "@lifewright/platform/http";
import { createFileRoute } from "@tanstack/react-router";

import { validId } from "#/lib/push";
import { server } from "#/server/app.server";
import { findRun, liveRun } from "#/server/chat-runs.server";

// A coach answer that keeps going without its request (see chat-runs.server.ts). GET ?thread=: the
// latest run of a conversation, its events so far. POST: the app went to the background or came back
// (back on screen, it follows the run again).
// DELETE: Stop (the only thing that aborts a run now).
const json = jsonResponse;
const { readAccess } = server.access;

async function ids(request: Request) {
	const b = await readJsonBody(request);
	return b && validId(b.threadId) && validId(b.msgId)
		? { threadId: b.threadId, msgId: b.msgId, visible: b.visible }
		: null;
}

export const Route = createFileRoute("/api/chat-run")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const access = readAccess(request.headers.get("cookie"));
				if (!access) return json(401, { error: "Sign in again." });
				const thread = new URL(request.url).searchParams.get("thread");
				if (!validId(thread)) return json(400, { error: "Invalid thread" });
				const run = await findRun(access.label, thread);
				return run ? json(200, run) : json(404, { error: "No answer stored" });
			},
			POST: async ({ request }) => {
				const refused = crossSiteRefusal(request, { json: true });
				if (refused) return refused;
				const access = readAccess(request.headers.get("cookie"));
				if (!access) return json(401, { error: "Sign in again." });
				const b = await ids(request);
				if (!b || typeof b.visible !== "boolean")
					return json(400, { error: "Invalid request" });
				const run = liveRun(access.label, b.threadId, b.msgId);
				if (run) {
					run.visible = b.visible;
					// on screen again, the app follows the run (its stream, or by fetching it): it shows the end
					if (b.visible) run.followed = true;
				}
				return json(200, { running: Boolean(run) });
			},
			DELETE: async ({ request }) => {
				const refused = crossSiteRefusal(request, { json: true });
				if (refused) return refused;
				const access = readAccess(request.headers.get("cookie"));
				if (!access) return json(401, { error: "Sign in again." });
				const b = await ids(request);
				if (!b) return json(400, { error: "Invalid request" });
				const run = liveRun(access.label, b.threadId, b.msgId);
				run?.controller.abort();
				return json(200, { stopped: Boolean(run) });
			},
		},
	},
});
