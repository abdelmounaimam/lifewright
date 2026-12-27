// A link to vote, for anyone who has it: no account, nothing of the app around it.

import { pageHead } from "@lifewright/app/legal";
import { createFileRoute } from "@tanstack/react-router";

import { SharePublic } from "#/screens/share-public";

export const Route = createFileRoute("/s/$token")({
	head: pageHead("Your vote"),
	component: Page,
});

function Page() {
	const { token } = Route.useParams();
	return <SharePublic key={token} token={token} />;
}
