import { oauthAuthorize } from "@lifewright/app/routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/oauth/authorize")({
	server: { handlers: oauthAuthorize },
});
