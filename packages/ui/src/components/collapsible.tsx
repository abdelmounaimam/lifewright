"use client";

import {
	Collapsible as CollapsiblePrimitive,
	CollapsiblePanel,
	CollapsibleTrigger as CollapsibleTriggerPrimitive,
} from "@ui-sdk/react/collapsible";
import type * as React from "react";

import type { PlainProps } from "./plain-props";

function Collapsible(
	props: PlainProps<React.ComponentProps<typeof CollapsiblePrimitive>>,
) {
	return <CollapsiblePrimitive {...props} />;
}

function CollapsibleTrigger(
	props: PlainProps<React.ComponentProps<typeof CollapsibleTriggerPrimitive>>,
) {
	return <CollapsibleTriggerPrimitive {...props} />;
}

function CollapsibleContent(
	props: PlainProps<React.ComponentProps<typeof CollapsiblePanel>>,
) {
	return <CollapsiblePanel {...props} />;
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent };
