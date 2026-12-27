// What the gym screens show live: a ticking clock for the timers, and the status of the logbook's
// copies (on the phone, on the server).

import { ButtonBase } from "@lifewright/ui/button";
import {
	CloudOffIcon,
	LoaderCircleIcon,
	LogInIcon,
	TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { syncNow, useLocalOk, useSync } from "#/gym/store";

export function useNow(every = 1000) {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const t = setInterval(() => setNow(Date.now()), every);
		return () => clearInterval(t);
	}, [every]);
	return now;
}

/** Status of the copies: hidden when all is saved; never announced while merely saving. */
export function SyncBadge() {
	const sync = useSync();
	const localOk = useLocalOk();
	if (!localOk)
		return (
			<span
				role="alert"
				className="inline-flex items-center gap-1 font-medium text-destructive text-xs"
			>
				<TriangleAlertIcon className="size-3.5" aria-hidden="true" /> Not saved
				on this device
			</span>
		);
	if (sync === "auth")
		return (
			<ButtonBase
				type="button"
				onClick={() => window.location.reload()}
				className="-my-2 inline-flex h-11 items-center gap-1 font-medium text-warning text-xs"
			>
				<LogInIcon className="size-3.5" aria-hidden="true" /> Signed out · tap
				to sign in
			</ButtonBase>
		);
	if (sync === "saved" || sync === "idle") return null;
	if (sync === "saving")
		return (
			<span
				aria-hidden="true"
				className="inline-flex items-center gap-1 text-muted-foreground text-xs"
			>
				<LoaderCircleIcon className="size-3.5 animate-spin" /> Saving
			</span>
		);
	return (
		<ButtonBase
			type="button"
			onClick={syncNow}
			className="-my-2 inline-flex h-11 items-center gap-1 font-medium text-warning text-xs"
			title="Your sets are safe on this device. They’ll upload when the connection is back."
		>
			<CloudOffIcon className="size-3.5" aria-hidden="true" />
			{sync === "offline"
				? "Offline · saved on this device"
				: "Not uploaded yet · tap to retry"}
		</ButtonBase>
	);
}
