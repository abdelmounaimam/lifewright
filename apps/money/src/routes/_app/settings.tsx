import { dayIn } from "@lifewright/app/dates";
import {
	cachedAt,
	cachedRead,
	pageHead,
	useViewer,
} from "@lifewright/app/screen";
import { createFileRoute } from "@tanstack/react-router";

import { SettingsScreen } from "#/components/settings/settings-screen";
import { getMonth, getSettingsBundle } from "#/server/finance/api.functions";

export const Route = createFileRoute("/_app/settings")({
	head: pageHead("Settings"),
	// offline or failing, Settings still opens: the frame's cards (updates, theme, sign out) work without data
	loader: async () => {
		try {
			const [bundle, month] = await Promise.all([
				cachedRead("settings", () => getSettingsBundle()),
				cachedRead("month:now", () => getMonth({ data: {} })),
			]);
			const asOf = cachedAt(bundle);
			return {
				bundle,
				month: month.month,
				error: null,
				asOf,
				fromCache: asOf !== undefined,
			};
		} catch (e) {
			return {
				bundle: null,
				month: null,
				error:
					e instanceof Error && /sign in/i.test(e.message)
						? e.message
						: "Offline or unreachable: try again in a moment.",
			};
		}
	},
	component: Settings,
});

function Settings() {
	const { bundle, month, error } = Route.useLoaderData();
	const { timeZone } = useViewer();
	return (
		<SettingsScreen
			bundle={bundle}
			month={month ?? dayIn(timeZone).slice(0, 7)}
			bundleError={error}
		/>
	);
}
