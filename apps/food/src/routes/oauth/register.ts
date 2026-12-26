import { oauthRegister } from "@lifewright/app/routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/oauth/register")({
	server: { handlers: oauthRegister },
});
