import { APP } from "@lifewright/app/screen";
import { toast } from "@lifewright/ui/sonner";

import { getVoteLinks } from "#/friends/friends.functions";

/*
 * Handing a link to vote to the phone: the native share sheet (navigator.share) where there is one, else the link
 * copied with a toast. The sheet needs a recent tap: when the browser refuses (the envelope took too long for it), a
 * toast offers a Share button, a fresh tap.
 */

/** The address friends open: the app's own on the internet when it has one, else this computer's. */
export const shareUrl = (path: string, origin?: string | null) =>
	`${origin ?? window.location.origin}${path}`;

/** What the person ends up with: the sheet used, the link copied, the sheet closed without sharing. */
export type ShareOutcome = "shared" | "copied" | "cancelled";

export async function copyLink(url: string): Promise<ShareOutcome> {
	try {
		await navigator.clipboard.writeText(url);
		toast("Link copied", { description: url });
	} catch {
		// no clipboard (an insecure origin, a refused permission): the link itself, to copy by hand
		toast("Copy this link", { description: url, duration: 15000 });
	}
	return "copied";
}

export async function shareLink(
	path: string,
	title: string | null,
	origin?: string | null,
): Promise<ShareOutcome> {
	const url = shareUrl(path, origin);
	const text = title
		? `${title}: which one do you like?`
		: "Which outfit do you like?";
	if (typeof navigator.share === "function") {
		try {
			await navigator.share({ title: title ?? APP.name, text, url });
			return "shared";
		} catch (err) {
			const name = err instanceof DOMException ? err.name : "";
			if (name === "AbortError") return "cancelled";
			if (name === "NotAllowedError") {
				// the tap is too far behind: one more opens the sheet
				return new Promise((resolve) => {
					toast("Your link is ready", {
						description: "Tap Share to send it.",
						duration: 20000,
						action: {
							label: "Share",
							onClick: () => void shareLink(path, title, origin).then(resolve),
						},
						onDismiss: () => resolve("cancelled"),
						onAutoClose: () => resolve("cancelled"),
					});
				});
			}
		}
	}
	return copyLink(url);
}

/** Said after a link went out: where the votes come, or that only this computer opens it. */
export async function afterSharing(
	outcome: ShareOutcome,
	toFriends: () => unknown,
) {
	const online = await getVoteLinks().then(
		(l) => l.online,
		() => true,
	);
	if (!online)
		toast("Only this computer opens this link", {
			description: "The app has no address on the internet yet.",
			duration: 9000,
			action: { label: "How to", onClick: () => void toFriends() },
		});
	else if (outcome === "shared")
		toast("Shared", {
			description: "Votes show up in Friends.",
			action: { label: "See", onClick: () => void toFriends() },
		});
}
