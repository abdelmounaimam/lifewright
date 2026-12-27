import { Privacy, pageHead } from "@lifewright/app/legal";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/privacy")({
	head: pageHead("Privacy"),
	component: () => (
		<Privacy>
			<p>
				To make a picture of you, or to read a photo you add, that photo and the
				pieces go to the company whose key you gave for pictures. If the stylist
				answers inside the app, what you write, and what is read of your rack to
				answer, goes to Anthropic. Without these keys, nothing goes there.
			</p>
		</Privacy>
	),
});
