import {
	cachedAt,
	cachedRead,
	pageHead,
	ScreenError,
} from "@lifewright/app/screen";
import { PageSkeleton } from "@lifewright/ui/page-skeleton";
import { createFileRoute } from "@tanstack/react-router";

import { VisitsScreen } from "#/components/visits-screen";
import { getVisits } from "#/housing/api.functions";
import { text } from "#/lib/search";

export const Route = createFileRoute("/_app/visits")({
	head: pageHead("Visits"),
	validateSearch: (s: Record<string, unknown>): { visit?: string } => ({
		visit: text(s.visit),
	}),
	loader: async () => {
		const agenda = await cachedRead("visits", () => getVisits());
		const asOf = cachedAt(agenda);
		return { ...agenda, asOf, fromCache: asOf !== undefined };
	},
	component: Visits,
	pendingComponent: () => <PageSkeleton title="Visits" kind="tabs" />,
	errorComponent: (p) => <ScreenError {...p} title="Visits" />,
});

function Visits() {
	const { visits, homes } = Route.useLoaderData();
	const { visit } = Route.useSearch();
	const navigate = Route.useNavigate();
	return (
		<VisitsScreen
			visits={visits}
			visit={visits.find((v) => v.id === visit) ?? null}
			homes={homes}
			onOpen={(id) =>
				void navigate({
					search: { visit: id ?? undefined },
					replace: id === null,
					resetScroll: false,
				})
			}
		/>
	);
}
