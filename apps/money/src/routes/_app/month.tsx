import {
	cachedAt,
	cachedRead,
	pageHead,
	ScreenError,
} from "@lifewright/app/screen";
import { createFileRoute, redirect } from "@tanstack/react-router";

import { MonthScreen } from "#/components/finance/month/month-screen";
import { ScreenSkeleton } from "#/components/finance/skeleton";
import { getMonth } from "#/server/finance/api.functions";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The latest budget month that can have started: the calendar month after today's (a budget month
 * starts on the payday before its name, so on the 30th the next month's name is already the current). */
function latestStarted(now = new Date()): string {
	const y = now.getFullYear();
	const m = now.getMonth() + 2; // next calendar month, 1 based
	return m > 12 ? `${y + 1}-01` : `${y}-${String(m).padStart(2, "0")}`;
}

export const Route = createFileRoute("/_app/month")({
	head: pageHead("Month"),
	// a month that cannot have started yet is refused: the current month instead
	validateSearch: (s: Record<string, unknown>): { m?: string } =>
		typeof s.m === "string" && MONTH.test(s.m) && s.m <= latestStarted()
			? { m: s.m }
			: {},
	loaderDeps: ({ search }) => ({ m: search.m }),
	loader: async ({ deps }) => {
		// whether the month is short (the cover sheet's rule) comes with the view (MonthView.short)
		const view = await cachedRead(`month:${deps.m ?? "now"}`, () =>
			getMonth({ data: { month: deps.m } }),
		);
		// the switcher stops at the month today is in: known for free when it is the one shown
		const current = view.isCurrent
			? view.month
			: (await cachedRead("month:now", () => getMonth({ data: {} }))).month;
		// after the budget month today is in (validateSearch only knows the calendar): the current month
		if (view.month > current) throw redirect({ to: "/month", search: {} });
		const asOf = cachedAt(view);
		return { view, current, asOf, fromCache: asOf !== undefined };
	},
	pendingComponent: () => <ScreenSkeleton title="Month" kind="month" />,
	errorComponent: (p) => <ScreenError {...p} title="Month" />,
	component: Month,
});

function Month() {
	const { view, current } = Route.useLoaderData();
	const navigate = Route.useNavigate();
	return (
		<MonthScreen
			view={view}
			currentMonth={current}
			onMonth={(m) => void navigate({ search: m === current ? {} : { m } })}
		/>
	);
}
