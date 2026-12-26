import { createFileRoute, Navigate, useParams } from "@tanstack/react-router";

import { ChatApp } from "#/components/chat-app";
import { useCoach } from "#/lib/coach";

// One layout for "/coach/new" and "/coach/c/$threadId": the chat (and the composer, with its focus and
// draft) stays mounted when the first message turns the new chat into a conversation.
export const Route = createFileRoute("/_app/coach/_chat")({
	component: ChatLayout,
});

function ChatLayout() {
	const { threadId } = useParams({ strict: false }) as { threadId?: string };
	const { chat } = useCoach();
	// nothing answers here: the home says where to ask
	if (!chat && !threadId) return <Navigate to="/coach" replace />;
	return <ChatApp threadId={threadId} />;
}
