import { pageHead } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { WorkoutScreen } from "#/components/gym/workout";

export const Route = createFileRoute("/_app/workout/$id")({
	head: pageHead("Workout"),
	component: Page,
});

function Page() {
	const { id } = Route.useParams();
	return <WorkoutScreen id={id} />;
}
