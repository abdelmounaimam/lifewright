import { pageHead } from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { ExercisePage } from "#/components/gym/exercise";

export const Route = createFileRoute("/_app/exercise/$name")({
	head: ({ params }) => pageHead(params.name)(),
	component: Page,
});

function Page() {
	const { name } = Route.useParams();
	return <ExercisePage name={name} />;
}
