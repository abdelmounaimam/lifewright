import {
	cachedAt,
	cachedRead,
	pageHead,
	ScreenError,
} from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { GoalsScreen } from "#/components/finance/goals/goals-screen";
import { ScreenSkeleton } from "#/components/finance/skeleton";
import {
	getGoals,
	getRecurring,
	getSettingsBundle,
} from "#/server/finance/api.functions";

export const Route = createFileRoute("/_app/goals")({
	head: pageHead("Goals"),
	loader: async () => {
		const [view, recurring, bundle] = await Promise.all([
			cachedRead("goals", () => getGoals()),
			cachedRead("recurring", () => getRecurring()),
			cachedRead("settings", () => getSettingsBundle()),
		]);
		const asOf = cachedAt(view);
		return {
			asOf,
			fromCache: asOf !== undefined,
			view,
			recurring,
			accounts: bundle.accounts,
			manual: bundle.manual,
		};
	},
	pendingComponent: () => <ScreenSkeleton title="Goals" kind="goals" />,
	errorComponent: (p) => <ScreenError {...p} title="Goals" />,
	component: Goals,
});

function Goals() {
	const { view, recurring, accounts, manual } = Route.useLoaderData();
	return (
		<GoalsScreen
			view={view}
			recurring={recurring}
			accounts={accounts}
			manual={manual}
		/>
	);
}
