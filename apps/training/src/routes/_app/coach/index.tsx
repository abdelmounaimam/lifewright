import { PageSkeleton } from "@lifewright/ui/page-skeleton";
import { createFileRoute } from "@tanstack/react-router";

import { CoachHome } from "#/components/coach-home";

// The Coach home: what waits for the person, the conversations, questions to start from.
export const Route = createFileRoute("/_app/coach/")({
	component: CoachHome,
	pendingComponent: () => <PageSkeleton title="Coach" kind="table" />,
});
