import { version } from "@lifewright/app/routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/version")({
	server: { handlers: version },
});
