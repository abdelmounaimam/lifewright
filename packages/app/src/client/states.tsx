// A screen that failed to load, inside the shell: what happened, in plain words, and a retry. The
// skeleton while it loads is PageSkeleton of @lifewright/ui.

import { Button } from "@lifewright/ui/button";
import { PageBody, SURFACE } from "@lifewright/ui/page";
import { PageHeader } from "@lifewright/ui/page-header";
import { cn } from "@lifewright/ui/utils";
import { type ErrorComponentProps, useRouter } from "@tanstack/react-router";
import { CloudOffIcon, RotateCcwIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { APP, storageKey } from "../identity";
import { networkFailure } from "./reads";

/** The server says the session is gone (SignedOut: "Sign in again."). */
const signedOutError = (e: unknown) =>
	e instanceof Error && /sign in again/i.test(e.message);

/** The event that sends a signed out person to the door (AppFrame listens). */
export const SIGNED_OUT_EVENT = storageKey("signed-out");

/**
 * A session that ended mid use: the frame clears the pages kept on this device, forgets the access
 * check and replaces the page with /signin, without waiting for a tap. Returns true when it did.
 */
export function endSessionIf(e: unknown): boolean {
	if (!signedOutError(e) || typeof window === "undefined") return false;
	// a tick later: an error shown on the frame's first render fires before the frame listens
	setTimeout(() => window.dispatchEvent(new Event(SIGNED_OUT_EVENT)), 0);
	return true;
}

/** True while the device is offline. */
export function useOffline() {
	const [offline, setOffline] = useState(false);
	useEffect(() => {
		const on = () => setOffline(!navigator.onLine);
		on();
		window.addEventListener("online", on);
		window.addEventListener("offline", on);
		return () => {
			window.removeEventListener("online", on);
			window.removeEventListener("offline", on);
		};
	}, []);
	return offline;
}

/** `errorComponent: (p) => <ScreenError {...p} title="Log" />` */
export function ScreenError({
	title,
	error,
	reset,
}: ErrorComponentProps & { title: string }) {
	const router = useRouter();
	const offline = useOffline();
	const [retrying, setRetrying] = useState(false);
	useEffect(() => {
		// signed out: straight to the door, no "Try again" to tap first
		if (!endSessionIf(error)) console.error(error);
	}, [error]);
	const signedOut = signedOutError(error);
	const unreachable = networkFailure(error);
	const Icon = offline ? CloudOffIcon : TriangleAlertIcon;
	return (
		<>
			<PageHeader title={title} />
			<PageBody>
				<div
					role="alert"
					className={cn(
						SURFACE,
						"flex flex-col items-center gap-4 px-6 py-14 text-center",
					)}
				>
					<span className="grid size-12 place-items-center rounded-2xl bg-muted text-muted-foreground">
						<Icon className="size-6" aria-hidden="true" />
					</span>
					<div className="flex max-w-sm flex-col gap-1.5">
						<h2 className="font-semibold text-title">
							{offline
								? "You’re offline"
								: signedOut
									? "Signed out"
									: "This didn’t load"}
						</h2>
						<p className="text-balance text-body text-muted-foreground">
							{offline
								? "Your data comes back as soon as the connection does. Nothing is lost."
								: signedOut
									? "Your session ended. Sign in again to go on."
									: `${APP.name} couldn’t reach your data just now. Nothing is lost.`}
						</p>
					</div>
					<Button
						size="lg"
						disabled={retrying}
						onClick={async () => {
							setRetrying(true);
							// offline, a client refetch fails again: a full reload lets the service worker
							// answer with the page it kept, and signed out, it brings the door
							if (offline || unreachable || signedOut) {
								window.location.reload();
								return;
							}
							reset();
							await router.invalidate().catch(() => {});
							setRetrying(false);
						}}
					>
						<RotateCcwIcon data-icon="inline-start" />
						Try again
					</Button>
				</div>
			</PageBody>
		</>
	);
}
