import { pageHead, Privacy } from "@lifewright/app/legal";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/privacy")({
	head: pageHead("Privacy"),
	component: Privacy,
});
