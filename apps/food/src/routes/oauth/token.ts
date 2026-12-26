import { oauthToken } from "@lifewright/app/routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/oauth/token")({
	server: { handlers: oauthToken },
});
