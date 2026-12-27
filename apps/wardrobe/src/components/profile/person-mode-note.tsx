import { Link } from "@lifewright/ui/link";
import { cn } from "@lifewright/ui/utils";

import { PERSON_MODE_TEXT, type PersonMode } from "#/lib/contract";

/**
 * How the outfit is (or will be) drawn, when it is not from all of the person's photos: "Generated on a mannequin:
 * add a face photo to see yourself", with the way to the photos of the profile. Review and the page of an outfit.
 */
export function PersonModeNote({
	mode,
	className,
}: {
	mode: PersonMode;
	className?: string;
}) {
	const text = PERSON_MODE_TEXT[mode];
	return (
		<p
			className={cn(
				"flex flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground",
				className,
			)}
		>
			<span className="caps text-foreground">{text.title}</span>
			{text.hint && (
				<span>
					<Link
						to="/profile"
						className="text-foreground underline underline-offset-2"
					>
						{text.hint.replace(/\.$/, "")}
					</Link>
					.
				</span>
			)}
		</p>
	);
}
