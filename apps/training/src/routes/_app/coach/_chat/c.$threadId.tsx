import { createFileRoute } from "@tanstack/react-router";

// Rendered by the chat layout, which reads the threadId param.
export const Route = createFileRoute("/_app/coach/_chat/c/$threadId")({
	component: () => null,
});
