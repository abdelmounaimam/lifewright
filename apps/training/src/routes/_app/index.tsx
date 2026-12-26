import { pageHead } from "@lifewright/app/screen";
import { PageSkeleton } from "@lifewright/ui/page-skeleton";
import { createFileRoute } from "@tanstack/react-router";

import { TodayScreen } from "#/components/gym/today";

export const Route = createFileRoute("/_app/")({
	head: pageHead("Today"),
	pendingComponent: () => <PageSkeleton title="Today" kind="hero" />,
	component: TodayScreen,
});
