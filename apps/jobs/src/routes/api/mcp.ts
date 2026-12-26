import { mcp } from "@lifewright/app/routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/mcp")({
	server: { handlers: mcp },
});
