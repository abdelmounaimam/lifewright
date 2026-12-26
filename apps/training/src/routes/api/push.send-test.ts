import { pushTest } from "@lifewright/app/routes";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/push/send-test")({
	server: { handlers: pushTest },
});
