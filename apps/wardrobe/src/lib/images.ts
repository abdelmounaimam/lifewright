import { createContext, useContext } from "react";

import type { Outfit, Picture } from "#/lib/contract";
import { pictureUrl, WIDTHS } from "#/lib/pictures";

/**
 * What a photo field takes, named one by one: an iPhone then sends JPEG by itself, and not the HEIC it keeps, which
 * cannot be read here.
 */
export const PHOTO_TYPES = "image/jpeg,image/png,image/webp";

/** Why a file was not taken: a HEIC chosen on a computer, or something that is no photo. */
export const refusedPhoto = (file: { name: string; type: string }) =>
	/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name)
		? "This photo is a HEIC, which cannot be read here. Export it as JPEG, then add it."
		: "Only a photo in JPEG, PNG or WebP can be read here.";

/** `sizes` for each place a photo of a piece shows up, so the browser picks the width it needs. */
export const SIZES = {
	/** Tiles: 2 columns on phones, 3 then 4 on wider screens. */
	tile: "(min-width: 1536px) 20vw, (min-width: 768px) 30vw, 48vw",
	/** Dock, swatches, list rows: small squares. */
	thumb: "64px",
	/** An outfit laid flat, 3 per row. */
	flatLay: "(min-width: 640px) 200px, 33vw",
	/** The page of a piece: full width on phones, the left column (about 620px at most) on desktops. */
	page: "(min-width: 1024px) 620px, 100vw",
} as const;

export const blurOf = (p: Pick<Picture, "blur">) =>
	p.blur ? `data:image/webp;base64,${p.blur}` : undefined;

/**
 * Whose pictures are drawn below, when they are not one's own: the person dressed, or the one an outfit was made for.
 * The server gives a picture to its owner, and to someone who dresses them and names them.
 */
export const PictureOwner = createContext<string | undefined>(undefined);
export const usePictureOwner = () => useContext(PictureOwner);

/** The widths under the picture's own, then the first one that holds it whole. */
export const srcSetOf = (p: Pick<Picture, "id" | "w">, of?: string) => {
	const whole = WIDTHS.findIndex((w) => w >= p.w);
	return WIDTHS.slice(0, whole < 0 ? undefined : whole + 1)
		.map((w) => `${pictureUrl(p.id, w, of)} ${Math.min(w, p.w)}w`)
		.join(", ");
};

const preloaded = new Set<string>();

/** Warms the browser's cache for photos about to be shown (a tapped colour, the next place). */
export function preloadImages(
	photos: Pick<Picture, "id" | "w">[],
	sizes: string,
	of?: string,
) {
	if (typeof document === "undefined") return;
	for (const photo of photos) {
		const key = `${photo.id}|${sizes}|${of ?? ""}`;
		if (preloaded.has(key)) continue;
		preloaded.add(key);
		const link = document.createElement("link");
		link.rel = "preload";
		link.as = "image";
		link.setAttribute("imagesrcset", srcSetOf(photo, of));
		link.setAttribute("imagesizes", sizes);
		document.head.appendChild(link);
	}
}

/**
 * Photos already drawn at a given `sizes` in this page's life: the next mount draws them at once, without the fade, so
 * the snapshot of a View Transition holds the photo and not an empty frame.
 */
const drawn = new Set<string>();
export const isDrawn = (id: string, sizes: string) =>
	drawn.has(`${id}|${sizes}`);
export const markDrawn = (id: string, sizes: string) =>
	drawn.add(`${id}|${sizes}`);

/** One picture that stands for an outfit: its own, or the photo of its first piece while it is laid flat. */
export function coverOf(
	outfit: Pick<Outfit, "status" | "picture" | "pieces" | "styledFor">,
): string | null {
	const photo =
		(outfit.status === "done" ? outfit.picture : null) ??
		outfit.pieces.find((p) => p.photo)?.photo;
	return photo ? pictureUrl(photo.id, 640, outfit.styledFor?.id) : null;
}
