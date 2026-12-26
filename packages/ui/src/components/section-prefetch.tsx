// Loads the sections of the shell ahead of the tap: their code and their loader data, once the page
// on screen has loaded and the browser is idle (the first page keeps the network and the main
// thread), one section after the other in the order of the tab bar, and again on return to an app left
// aside or back online. AppShell runs it; an app whose screens read their data outside route loaders
// (TanStack Query) gives AppShell a `prefetch`, and a `prefetchAfter` that says when the first screen
// has its data (the load event comes before it there).

import { type LinkProps, useRouter } from "@tanstack/react-router";
import * as React from "react";

/** An app hidden this long reads its sections again when it comes back. */
const AGAIN_AFTER_MS = 5 * 60_000;

/** Runs `run` after the page's load event, at an idle moment. Returns the way to call it off. */
function whenPageIdle(run: () => void): () => void {
	let idle: number | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const schedule = () => {
		// Safari has no requestIdleCallback
		if (typeof window.requestIdleCallback === "function")
			idle = window.requestIdleCallback(() => run(), { timeout: 2000 });
		else timer = setTimeout(run, 200);
	};
	if (document.readyState === "complete") schedule();
	else window.addEventListener("load", schedule, { once: true });
	return () => {
		window.removeEventListener("load", schedule);
		if (idle !== undefined) window.cancelIdleCallback(idle);
		clearTimeout(timer);
	};
}

export function useSectionPrefetch(
	sections: readonly { to: NonNullable<LinkProps["to"]> }[],
	prefetch?: () => void,
	after?: () => Promise<void>,
) {
	const router = useRouter();
	// read when the prefetch runs: a new array (a badge count) or callback does not start it again
	const latest = React.useRef({ sections, prefetch, after });
	React.useEffect(() => {
		latest.current = { sections, prefetch, after };
	});
	// a section that appears (Admin, once the role is known) does
	const paths = sections.map((item) => String(item.to)).join(" ");
	React.useEffect(() => {
		let ranAt = 0;
		let cancel = () => {};
		let off = false;
		const run = async () => {
			if (!navigator.onLine) return;
			ranAt = Date.now();
			await latest.current.after?.();
			if (off) return;
			latest.current.prefetch?.();
			// one section at a time: a tap made meanwhile shares the network with one of them, not all
			for (const item of latest.current.sections) {
				await router.preloadRoute({ to: item.to }).catch(() => {});
				if (off) return;
			}
		};
		const soon = () => {
			cancel();
			cancel = whenPageIdle(() => void run().catch(() => {}));
		};
		const onVisible = () => {
			if (document.visibilityState !== "visible") return;
			if (Date.now() - ranAt >= AGAIN_AFTER_MS) soon();
		};
		soon();
		document.addEventListener("visibilitychange", onVisible);
		window.addEventListener("online", soon);
		return () => {
			off = true;
			cancel();
			document.removeEventListener("visibilitychange", onVisible);
			window.removeEventListener("online", soon);
		};
	}, [router, paths]);
}
