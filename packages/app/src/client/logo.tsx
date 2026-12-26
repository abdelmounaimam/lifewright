import { cn } from "@lifewright/ui/utils";

import { APP } from "../identity";

/** The app's mark on its accent tile: the drawing of the app's mark.svg, the same as its icons. */
export function Logo({ className }: { className?: string }) {
	return (
		<svg
			viewBox="0 0 32 32"
			className={cn("shrink-0", className)}
			aria-hidden="true"
		>
			<rect width="32" height="32" rx="8" className="fill-primary" />
			<g
				className="text-primary-foreground"
				// a file of the app itself, read when it was built
				dangerouslySetInnerHTML={{ __html: APP.mark }}
			/>
		</svg>
	);
}
