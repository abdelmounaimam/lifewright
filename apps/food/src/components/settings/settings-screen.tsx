// Settings: the app's own tab (Food), then Alerts and App of the frame, with the evening reminder in the
// first and the export and the sources in the second. Every card works offline except the food settings:
// they come back with a connection.

import {
	SettingsScreen as Frame,
	type SettingsTab,
} from "@lifewright/app/settings";
import { CalendarCheckIcon } from "lucide-react";

import type { Settings } from "#/food/contract";

import {
	ExportCard,
	GoalCard,
	KitchenCard,
	LoggingCard,
	NeverCard,
	ReminderCard,
	SourcesCard,
	TargetsCard,
} from "./food-cards";

/** the notification kinds of the server (notify.server.ts) */
const KIND_ICONS = { weekly_review: CalendarCheckIcon };

/** links to a card that is not a tab's name: the tab that holds it */
const ALIASES = {
	targets: "food",
	goal: "food",
	logging: "food",
	kitchen: "food",
	never: "food",
	reminder: "alerts",
	notifications: "alerts",
	"push-main": "alerts",
	sources: "app",
	updates: "app",
	mcp: "app",
};

export function SettingsScreen({
	food,
	startingKcal,
	never,
}: {
	/** the food settings (targets, pace, logging, reminder); null when they could not load */
	food: Settings | null;
	/** a first idea of a target, for someone who has none */
	startingKcal: number | null;
	/** what they never eat, in their words, and the words the app does not know */
	never: { said: readonly string[]; unknown: readonly string[] };
}) {
	const tab: SettingsTab = {
		id: "food",
		label: "Food",
		...(food
			? {
					left: <TargetsCard settings={food} startingKcal={startingKcal} />,
					right: (
						<>
							<LoggingCard settings={food} />
							<GoalCard settings={food} />
							<KitchenCard settings={food} />
							<NeverCard {...never} />
						</>
					),
				}
			: {
					left: (
						<p className="text-body text-muted-foreground">
							Your food settings didn’t load. They come back with a connection.
						</p>
					),
				}),
	};
	return (
		<Frame
			tabs={[tab]}
			aliases={ALIASES}
			kindIcons={KIND_ICONS}
			alerts={(device) =>
				food ? <ReminderCard settings={food} device={device} /> : null
			}
			app={
				<>
					<ExportCard />
					<SourcesCard />
				</>
			}
			connectorReach="It reads and logs what you eat, through the same app."
		/>
	);
}
