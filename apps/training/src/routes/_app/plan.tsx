import { pageHead } from "@lifewright/app/screen";
import { PageSkeleton } from "@lifewright/ui/page-skeleton";
import { createFileRoute } from "@tanstack/react-router";

import { PlanScreen } from "#/components/gym/plan";

export const Route = createFileRoute("/_app/plan")({
	head: pageHead("Plan"),
	pendingComponent: () => <PageSkeleton title="Plan" kind="tabs" />,
	component: PlanScreen,
});
