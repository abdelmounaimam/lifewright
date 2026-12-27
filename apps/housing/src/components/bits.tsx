// The small pieces that several screens of the app share.

import { useViewer } from "@lifewright/app/screen";
import { cn } from "@lifewright/ui/utils";
import { HouseIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { VisitRow } from "#/housing/contract";
import { textsFor } from "#/housing/text";

/** Amounts, surfaces, distances, days and hours, as this person writes them. */
export const useTexts = () => textsFor(useViewer());

/** Where a visit is, and "Advert" before an address that nobody gave for the visit itself. */
export const addressOf = (v: Pick<VisitRow, "address" | "addressBy">) =>
	!v.address
		? "Address not said"
		: v.addressBy
			? v.address
			: `Advert: ${v.address}`;

/** What nobody said is written, never left blank and never shown as zero. */
export const NotSaid = () => (
	<span className="text-muted-foreground">not said</span>
);

/** The words of a stranger: text, never markup. */
export const Pasted = ({ children }: { children: string }) => (
	<p className="whitespace-pre-line break-words text-body text-muted-foreground">
		{children}
	</p>
);

/** The first photo of a home, from the site that shows it; a small house when there is none, or when
 * the site does not give it. */
export function Photo({
	src,
	className,
}: {
	src: string | null | undefined;
	className?: string;
}) {
	const [failed, setFailed] = useState<string | null>(null);
	const image = useRef<HTMLImageElement>(null);
	useEffect(() => {
		// a page drawn on the server: the photo may have failed before anyone listened
		const { current: i } = image;
		if (src && i?.complete && i.naturalWidth === 0) setFailed(src);
	}, [src]);
	const box = cn("shrink-0 rounded-xl bg-muted", className);
	return src && failed !== src ? (
		<img
			ref={image}
			src={src}
			alt=""
			loading="lazy"
			// the site is not told which page shows its photo
			referrerPolicy="no-referrer"
			onError={() => setFailed(src)}
			className={cn(box, "object-cover")}
		/>
	) : (
		<span
			aria-hidden="true"
			className={cn(box, "grid place-items-center text-muted-foreground")}
		>
			<HouseIcon className="size-5" />
		</span>
	);
}
