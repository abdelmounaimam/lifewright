import { pageHead } from "@lifewright/app/screen";
import { PageSkeleton } from "@lifewright/ui/page-skeleton";
import { createFileRoute } from "@tanstack/react-router";

import { ProgressScreen } from "#/components/gym/progress";

export const Route = createFileRoute("/_app/progress")({
	head: pageHead("Progress"),
	pendingComponent: () => <PageSkeleton title="Progress" kind="tabs" />,
	component: ProgressScreen,
});
