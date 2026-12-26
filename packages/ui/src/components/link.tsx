import {
	createLink,
	type LinkComponent,
	Link as RouterLink,
} from "@tanstack/react-router";
import { Button as ButtonPrimitive } from "@ui-sdk/react/button";
import type { VariantProps } from "class-variance-authority";
import type * as React from "react";

import { Button, type buttonVariants } from "./button";

// Links render through ui-sdk's Button, so the agent bridge lists them with a press action (a plain
// <a> or router link is invisible to it). The element stays an <a>: same semantics, same styles.

/** An anchor, for links outside the app (a video, a page of another site). */
function Anchor(props: React.ComponentProps<"a">) {
	return <ButtonPrimitive render={<a {...props} />} />;
}

/** The router's Link, with the same props and typing as TanStack Router's. */
const Link = createLink(Anchor);

/** The look of a Button: its variant, size and extra classes, and what it shows. */
type ButtonLook = VariantProps<typeof buttonVariants> & {
	className?: string;
	children?: React.ReactNode;
};

/** An external anchor that looks like a Button (same variants and sizes). */
function ButtonAnchor({
	variant,
	size,
	className,
	children,
	...props
}: Omit<React.ComponentProps<"a">, "className" | "children"> & ButtonLook) {
	return (
		<Button
			variant={variant}
			size={size}
			className={className}
			render={<a {...props} />}
		>
			{children}
		</Button>
	);
}

function RouterButtonLink({
	variant,
	size,
	className,
	children,
	...props
}: ButtonLook & React.ComponentProps<typeof RouterLink>) {
	return (
		<Button
			variant={variant}
			size={size}
			className={className}
			render={<RouterLink {...props} />}
		>
			{children}
		</Button>
	);
}

/**
 * The router's Link that looks like a Button (same variants and sizes), with TanStack Router's
 * typing of `to`, `params` and `search`. The Button renders the router's own Link, so navigation,
 * preloading and the active state are the router's.
 */
const ButtonLink = RouterButtonLink as unknown as LinkComponent<
	(
		props: ButtonLook &
			Omit<React.ComponentProps<"a">, "className" | "children">,
	) => React.ReactElement
>;

export { Anchor, ButtonAnchor, ButtonLink, Link };
