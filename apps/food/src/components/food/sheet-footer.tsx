// A sheet's footer filled by the content inside it: the AddSheet swaps its body (the product, quick
// add, the label form) and each body brings its own main button. The sheet renders an empty footer
// box (its element in state) and the body portals its button into it, so the button stays pinned
// above the keyboard like any sheet footer.

import { ButtonBase } from "@lifewright/ui/button";
import { createPortal } from "react-dom";

/**
 * The form's own submit button, out of sight: the visible button lives in the sheet's footer (outside
 * the form), so without this Enter and the iOS keyboard's Go/Done would not submit.
 */
export function HiddenSubmit() {
	return (
		<ButtonBase
			type="submit"
			tabIndex={-1}
			aria-hidden="true"
			className="sr-only"
		>
			Submit
		</ButtonBase>
	);
}

export function SheetFooter({
	el,
	children,
}: {
	el: HTMLElement | null;
	children: React.ReactNode;
}) {
	return el ? createPortal(children, el) : null;
}
