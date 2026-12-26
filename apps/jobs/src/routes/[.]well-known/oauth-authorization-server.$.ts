import { authorizationServer } from "@lifewright/app/routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute(
	"/.well-known/oauth-authorization-server/$",
)({
	server: { handlers: authorizationServer },
});
