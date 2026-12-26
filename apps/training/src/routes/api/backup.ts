import { backup } from "@lifewright/app/routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/backup")({
	server: { handlers: backup },
});
