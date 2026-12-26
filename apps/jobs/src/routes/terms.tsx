import { pageHead, Terms } from "@lifewright/app/legal";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/terms")({
	head: pageHead("Terms"),
	component: Terms,
});
