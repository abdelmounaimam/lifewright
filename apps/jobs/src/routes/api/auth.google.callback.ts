import { googleCallback } from "@lifewright/app/routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/auth/google/callback")({
	server: { handlers: googleCallback },
});
