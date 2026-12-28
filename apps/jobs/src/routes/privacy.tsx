import { pageHead, Privacy } from "@lifewright/app/legal";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/privacy")({
	head: pageHead("Privacy"),
	component: () => (
		<Privacy>
			<p>
				Your own computer reads the offers, and your own assistant there sorts
				them. For that, the offers and the rules you gave go to the company
				behind it (Anthropic, for Claude).
			</p>
		</Privacy>
	),
});
