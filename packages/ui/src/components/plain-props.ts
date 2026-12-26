import type * as React from "react";

// ui-sdk parts accept className and children as functions of their state. The wrappers take
// plain strings and nodes only, so `cn()` and the apps never meet a function.
export type PlainProps<P> = Omit<P, "className" | "children"> & {
	className?: string;
	children?: React.ReactNode;
};

// Where focus goes as a popup opens or closes. The wrappers take a ref, or false to leave focus alone;
// ui-sdk takes an element, a selector, a function or "none".
export type BaseFocus = React.RefObject<HTMLElement | null> | boolean;
export function focusTarget<T>(
	target: T | BaseFocus | undefined,
): T | "none" | (() => HTMLElement | null) | undefined {
	if (target === false) return "none";
	if (target === true) return undefined;
	if (target && typeof target === "object" && "current" in target)
		return () => target.current;
	return target as T | undefined;
}
