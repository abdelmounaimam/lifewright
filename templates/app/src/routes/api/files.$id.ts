import { file } from "@lifewright/app/routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/files/$id")({
	server: { handlers: file },
});
