import {
	crossSiteRefusal,
	jsonResponse,
	loggable,
	readTextBody,
} from "@lifewright/platform/http";
import { createFileRoute } from "@tanstack/react-router";

import { chatIsOn } from "#/env.server";
import type { ChatEvent, ChatRequest, RateLimited } from "#/lib/protocol";
import { validId } from "#/lib/push";
import { runAgent } from "#/server/agent.server";
import { server } from "#/server/app.server";
import { beginRun, endRun, recordEvent } from "#/server/chat-runs.server";
import { startAnswer } from "#/server/limits.server";
import { claimedOwnerMatches } from "#/server/owner-header.server";

const json = jsonResponse;
/** the logbook rides along: a few hundred KB after years of training, never more */
const MAX_BODY = 4_000_000;

export const Route = createFileRoute("/api/chat")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				const refused = crossSiteRefusal(request, { json: true });
				if (refused) return refused;
				const access = server.access.readAccess(request.headers.get("cookie"));
				if (!access) return json(401, { error: "Sign in again." });
				if (!chatIsOn())
					return json(503, {
						error: "The conversation in the app needs an Anthropic key.",
					});
				// the logbook rides along: it must be this person's copy (someone else may have signed in on
				// this browser since the page loaded)
				if (!claimedOwnerMatches(request, access.label))
					return json(409, {
						error:
							"Someone else signed in on this browser. Reload the app to continue.",
					});
				const raw = await readTextBody(request, MAX_BODY);
				if (raw == null) return json(413, { error: "Request too large." });
				let body: ChatRequest;
				try {
					body = JSON.parse(raw) as ChatRequest;
				} catch {
					return json(400, { error: "Invalid request" });
				}
				const message = (body.message ?? "").trim();
				if (!message) return json(400, { error: "Empty message" });
				if (message.length > 4000)
					return json(413, {
						error: "Message too long (4,000 characters max).",
					});
				const me = await server.as(access.label);
				const start = startAnswer(access.label);
				if (!("meter" in start))
					return json(429, {
						error: start.message,
						code: "rate_limited",
						retryAt: start.retryAt,
					} satisfies RateLimited);
				const { meter } = start;

				// A message the app identifies (conversation and message ids) keeps running when the client goes
				// away (phone locked, signal lost): it is stored and fetched later, and only Stop aborts it, through
				// /api/chat-run. The per message budget (MAX_TURN_USD in runAgent) still bounds what it spends.
				// Without ids, the agent stops as soon as the client goes away.
				const run =
					validId(body.threadId) && validId(body.msgId)
						? beginRun({
								owner: access.label,
								threadId: body.threadId,
								msgId: body.msgId,
								title:
									typeof body.title === "string"
										? body.title.slice(0, 200)
										: "",
								visible: body.visible !== false,
							})
						: null;
				const ac = run?.controller ?? new AbortController();
				const detach = () => {
					if (run) run.attached = false;
					else ac.abort();
				};
				request.signal.addEventListener("abort", detach, { once: true });
				const encoder = new TextEncoder();
				const stream = new ReadableStream<Uint8Array>({
					cancel() {
						detach();
					},
					async start(controller) {
						const send = (e: ChatEvent) => {
							if (run && !run.attached) return;
							try {
								controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
							} catch {
								// client went away
								detach();
							}
						};
						const ping = setInterval(() => {
							try {
								controller.enqueue(encoder.encode("\n"));
							} catch {
								clearInterval(ping);
							}
						}, 15000);
						try {
							for await (const e of runAgent({
								message,
								me,
								sessionId: body.sessionId,
								history: Array.isArray(body.history)
									? body.history.slice(-8)
									: [],
								context:
									typeof body.context === "string"
										? body.context.slice(0, 12000)
										: undefined,
								book: body.book,
								lastPlan: body.lastPlan,
								choices: body.choices,
								today: typeof body.today === "string" ? body.today : undefined,
								signal: ac.signal,
								spent: meter.add,
							})) {
								if (ac.signal.aborted) break;
								if (run) recordEvent(run, e);
								send(e);
							}
						} catch (err) {
							console.error("[chat]", loggable(err));
							const e: ChatEvent = {
								type: "error",
								message: "Something went wrong on our side.",
								retryable: true,
							};
							if (run) recordEvent(run, e);
							send(e);
						} finally {
							meter.end();
							if (run) endRun(run);
							clearInterval(ping);
							try {
								controller.close();
							} catch {}
						}
					},
				});
				return new Response(stream, {
					headers: {
						"content-type": "application/x-ndjson; charset=utf-8",
						"cache-control": "no-cache, no-transform",
						"x-accel-buffering": "no",
					},
				});
			},
		},
	},
});
