// "Sign out everywhere", for a phone that was lost: this app closes on every other device, and the assistant is
// disconnected. The device in their hand stays signed in: it is the one that can still do something. The
// code is not changed, so the way to a new one is said, with what does it for every app at once.

import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogActions,
	AlertDialogButton,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@lifewright/ui/alert-dialog";
import { toast } from "@lifewright/ui/sonner";
import { SmartphoneIcon } from "lucide-react";
import { useState } from "react";

import { pushEndpoint } from "../client/push";
import { APP } from "../identity";
import { SettingsRow } from "./card";

export function SignOutEverywhere() {
	const [asked, setAsked] = useState(false);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	const signOut = async () => {
		if (busy) return;
		setBusy(true);
		setFailed(false);
		const res = await fetch("/api/access?everywhere", {
			method: "DELETE",
			headers: { "content-type": "application/json" },
			// this device keeps its notifications
			body: JSON.stringify({ endpoint: pushEndpoint() }),
		}).catch(() => null);
		setBusy(false);
		if (!res?.ok) return setFailed(true);
		setAsked(false);
		toast.success("Signed out everywhere but here");
	};
	return (
		<>
			<SettingsRow
				icon={SmartphoneIcon}
				label="Sign out everywhere"
				detail="If you lost a device. This one stays signed in."
				onClick={() => {
					setFailed(false);
					setAsked(true);
				}}
			/>
			<AlertDialog open={asked} onOpenChange={setAsked}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Sign out everywhere?</AlertDialogTitle>
						<AlertDialogDescription>
							{failed
								? "It could not be done: the app did not answer. Try again with a connection."
								: `${APP.name} closes on every other device, and your assistant has to be connected again. Your code stays the same. If someone may know it, or for all your apps at once, ask your assistant for a new code.`}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogActions>
						<AlertDialogButton
							variant="destructive"
							disabled={busy}
							data-agent-confirm={`Signs out of ${APP.name} on every other device`}
							onClick={() => void signOut()}
						>
							{busy ? "Signing out…" : "Sign out everywhere"}
						</AlertDialogButton>
						<AlertDialogAction>Cancel</AlertDialogAction>
					</AlertDialogActions>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}
