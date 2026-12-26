import { protectedResource } from "@lifewright/app/routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/.well-known/oauth-protected-resource/$")(
	{
		server: { handlers: protectedResource },
	},
);
