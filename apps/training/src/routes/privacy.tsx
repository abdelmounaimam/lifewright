import { pageHead, Privacy } from "@lifewright/app/legal";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/privacy")({
	head: pageHead("Privacy"),
	component: () => (
		<Privacy>
			<p>
				If the coach answers inside the app, what you ask, and what is read in
				your log to answer, goes to Anthropic. A video plays from YouTube.
			</p>
		</Privacy>
	),
});
