// Work on pictures, with sharp. It is a program of 20 MB: only an app that imports this file carries it.
//
//   createAppServer({ ..., files: { clean: cleanPicture } })

import { UserError } from "@lifewright/platform/http";
import sharp from "sharp";

/** The longest side that is kept: enough for a whole screen, a tenth of what a phone sends. */
const SIDE = 2400;

const MEGA = 1_000_000;
/**
 * The most pixels that are read. A file of 2 KB can hold a hundred million of them, and fill the memory of the
 * server. A photo of 50 megapixels, the most a phone usually takes, is read in strips: 60 MB of memory, 190 MB
 * for a progressive JPEG.
 */
const PIXELS_MAX = 50.5 * MEGA;
/** AVIF and interlaced PNG are read whole, up to 28 bytes a pixel: 350 MB. */
const WHOLE_MAX = 12.6 * MEGA;

// what it has read is not worth its memory: the same picture is never cleaned twice
sharp.cache(false);

const unreadable = (err: unknown) => {
	console.warn(
		"[files] picture not read:",
		err instanceof Error ? err.message : err,
	);
	return new UserError(
		"invalid",
		"This picture cannot be read. Send another one, or the same as JPEG.",
	);
};

/** Its first bytes say how large it is: nothing is decoded yet. */
async function measured(bytes: Uint8Array) {
	const { format, width, height, isProgressive, hasAlpha } = await sharp(bytes)
		.metadata()
		.catch((err: unknown) => {
			throw unreadable(err);
		});
	if (!["jpeg", "png", "webp", "heif"].includes(format))
		throw unreadable(`${format} is not taken`);
	const whole = format === "heif" || (format === "png" && isProgressive);
	const most = whole ? WHOLE_MAX : PIXELS_MAX;
	const pixels = width * height;
	if (pixels > most)
		throw new UserError(
			"invalid",
			`This picture has ${Math.ceil(pixels / MEGA)} megapixels, and ${Math.floor(most / MEGA)} is the most${whole ? " in this format: send it as JPEG" : ": send a smaller one"}.`,
		);
	return { hasAlpha, limitInputPixels: most };
}

/** One at a time in the whole server: ten photos sent together take the memory of one. */
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
	const mine = last.then(work);
	last = mine.catch(() => {});
	return mine;
}

/**
 * A photo ready to be kept: the right way up, in the colours every screen knows, not larger than it needs to
 * be, and with nothing of what the phone wrote in it (where, when, with what). JPEG, or WebP when a part of it
 * is transparent.
 */
export async function cleanPicture(
	bytes: Uint8Array,
	{ side = SIDE }: { side?: number } = {},
): Promise<Uint8Array> {
	const { hasAlpha, limitInputPixels } = await measured(bytes);
	return inTurn(() => {
		const ready = sharp(bytes, { limitInputPixels }).autoOrient().resize({
			width: side,
			height: side,
			fit: "inside",
			withoutEnlargement: true,
		});
		return (
			hasAlpha ? ready.webp({ quality: 88 }) : ready.jpeg({ quality: 88 })
		)
			.toBuffer()
			.catch((err: unknown) => {
				throw unreadable(err);
			});
	});
}
