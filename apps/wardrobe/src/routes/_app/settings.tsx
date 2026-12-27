// Settings: what belongs to the clothes and to the pictures, then the common cards of the frame.

import { ScreenError } from "@lifewright/app/screen";
import { pageHead, SettingsScreen } from "@lifewright/app/settings";
import { createFileRoute } from "@tanstack/react-router";

import {
	BudgetCard,
	ElsewhereCard,
	KeysCard,
	PicturesCard,
	StylistCard,
	TasteCard,
} from "#/components/settings/cards";

export const Route = createFileRoute("/_app/settings")({
	head: pageHead("Settings"),
	component: () => (
		<SettingsScreen
			tabs={[
				{
					id: "wardrobe",
					label: "Wardrobe",
					left: <TasteCard />,
					right: (
						<>
							<BudgetCard />
							<ElsewhereCard />
						</>
					),
				},
				{
					id: "pictures",
					label: "Pictures",
					left: (
						<>
							<KeysCard need="pictures" />
							<PicturesCard />
						</>
					),
					right: (
						<>
							<KeysCard need="stylist" />
							<StylistCard />
						</>
					),
				},
			]}
			aliases={{ budget: "wardrobe", stylist: "pictures" }}
			connectorReach="They read your rack and your outfits, and add to them, through the same app."
		/>
	),
	errorComponent: (p) => <ScreenError {...p} title="Settings" />,
});
