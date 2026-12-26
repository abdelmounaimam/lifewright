import { Switch as SwitchPrimitive, SwitchThumb } from "@ui-sdk/react/switch";
import type * as React from "react";

import { cn } from "../lib/utils";
import type { PlainProps } from "./plain-props";

/** An on/off switch (role="switch", aria-checked), with no styles of its own. */
function Switch(
	props: PlainProps<React.ComponentProps<typeof SwitchPrimitive>>,
) {
	return <SwitchPrimitive {...props} />;
}

/**
 * The switch drawn with iOS proportions: a 31 x 51 px track with a 27 px white thumb (2 px inset, a
 * soft shadow), the accent when on; `sm` is 24 x 40 with a 20 px thumb for a dense row. Disabled: half
 * opacity, a flat thumb and a grey track when on, so it never reads as a live switch. The hit area
 * reaches past the track (::after), so the target stays at least 44 px tall.
 */
function SwitchControl({
	className,
	size = "default",
	...props
}: PlainProps<React.ComponentProps<typeof SwitchPrimitive>> & {
	size?: "sm" | "default";
}) {
	return (
		<SwitchPrimitive
			data-size={size}
			className={cn(
				"peer group/switch relative inline-flex shrink-0 items-center rounded-full border-2 border-transparent outline-none transition-colors duration-200 after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-[size=default]:h-7.75 data-[size=default]:w-12.75 data-[size=sm]:h-6 data-[size=sm]:w-10 dark:aria-invalid:ring-destructive/40 data-checked:bg-primary data-unchecked:bg-input data-disabled:cursor-not-allowed data-disabled:opacity-50 data-disabled:data-checked:bg-subtle-foreground data-disabled:after:cursor-not-allowed",
				className,
			)}
			{...props}
		>
			<SwitchThumb className="pointer-events-none block rounded-full bg-white shadow-[0_2px_5px_rgb(0_0_0/0.18),0_0_0_0.5px_rgb(0_0_0/0.05)] transition-transform duration-200 ease-out group-data-disabled/switch:shadow-[0_0_0_0.5px_rgb(0_0_0/0.12)] group-data-[size=default]/switch:size-6.75 group-data-[size=sm]/switch:size-5 data-unchecked:translate-x-0 group-data-[size=default]/switch:data-checked:translate-x-5 group-data-[size=sm]/switch:data-checked:translate-x-4 motion-reduce:transition-none" />
		</SwitchPrimitive>
	);
}

export { Switch, SwitchControl, SwitchThumb };
