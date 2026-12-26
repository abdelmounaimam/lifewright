import { live } from "@lifewright/app/routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/live")({
	server: { handlers: live },
});
