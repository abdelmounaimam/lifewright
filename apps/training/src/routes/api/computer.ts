import { computer } from "@lifewright/app/routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/computer")({
	server: { handlers: computer },
});
