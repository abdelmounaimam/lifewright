// The app's toasts: @lifewright/ui's Toaster, placed for the shell. Bottom right on a desktop; below
// 1024 px above the tab bar and a sticky save bar (--toast-bottom, src/styles.css). While a sheet (or
// a panel marked data-add-panel) is open the toasts go to the top: at the bottom they covered its
// fields and footer.

import { Toaster } from "@lifewright/ui/sonner";
import { useEffect, useState } from "react";

/** A sheet, or an inline panel with a form: its fields and footer sit where toasts usually go. */
const SHEET_OPEN = "[data-sheet], [data-add-panel]";

/**
 * True while a sheet or an inline panel is on screen. One observer on the body, checked once a
 * frame at most, so a burst of DOM changes costs one query.
 */
function useSheetOpen() {
	const [open, setOpen] = useState(false);
	useEffect(() => {
		let frame = 0;
		const check = () => {
			frame = 0;
			setOpen(document.querySelector(SHEET_OPEN) !== null);
		};
		check();
		const mo = new MutationObserver(() => {
			if (!frame) frame = requestAnimationFrame(check);
		});
		mo.observe(document.body, { childList: true, subtree: true });
		return () => {
			mo.disconnect();
			cancelAnimationFrame(frame);
		};
	}, []);
	return open;
}

export function AppToaster() {
	const sheet = useSheetOpen();
	const top = { top: "calc(env(safe-area-inset-top) + 0.5rem)" };
	return (
		<Toaster
			position={sheet ? "top-center" : "bottom-right"}
			offset={sheet ? top : undefined}
			mobileOffset={sheet ? top : { bottom: "var(--toast-bottom)" }}
		/>
	);
}
