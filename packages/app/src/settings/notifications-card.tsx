// Notifications on this device (src/client/push.ts): every state said plainly. Not supported,
// needs the Home Screen (iPhone, iPad), blocked, off on the server, or this device's one switch and a test.
// What the app sends is chosen once for the account (notification-kinds-card.tsx).

import { Button } from "@lifewright/ui/button";
import { Skeleton } from "@lifewright/ui/skeleton";
import { SwitchControl } from "@lifewright/ui/switch";
import { BellIcon, BellOffIcon, SendIcon, SmartphoneIcon } from "lucide-react";
import { useState } from "react";

import { isIOS, type Notifications } from "../client/push";
import { APP } from "../identity";
import { SettingsCard, SettingsRow } from "./card";

export function NotificationsCard({ n }: { n: Notifications }) {
	const [said, setSaid] = useState("");
	const { on } = n;

	let body: React.ReactNode;
	// one footer at most, and only when it says what to do
	let footer: React.ReactNode = null;
	switch (n.status) {
		case "loading":
			body = (
				<div className="flex min-h-14 items-center gap-3 px-4">
					<Skeleton className="size-9 rounded-full" />
					<Skeleton className="h-4 w-48" />
				</div>
			);
			break;
		case "unsupported":
			body = (
				<SettingsRow
					icon={BellOffIcon}
					label="Notifications"
					detail="Not available in this browser"
				/>
			);
			footer = "Try Chrome, Edge, Firefox or Safari 16.4 or later.";
			break;
		case "install":
			body = (
				<SettingsRow
					icon={SmartphoneIcon}
					label={`Add ${APP.name} to your Home Screen`}
					detail="On iPhone and iPad, notifications need the app on the Home Screen"
				/>
			);
			footer = `In Safari, tap Share, then Add to Home Screen, and open ${APP.name} from the new icon (iOS 16.4 or later). Then come back here.`;
			break;
		case "denied":
			body = (
				<SettingsRow
					icon={BellOffIcon}
					label="Notifications are blocked"
					detail="Allowed again from your settings"
				/>
			);
			footer = isIOS()
				? `Settings, Notifications, ${APP.name}, Allow Notifications. Then come back here.`
				: `Open the site settings of ${APP.name} in your browser (the icon left of the address) and allow notifications. Then come back here.`;
			break;
		case "server-off":
			body = (
				<SettingsRow
					icon={BellOffIcon}
					label="Notifications"
					detail="Notifications aren’t available yet."
				/>
			);
			break;
		default:
			body = (
				<>
					<SettingsRow
						icon={on ? BellIcon : BellOffIcon}
						label="Notifications on this device"
						detail={on ? "On" : "Off"}
						htmlFor="push-main"
						control={
							<SwitchControl
								id="push-main"
								checked={on}
								readOnly={n.busy}
								aria-busy={n.busy || undefined}
								// from the tap itself: iOS asks for permission only from a gesture
								onCheckedChange={async (next) => {
									setSaid("");
									if (await n.setEnabled(next))
										setSaid(`Notifications ${next ? "on" : "off"}`);
								}}
							/>
						}
					/>
					{on ? (
						<SettingsRow
							icon={SendIcon}
							label="Test"
							detail="One notification to this device"
							control={
								<Button
									variant="quiet"
									size="sm"
									className="-mr-2"
									disabled={n.busy}
									onClick={async () => {
										setSaid("");
										if (await n.sendTest()) setSaid("Test notification sent");
									}}
								>
									Send a test
								</Button>
							}
						/>
					) : null}
				</>
			);
	}

	return (
		<SettingsCard
			title="This device"
			footer={n.error ?? footer}
			footerTone={n.error ? "caution" : undefined}
		>
			{body}
			{/* inside the card: a sibling would add a gap to the column */}
			<p aria-live="polite" className="sr-only">
				{n.error ?? said}
			</p>
		</SettingsCard>
	);
}
