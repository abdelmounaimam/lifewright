// A conversation with the stylist, started from anywhere in the app.

import { useWrite } from "@lifewright/app/screen";
import { useNavigate } from "@tanstack/react-router";

import type { StylistContext } from "#/lib/contract";
import { useHome } from "#/lib/data";
import { sendToStylist } from "#/stylist/stylist.functions";

export const useStylist = () => useHome().stylist;

/** Sends the first message; the thread opens on the answer being written. */
export function useStartConversation() {
	const { run, busy } = useWrite();
	const navigate = useNavigate();
	const start = async (text: string, context?: StylistContext) => {
		const thread = await run(() => sendToStylist({ data: { text, context } }));
		if (thread)
			await navigate({
				to: "/stylist/$id",
				params: { id: thread.conversation.id },
			});
		return thread !== undefined;
	};
	return { start, busy };
}
