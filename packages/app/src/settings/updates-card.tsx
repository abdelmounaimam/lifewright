// The version on this device (its build time), and updates
// (src/client/updates.ts). New versions are offered in a toast too (src/client/update-prompt.tsx).

import { Button } from "@lifewright/ui/button";
import { cn } from "@lifewright/ui/utils";
import { DownloadIcon, InfoIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { buildLabel } from "../build";
import {
	applyUpdate,
	checkForUpdate,
	type UpdateState,
	useAppUpdate,
} from "../client/updates";
import { useViewer } from "../client/viewer";
import { BUILD } from "../identity";
import { SettingsCard, SettingsRow } from "./card";

function checkText(u: UpdateState) {
	switch (u.status) {
		case "checking":
			return "Checking…";
		case "current":
			return "You’re up to date";
		case "available":
			return "A new version is ready";
		case "offline":
			return "Offline: check again later";
		case "error":
			return "Couldn’t check. Try later";
		default:
			return "Updates arrive on their own";
	}
}

export function UpdatesCard() {
	const viewer = useViewer();
	const update = useAppUpdate();
	const [updating, setUpdating] = useState(false);
	const available = update.status === "available";
	const busy = update.status === "checking" || updating;
	return (
		<SettingsCard title="Updates">
			<SettingsRow
				icon={InfoIcon}
				label="Version"
				control={
					<span className="amount text-body text-muted-foreground">
						{buildLabel(BUILD, viewer)}
					</span>
				}
			/>
			<SettingsRow
				icon={available ? DownloadIcon : RefreshCwIcon}
				label={
					<span
						className={cn(
							(update.status === "offline" || update.status === "error") &&
								"text-caution",
						)}
						aria-live="polite"
					>
						{updating ? "Loading the new version…" : checkText(update)}
					</span>
				}
				control={
					available ? (
						<Button
							size="sm"
							disabled={updating}
							onClick={() => {
								setUpdating(true);
								void applyUpdate();
							}}
						>
							Reload
						</Button>
					) : (
						<Button
							variant="quiet"
							size="sm"
							className="-mr-2"
							disabled={busy}
							onClick={() => void checkForUpdate(true)}
						>
							Check
						</Button>
					)
				}
			/>
		</SettingsCard>
	);
}
