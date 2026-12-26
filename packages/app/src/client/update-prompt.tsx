// A new version, offered in a toast with Update (see src/client/updates.ts). Updating is always the
// user's tap; Later (or a swipe) hides it until the next build. Production only: the dev server
// rebuilds on every save. After the reload, a short "Updated" confirms it.

import { Button } from "@lifewright/ui/button";
import { SURFACE } from "@lifewright/ui/page";
import { toast } from "@lifewright/ui/sonner";
import { cn } from "@lifewright/ui/utils";
import { CircleCheckIcon, LoaderCircleIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { APP, storageKey } from "../identity";
import {
	applyUpdate,
	takeUpdatedFrom,
	useAppUpdate,
	watchUpdates,
} from "./updates";

const ID = "app-update";
const LATER_KEY = storageKey("update-later");
const CARD = cn(SURFACE, "w-full shadow-[var(--shadow-pop)]");

function UpdateCard({ onLater }: { onLater: () => void }) {
	const [updating, setUpdating] = useState(false);
	return (
		<div className={cn(CARD, "flex flex-col gap-3 p-4")}>
			<div className="flex min-w-0 flex-col gap-0.5">
				<p className="font-semibold text-body">
					{updating ? "Updating…" : "New version available"}
				</p>
				<p className="text-meta text-muted-foreground">
					Reload to get the latest {APP.name}. Nothing you saved is lost.
				</p>
			</div>
			<div className="flex justify-end gap-2">
				{updating ? (
					<span className="inline-flex h-11 items-center gap-2 text-meta text-muted-foreground">
						<LoaderCircleIcon
							className="size-4 animate-spin motion-reduce:animate-none"
							aria-hidden="true"
						/>
						Loading the new version
					</span>
				) : (
					<>
						<Button variant="quiet" onClick={onLater}>
							Later
						</Button>
						<Button
							onClick={() => {
								// the toast stays, saying so, until the page reloads
								setUpdating(true);
								void applyUpdate();
							}}
						>
							Reload
						</Button>
					</>
				)}
			</div>
		</div>
	);
}

function UpdatedCard() {
	return (
		<div className={cn(CARD, "flex items-center gap-3 px-4 py-3.5")}>
			<CircleCheckIcon
				className="size-5 shrink-0 text-primary"
				aria-hidden="true"
			/>
			<div className="flex min-w-0 flex-col">
				<p className="font-semibold text-body">{APP.name} updated</p>
				<p className="text-meta text-muted-foreground">
					You’re on the latest version.
				</p>
			</div>
		</div>
	);
}

export function UpdatePrompt() {
	const update = useAppUpdate();
	// the build the user put off with Later (or a swipe), for this visit
	const [later, setLater] = useState<string | null>(null);
	const hiding = useRef(false);

	useEffect(() => {
		if (import.meta.env.DEV) return;
		try {
			setLater(sessionStorage.getItem(LATER_KEY));
		} catch {}
		if (takeUpdatedFrom())
			toast.custom(() => <UpdatedCard />, { id: "app-updated" });
		return watchUpdates();
	}, []);

	const remote = update.status === "available" ? update.remote.id : null;
	const show = remote !== null && remote !== later;
	useEffect(() => {
		if (!show || !remote) {
			hiding.current = true;
			toast.dismiss(ID);
			return;
		}
		hiding.current = false;
		const putOff = () => {
			setLater(remote);
			try {
				sessionStorage.setItem(LATER_KEY, remote);
			} catch {}
		};
		toast.custom(
			() => (
				<UpdateCard
					onLater={() => {
						putOff();
						toast.dismiss(ID);
					}}
				/>
			),
			{
				id: ID,
				duration: Number.POSITIVE_INFINITY,
				// a swipe: same as Later
				onDismiss: () => {
					if (!hiding.current) putOff();
				},
			},
		);
	}, [show, remote]);

	return null;
}
