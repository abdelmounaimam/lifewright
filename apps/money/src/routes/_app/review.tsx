import {
	cachedAt,
	cachedRead,
	pageHead,
	ScreenError,
	useViewer,
} from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { ReviewScreen } from "#/components/finance/review/review-screen";
import { ScreenSkeleton } from "#/components/finance/skeleton";
import {
	getMonth,
	getReview,
	getSettingsBundle,
	getWeekly,
} from "#/server/finance/api.functions";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const Route = createFileRoute("/_app/review")({
	head: pageHead("Review"),
	validateSearch: (s: Record<string, unknown>): { m?: string } =>
		typeof s.m === "string" && MONTH.test(s.m) ? { m: s.m } : {},
	loaderDeps: ({ search }) => ({ m: search.m }),
	loader: async ({ deps }) => {
		const [view, weekly, month, bundle] = await Promise.all([
			cachedRead(`review:${deps.m ?? "last"}`, () =>
				getReview({ data: { month: deps.m } }),
			),
			cachedRead("weekly", () => getWeekly()).catch(() => null),
			cachedRead("month:now", () => getMonth({ data: {} })),
			cachedRead("settings", () => getSettingsBundle()),
		]);
		const asOf = cachedAt(view);
		return {
			asOf,
			fromCache: asOf !== undefined,
			view,
			weekly,
			plan: month.plan,
			planRate: month.savingsRate.target,
			accounts: bundle.accounts,
		};
	},
	pendingComponent: () => <ScreenSkeleton title="Review" kind="review" />,
	errorComponent: (p) => <ScreenError {...p} title="Review" />,
	component: Review,
});

function Review() {
	const d = Route.useLoaderData();
	const { label } = useViewer();
	return (
		<ReviewScreen
			owner={label}
			view={d.view}
			weekly={d.weekly}
			plan={d.plan}
			accounts={d.accounts}
			planRate={d.planRate}
		/>
	);
}
