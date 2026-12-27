// The pictures of a person, on top of the files of the frame: kept with their size and a blurred copy, given at the
// width a screen needs. A small version is made when it is asked for (20 ms at 160 px, 200 at 1280, from a kept photo of 2400) and
// the last ones stay in memory. The browser keeps its own too, and asks each time whether it may still show them: one that
// was erased, or that is someone else's, is not shown again.

import { cleanPicture } from "@lifewright/app/pictures";
import sharp from "sharp";

import { WIDTHS } from "#/lib/pictures";
import type { Picture } from "#/rack/contract";
import type { Me } from "#/server/me";

/** Keeps a picture that is ready (cleaned, or made by the app). */
export async function keepPicture(me: Me, bytes: Uint8Array): Promise<Picture> {
	const { width, height, autoOrient } = await sharp(bytes).metadata();
	const blur = await sharp(bytes)
		.resize(12, 12, { fit: "inside" })
		.webp({ quality: 40 })
		.toBuffer();
	const { id } = await me.files.put(bytes);
	return {
		id,
		w: autoOrient?.width ?? width,
		h: autoOrient?.height ?? height,
		blur: blur.toString("base64"),
	};
}

/** A picture that someone sent or that a page gave: cleaned of what the phone wrote in it, then kept. */
export const keepSent = async (me: Me, bytes: Uint8Array) =>
	keepPicture(me, await cleanPicture(bytes));

/** The id of a file: the sha256 of its bytes. */
export const FILE_ID = /^[0-9a-f]{64}$/;

const HELD_MAX = 24_000_000;
const held = new Map<string, Buffer>();
let heldBytes = 0;

/** The picture at a width, in WebP; null: no such file for this person. */
export async function atWidth(me: Me, id: string, width: number) {
	// whose picture it is is asked each time; only the work on it is remembered
	if (!(await me.files.find(id))) return null;
	const key = `${id}:${width}`;
	const known = held.get(key);
	if (known) {
		held.delete(key);
		held.set(key, known);
		return known;
	}
	const file = await me.files.read(id);
	if (!file) return null;
	const small = await sharp(file.bytes)
		.autoOrient()
		.resize({ width, withoutEnlargement: true })
		.webp({ quality: 82 })
		.toBuffer();
	if (!held.has(key)) heldBytes += small.length;
	held.set(key, small);
	for (const [k, b] of held) {
		if (heldBytes <= HELD_MAX) break;
		held.delete(k);
		heldBytes -= b.length;
	}
	return small;
}

/** Nothing of a picture that was erased stays in memory. */
export function forgetPicture(id: string) {
	for (const [k, b] of held)
		if (k.startsWith(`${id}:`)) {
			held.delete(k);
			heldBytes -= b.length;
		}
}

const PICTURE = {
	"x-content-type-options": "nosniff",
	"content-security-policy": "default-src 'none'; sandbox",
};

/** "Outfit of 27 December" as a file name that no header can be broken with. */
const fileName = (name: string, type: string) =>
	`${name.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "picture"}.${type.split("/")[1]?.replace("jpeg", "jpg") ?? "jpg"}`;

/**
 * The answer for one picture of `me`, who was checked before. `w`: one of WIDTHS, else as it is kept. `shared`: it is
 * shown to a visitor of a link, whose browser asks again each time: a link that is closed shows nothing more.
 */
export async function givePicture(
	request: Request,
	me: Me,
	id: string,
	{ shared = false }: { shared?: boolean } = {},
): Promise<Response> {
	const q = new URL(request.url).searchParams;
	const w = Number(q.get("w"));
	const name = q.get("name");
	if (!q.has("w") && !shared) {
		const res = await me.files.give(request, id);
		if (name && res.ok)
			res.headers.set(
				"content-disposition",
				`attachment; filename*=UTF-8''${encodeURIComponent(fileName(name, res.headers.get("content-type") ?? ""))}`,
			);
		return res;
	}
	const width = WIDTHS.find((x) => x === w);
	const small = width && FILE_ID.test(id) ? await atWidth(me, id, width) : null;
	if (!small)
		return new Response("No such picture.", {
			status: 404,
			headers: PICTURE,
		});
	const etag = `"${id}-${width}"`;
	const headers = {
		...PICTURE,
		"content-type": "image/webp",
		...(shared
			? { "cache-control": "private, no-store" }
			: { "cache-control": "private, no-cache", etag }),
	};
	return !shared && request.headers.get("if-none-match") === etag
		? new Response(null, { status: 304, headers })
		: new Response(new Uint8Array(small), { headers });
}
