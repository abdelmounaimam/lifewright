// The conversations of the coach tab as the model needs them to go on (table agent_sessions): the
// messages exchanged with it, tools and their results included. A session id comes back from the
// browser, so it is only a claim: a session goes on for its owner alone, never for someone who learned
// the id. Bodies go after a month: the app then sends its own history with the message.

import type { Anthropic } from "@lifewright/chat";
import { and, eq, lt } from "drizzle-orm";

import { agentSessions } from "#/db/schema";

import { server } from "./app.server";

const KEEP_DAYS = 30;
/** past this size a conversation starts again from the history the app sends */
const MAX_BYTES = 400_000;

/** The messages of a session of this person, or null: unknown, too old, or someone else's. */
export async function loadSession(
	sessionId: string,
	owner: string,
): Promise<Anthropic.MessageParam[] | null> {
	const db = await server.getDb();
	const [row] = await db
		.select({ messages: agentSessions.messages })
		.from(agentSessions)
		.where(
			and(
				eq(agentSessions.sessionId, sessionId),
				eq(agentSessions.owner, owner),
			),
		);
	return Array.isArray(row?.messages)
		? (row.messages as Anthropic.MessageParam[])
		: null;
}

/**
 * Keeps a session. The first owner stays: an id that belongs to someone else is never written over
 * (false).
 */
export async function saveSession(
	sessionId: string,
	owner: string,
	messages: Anthropic.MessageParam[],
): Promise<boolean> {
	const db = await server.getDb();
	if (JSON.stringify(messages).length > MAX_BYTES) {
		await db
			.delete(agentSessions)
			.where(
				and(
					eq(agentSessions.sessionId, sessionId),
					eq(agentSessions.owner, owner),
				),
			);
		return true;
	}
	const rows = await db
		.insert(agentSessions)
		.values({ sessionId, owner, messages })
		.onConflictDoUpdate({
			target: agentSessions.sessionId,
			set: { messages, updatedAt: new Date() },
			setWhere: eq(agentSessions.owner, owner),
		})
		.returning({ id: agentSessions.sessionId });
	return rows.length > 0;
}

/** Drops the sessions nobody went back to for a month. */
export async function purgeSessions() {
	const db = await server.getDb();
	await db
		.delete(agentSessions)
		.where(
			lt(
				agentSessions.updatedAt,
				new Date(Date.now() - KEEP_DAYS * 24 * 3600 * 1000),
			),
		);
}
