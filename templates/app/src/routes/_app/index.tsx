// The first screen. A route reads the data and gives it to a component: no logic here.

import { cachedAt, cachedRead, ScreenError } from "@lifewright/app/screen";
import { PageSkeleton } from "@lifewright/ui/page-skeleton";
import { createFileRoute } from "@tanstack/react-router";

import { LogScreen } from "#/log/log-screen";
import { getLog } from "#/log/log.functions";

export const Route = createFileRoute("/_app/")({
	loader: async () => {
		// the last answer is kept on the device: the screen still opens without a signal
		const log = await cachedRead("log", () => getLog());
		const asOf = cachedAt(log);
		return { log, asOf, fromCache: asOf !== undefined };
	},
	component: Home,
	pendingComponent: () => <PageSkeleton title="Log" kind="list" />,
	errorComponent: (p) => <ScreenError {...p} title="Log" />,
});

function Home() {
	return <LogScreen log={Route.useLoaderData().log} />;
}
