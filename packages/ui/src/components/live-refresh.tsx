// Keeps the screens on the person's latest data: the app's change stream (@lifewright/platform/live, server-
// sent events) says "something changed", and the router reads its loaders again behind the screen, as
// after a write made here. No skeleton, the page stays where it is, and what is open or being typed
// (a sheet, a field) is the screen's own state, which a read does not touch.

import { useRouter } from "@tanstack/react-router";
import * as React from "react";

/** Changes this close together (five rows saved one by one) are read once. */
const TOGETHER_MS = 80;
/** After the server refused the stream (restarting, signed out): the browser gives up, we do not. */
const AGAIN_MS = 15_000;

export type LiveData = {
	/** the app's change stream */
	url: string;
	/**
	 * Reads the data again, for an app whose screens do not read it in route loaders (a store on the
	 * device, TanStack Query). The router's loaders otherwise.
	 */
	refresh?: () => unknown;
	/** The server refused the stream: it is starting again, or nobody is signed in any more. */
	onRefused?: () => unknown;
};

/** Reads the screens' data again at each change `live.url` announces, while the page is on screen. */
export function useLiveRefresh(live: LiveData | undefined) {
	const router = useRouter();
	const url = live?.url;
	const refresh = React.useRef(live?.refresh);
	const onRefused = React.useRef(live?.onRefused);
	React.useEffect(() => {
		refresh.current = live?.refresh;
		onRefused.current = live?.onRefused;
	});
	React.useEffect(() => {
		if (!url) return;
		let source: EventSource | null = null;
		let soon: ReturnType<typeof setTimeout> | undefined;
		let retry: ReturnType<typeof setTimeout> | undefined;
		let reading = false;
		let again = false;

		const read = async () => {
			// a change that comes during a read may be too late for it: one more read after
			if (reading) {
				again = true;
				return;
			}
			reading = true;
			try {
				await (refresh.current ? refresh.current() : router.invalidate());
			} catch {
				// offline, or the server is restarting: the stream opens again and says to read
			}
			reading = false;
			if (again) {
				again = false;
				onChange();
			}
		};
		const onChange = () => {
			clearTimeout(soon);
			soon = setTimeout(() => void read(), TOGETHER_MS);
		};
		const close = () => {
			clearTimeout(retry);
			source?.close();
			source = null;
		};
		// hidden, a phone cuts the connection anyway: closed cleanly, and opened on return, where the
		// stream's first event makes up for what was missed
		const follow = () => {
			close();
			if (document.visibilityState !== "visible") return;
			const s = new EventSource(url);
			source = s;
			s.addEventListener("change", onChange);
			s.onerror = () => {
				// CONNECTING: the browser is already trying again
				if (s.readyState !== EventSource.CLOSED || source !== s) return;
				retry = setTimeout(follow, AGAIN_MS);
				onRefused.current?.();
			};
		};
		follow();
		document.addEventListener("visibilitychange", follow);
		return () => {
			document.removeEventListener("visibilitychange", follow);
			clearTimeout(soon);
			close();
		};
	}, [router, url]);
}
