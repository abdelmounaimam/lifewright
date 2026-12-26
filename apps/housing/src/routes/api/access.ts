import { access } from "@lifewright/app/routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/access")({
	server: { handlers: access },
});
