// What the app may tell this person, for the whole account: one switch per kind the app declares
// (createAppServer, notifications), app updates included. With notifications off on the server, the
// rows say so and wait.

import { SwitchControl } from "@lifewright/ui/switch";
import { BellIcon, DownloadIcon, type LucideIcon } from "lucide-react";

import type { Notifications } from "../client/push";
import { APP } from "../identity";
import { UPDATES } from "../notifications";
import { SettingsCard, SettingsRow } from "./card";

export function NotificationKindsCard({
	n,
	icons = {},
}: {
	n: Notifications;
	/** the icon of a kind, by its id; a bell without one */
	icons?: Partial<Record<string, LucideIcon>>;
}) {
	const pushOff = n.server?.enabled === false;
	const unreachable = n.ready && n.kinds === null;
	return (
		<SettingsCard
			title={`What ${APP.name} may tell you`}
			footer={
				unreachable
					? "Couldn’t load these. They come back with a connection."
					: pushOff
						? "You can choose these once notifications are set up."
						: "Every device with notifications on gets these. At most one a day, updates aside."
			}
			footerTone={unreachable ? "caution" : undefined}
		>
			{/* before the answer, the one kind every app has: the card keeps its shape */}
			{(n.kinds?.filter((k) => !k.ownCard) ?? [{ ...UPDATES, on: false }]).map(
				(k) => (
					<SettingsRow
						key={k.id}
						icon={
							k.id === UPDATES.id ? DownloadIcon : (icons[k.id] ?? BellIcon)
						}
						label={k.label}
						detail={k.detail}
						htmlFor={pushOff ? undefined : `notify-${k.id}`}
						control={
							// nothing is sent yet: a muted value, not a switch that cannot move
							pushOff ? (
								<span className="text-body text-muted-foreground">Off</span>
							) : (
								<SwitchControl
									id={`notify-${k.id}`}
									checked={k.on}
									disabled={n.kinds === null}
									readOnly={n.busy}
									onCheckedChange={(on) => void n.setKind(k.id, on)}
								/>
							)
						}
					/>
				),
			)}
		</SettingsCard>
	);
}
