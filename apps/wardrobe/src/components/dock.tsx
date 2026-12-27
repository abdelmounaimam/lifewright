import type { ReactNode } from "react";
import { createPortal } from "react-dom";

import { useDockSlot } from "#/lib/shell";

/**
 * A page's bottom bar (the places of the fitting room, the actions of a piece, the foot of the review, a selection),
 * drawn in the dock of the frame: above the tab bar on phones and tablets, at the foot of the content on a desktop,
 * hidden while the keyboard is up.
 */
export function Dock({ children }: { children: ReactNode }) {
	const slot = useDockSlot();
	return slot ? createPortal(children, slot) : null;
}
