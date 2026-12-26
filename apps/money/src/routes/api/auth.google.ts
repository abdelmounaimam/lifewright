import { google } from "@lifewright/app/routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/auth/google")({
	server: { handlers: google },
});
