import {
	CheckboxIndicator,
	Checkbox as CheckboxPrimitive,
} from "@ui-sdk/react/checkbox";
import type * as React from "react";

import type { PlainProps } from "./plain-props";

/** A checkbox (role="checkbox", aria-checked), with no styles of its own. */
function Checkbox(
	props: PlainProps<React.ComponentProps<typeof CheckboxPrimitive>>,
) {
	return <CheckboxPrimitive {...props} />;
}

export { Checkbox, CheckboxIndicator };
