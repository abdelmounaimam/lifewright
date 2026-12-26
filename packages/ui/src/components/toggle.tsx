import { Toggle as TogglePrimitive } from "@ui-sdk/react/toggle";
import type * as React from "react";

import type { PlainProps } from "./plain-props";

/** A button that stays pressed (aria-pressed), with no styles of its own. */
function Toggle(
	props: PlainProps<React.ComponentProps<typeof TogglePrimitive>>,
) {
	return <TogglePrimitive {...props} />;
}

export { Toggle };
