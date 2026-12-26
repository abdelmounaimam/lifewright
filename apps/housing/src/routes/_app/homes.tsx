import {
	cachedAt,
	cachedRead,
	pageHead,
	ScreenError,
} from "@lifewright/app/screen";
import { PageSkeleton } from "@lifewright/ui/page-skeleton";
import { createFileRoute } from "@tanstack/react-router";

import {
	type HomesQuery,
	HomesScreen,
	type Sort,
	SORTS,
} from "#/components/homes-screen";
import { getHome, getHomes } from "#/housing/api.functions";
import { text } from "#/lib/search";

/** The filters and the open home live in the address: the back button and a link keep them. */
type Search = HomesQuery & { home?: string; add?: boolean };

export const Route = createFileRoute("/_app/homes")({
	head: pageHead("Homes"),
	validateSearch: (s: Record<string, unknown>): Search => ({
		q: text(s.q),
		sort:
			typeof s.sort === "string" && Object.hasOwn(SORTS, s.sort)
				? (s.sort as Sort)
				: undefined,
		fit: s.fit === true || undefined,
		home: text(s.home),
		add: s.add === true || undefined,
	}),
	loaderDeps: ({ search: { home } }) => ({ home }),
	loader: async ({ deps: { home: id } }) => {
		const [list, home] = await Promise.all([
			cachedRead("homes", () => getHomes()),
			// one that was removed in another tab closes its sheet, and the list still shows
			id
				? cachedRead(`home:${id}`, () => getHome({ data: id })).catch(
						() => null,
					)
				: null,
		]);
		const asOf = cachedAt(list);
		return { ...list, home, asOf, fromCache: asOf !== undefined };
	},
	component: Homes,
	pendingComponent: () => <PageSkeleton title="Homes" kind="tabs" />,
	errorComponent: (p) => <ScreenError {...p} title="Homes" />,
});

function Homes() {
	const { homes, dailyPlace, home } = Route.useLoaderData();
	const { home: _, add, ...query } = Route.useSearch();
	const navigate = Route.useNavigate();
	return (
		<HomesScreen
			homes={homes}
			home={home}
			dailyPlace={dailyPlace}
			query={query}
			adding={add}
			onQuery={(next) =>
				void navigate({
					search: (s) => ({
						...s,
						q: next.q || undefined,
						sort: next.sort === "new" ? undefined : next.sort,
						fit: next.fit || undefined,
					}),
					replace: true,
					resetScroll: false,
				})
			}
			onOpen={(id) =>
				void navigate({
					search: (s) => ({ ...s, add: undefined, home: id ?? undefined }),
					replace: id === null,
					resetScroll: false,
				})
			}
		/>
	);
}
