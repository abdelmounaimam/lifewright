import { cn } from "@lifewright/ui/utils";
import { useState } from "react";

import type { Outfit, Picture } from "#/lib/contract";
import { blurOf, isDrawn, markDrawn, srcSetOf } from "#/lib/images";
import { originalUrl, pictureUrl } from "#/lib/pictures";

/** `sizes` for each place a picture of an outfit shows up, so the browser takes the width it needs. */
export const OUTFIT_SIZES = {
	/** Cards: 2 columns on phones up to 5 on wide screens. */
	card: "(min-width: 1536px) 18vw, (min-width: 1024px) 24vw, (min-width: 768px) 31vw, 48vw",
	/** Thumbnails of the views under the picture (80 to 96 px, a quarter of the column on desktops). */
	thumb: "(min-width: 1024px) 140px, 96px",
	/** The page of an outfit and the full-screen viewer. */
	page: "(min-width: 1024px) 560px, 100vw",
} as const;

/** The file each card really drew (the browser's pick among the widths), already in the cache. */
const cardFile = new Map<string, string>();

/** An outfit that has its picture. */
export type Pictured = Pick<Outfit, "id" | "styledFor"> & { picture: Picture };
export const isPictured = <O extends Outfit>(o: O): o is O & Pictured =>
	o.status === "done" && o.picture !== null;

interface Props {
	outfit: Pictured;
	/** One of OUTFIT_SIZES. */
	sizes: string;
	/** Classes of the <img> (fit, position). */
	className?: string;
	/** The picture as it is kept, drawn over the screen's one once loaded (zoom in the viewer). */
	original?: boolean;
	priority?: boolean;
	alt?: string;
}

/**
 * The picture of an outfit: a tiny blurred copy at once, then the width its place needs, fading in. One already drawn
 * on a card is laid under the bigger one, so the page (and its View Transition snapshot) never starts on a blur.
 */
export function OutfitPhoto(props: Props) {
	return <Photo key={props.outfit.picture.id} {...props} />;
}

function Photo({
	outfit,
	sizes,
	className,
	original,
	priority,
	alt = "",
}: Props) {
	const { picture } = outfit;
	const of = outfit.styledFor?.id;
	const [known] = useState(() => isDrawn(picture.id, sizes));
	const [loaded, setLoadedState] = useState(known);
	const setLoaded = (el: HTMLImageElement) => {
		if (loaded) return;
		markDrawn(picture.id, sizes);
		if (sizes === OUTFIT_SIZES.card && el.currentSrc)
			cardFile.set(picture.id, el.currentSrc);
		setLoadedState(true);
	};
	const [under] = useState(() =>
		sizes !== OUTFIT_SIZES.card && !known
			? (cardFile.get(picture.id) ?? null)
			: null,
	);
	const [originalLoaded, setOriginalLoaded] = useState(false);
	const blur = blurOf(picture);
	const img = cn(className, "absolute inset-0 size-full");

	return (
		<span className="relative block size-full overflow-hidden">
			{/* Both stay under the picture while it fades in, so there is never a flash of the empty frame. */}
			{under && (
				<img
					src={under}
					alt=""
					aria-hidden
					draggable={false}
					decoding="sync"
					className={img}
				/>
			)}
			{blur && !under && !known && (
				<img
					src={blur}
					alt=""
					aria-hidden
					draggable={false}
					className={cn(img, "scale-105 blur-[8px]")}
				/>
			)}
			<img
				alt={alt}
				src={pictureUrl(picture.id, 640, of)}
				srcSet={srcSetOf(picture, of)}
				sizes={sizes}
				width={picture.w}
				height={picture.h}
				loading={priority ? "eager" : "lazy"}
				fetchPriority={priority ? "high" : undefined}
				decoding={known ? "sync" : "async"}
				draggable={false}
				ref={(el) => {
					if (el?.complete && el.naturalWidth > 0) setLoaded(el);
				}}
				onLoad={(e) => setLoaded(e.currentTarget)}
				className={cn(
					img,
					!known &&
						"transition-opacity duration-300 motion-reduce:transition-none",
					loaded ? "opacity-100" : "opacity-0",
				)}
			/>
			{original && (
				<img
					src={originalUrl(picture.id, undefined, of)}
					alt=""
					draggable={false}
					onLoad={() => setOriginalLoaded(true)}
					className={cn(
						img,
						"transition-opacity duration-300 motion-reduce:transition-none",
						originalLoaded ? "opacity-100" : "opacity-0",
					)}
				/>
			)}
		</span>
	);
}
