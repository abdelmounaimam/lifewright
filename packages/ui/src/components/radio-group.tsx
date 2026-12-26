import {
	RadioGroup as RadioGroupPrimitive,
	RadioIndicator,
	Radio as RadioPrimitive,
} from "@ui-sdk/react/radio";
import type * as React from "react";

import type { PlainProps } from "./plain-props";

/** A group of radios: one tab stop, arrow keys move the choice. No styles of its own. */
function RadioGroup<T extends string = string>(
	props: PlainProps<React.ComponentProps<typeof RadioGroupPrimitive<T>>>,
) {
	return <RadioGroupPrimitive<T> {...props} />;
}

/** One radio of a RadioGroup. No styles of its own. */
function RadioGroupItem(
	props: PlainProps<React.ComponentProps<typeof RadioPrimitive>>,
) {
	return <RadioPrimitive {...props} />;
}

export { RadioGroup, RadioGroupItem, RadioIndicator };
