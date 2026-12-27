import { cn } from "@lifewright/ui/utils";
import { useState } from "react";

import type { Picture } from "#/lib/contract";
import {
	blurOf,
	isDrawn,
	markDrawn,
	srcSetOf,
	usePictureOwner,
} from "#/lib/images";
import { pictureUrl } from "#/lib/pictures";

type Props = {
	photo: Picture;
	/** One of SIZES: how wide the photo is drawn, so the browser downloads the right width. */
	sizes: string;
	alt?: string;
	/** Classes of the <img> (fit, size inside the box). */
	className?: string;
	/** Classes of the box around it; it fills its parent by default. */
	boxClassName?: string;
	/** First visible photos: loaded right away with high priority. */
	priority?: boolean;
	/** Drawn over a smaller copy already on screen: no blurred preview and no fade, it replaces the copy. */
	over?: boolean;
	/** The photo is loaded (or was already). */
	onLoad?: () => void;
};

/**
 * A photo of a piece, at the width its place needs. A tiny blurred copy shows while it loads, then the photo fades in.
 * Keyed by its id, so a colour change starts fresh.
 */
export function PieceImage(props: Props) {
	return <Photo key={props.photo.id} {...props} />;
}

function Photo({
	photo,
	sizes,
	alt = "",
	className,
	boxClassName,
	priority,
	over,
	onLoad,
}: Props) {
	const of = usePictureOwner();
	const [known] = useState(() => isDrawn(photo.id, sizes));
	const [loaded, setLoadedState] = useState(known);
	const setLoaded = () => {
		if (loaded) return;
		markDrawn(photo.id, sizes);
		setLoadedState(true);
		onLoad?.();
	};
	const blur = blurOf(photo);
	return (
		<span className={cn("relative block size-full", boxClassName)}>
			{!over && blur && !loaded && (
				<img
					src={blur}
					alt=""
					aria-hidden
					draggable={false}
					className={cn(className, "absolute inset-0 size-full blur-[6px]")}
				/>
			)}
			<img
				alt={alt}
				src={pictureUrl(photo.id, 640, of)}
				srcSet={srcSetOf(photo, of)}
				sizes={sizes}
				width={photo.w}
				height={photo.h}
				loading={priority ? "eager" : "lazy"}
				fetchPriority={priority ? "high" : undefined}
				decoding={known ? "sync" : "async"}
				draggable={false}
				// already in the cache, or loaded before the page was awake: no load event will come
				ref={(el) => {
					if (el?.complete && el.naturalWidth > 0) setLoaded();
				}}
				onLoad={setLoaded}
				className={cn(
					className,
					"relative",
					!known &&
						!over &&
						"transition-opacity duration-300 motion-reduce:transition-none",
					loaded || !blur ? "opacity-100" : "opacity-0",
				)}
			/>
		</span>
	);
}
