// The files a phone asks for by a fixed name: the web manifest, the service worker, the icons. All of
// them are made from module.json and mark.svg while the app is built, so an app has no copy to keep in
// step and no name to change twice.

import { readFileSync } from "node:fs";

import sharp from "sharp";

import { CHROME } from "../chrome.ts";
import { accentHex } from "./color.ts";

export type Brand = {
	id: string;
	name: string;
	tagline: string;
	accent: number;
	mark: string;
};

/**
 * The drawing inside a mark.svg: what is between its <svg> tags, on a 32 by 32 grid, in currentColor.
 * It is written into the page as it is, so a file that carries a script is refused.
 */
export function markOf(svg: string, where: string): string {
	const inside = /<svg\b[^>]*\bviewBox="0 0 32 32"[^>]*>([\s\S]*)<\/svg>/.exec(
		svg,
	)?.[1];
	if (!inside?.trim())
		throw new Error(`${where}: an <svg viewBox="0 0 32 32"> with a drawing`);
	if (/<script|<foreignObject|\son[a-z]+\s*=|javascript:/i.test(inside))
		throw new Error(`${where}: a drawing only, no script`);
	return inside
		.replace(/<!--[\s\S]*?-->/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/** A square icon: `radius` 0 for full bleed (maskable, Apple), `scale` of the mark, `tile` off for the
 * mark alone. */
function icon(
	{ mark, accent }: Brand,
	{ radius = 8, scale = 1, tile = true } = {},
) {
	const offset = 16 - 16 * scale;
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${
		tile
			? `<rect width="32" height="32" rx="${radius}" fill="${accentHex(accent)}"/>`
			: ""
	}<g color="#ffffff" transform="translate(${offset} ${offset}) scale(${scale})">${mark}</g></svg>`;
}

const png = (svg: string, size: number) =>
	// the drawing is 32 units wide: the density that draws it at the size asked, never scaled up
	sharp(Buffer.from(svg), { density: Math.max(72, (72 * size) / 32) })
		.resize(size, size)
		.png({ compressionLevel: 9 })
		.toBuffer();

/** An ICO file may hold PNGs as they are. */
function ico(images: { size: number; data: Buffer }[]): Buffer {
	const header = Buffer.alloc(6 + 16 * images.length);
	header.writeUInt16LE(1, 2);
	header.writeUInt16LE(images.length, 4);
	let offset = header.length;
	for (const [i, { size, data }] of images.entries()) {
		const entry = 6 + 16 * i;
		header.writeUInt8(size, entry);
		header.writeUInt8(size, entry + 1);
		header.writeUInt16LE(1, entry + 4);
		header.writeUInt16LE(32, entry + 6);
		header.writeUInt32LE(data.length, entry + 8);
		header.writeUInt32LE(offset, entry + 12);
		offset += data.length;
	}
	return Buffer.concat([header, ...images.map((i) => i.data)]);
}

const manifest = ({ name, tagline }: Brand) => ({
	id: "/",
	name,
	short_name: name,
	description: tagline,
	lang: "en",
	start_url: "/",
	scope: "/",
	display: "standalone",
	orientation: "any",
	background_color: CHROME.light,
	theme_color: CHROME.light,
	icons: [
		{
			src: "/favicon.svg",
			sizes: "any",
			type: "image/svg+xml",
			purpose: "any",
		},
		...[192, 512].flatMap((size) => [
			{
				src: `/icon-${size}.png`,
				sizes: `${size}x${size}`,
				type: "image/png",
				purpose: "any",
			},
			{
				src: `/icon-maskable-${size}.png`,
				sizes: `${size}x${size}`,
				type: "image/png",
				purpose: "maskable",
			},
		]),
		{ src: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
	],
});

/** The service worker with the app's id and name. */
export function serviceWorker({ id, name }: Pick<Brand, "id" | "name">) {
	const source = readFileSync(new URL("../sw/sw.js", import.meta.url), "utf8");
	const line = /^const APP = .*$/m;
	if (!line.test(source)) throw new Error("sw.js: no `const APP` line");
	return source.replace(
		line,
		() => `const APP = ${JSON.stringify({ id, name })}`,
	);
}

export type PublicFile = { type: string; body: string | Buffer };

/** Every generated file, by the path it is served at. */
export async function publicFiles(
	brand: Brand,
): Promise<Map<string, PublicFile>> {
	const rounded = icon(brand);
	// maskable: the launcher crops to a circle or squircle of 80% at most, so the mark stays in the middle
	const maskable = icon(brand, { radius: 0, scale: 0.7 });
	// iOS rounds the corners itself and shows transparency as black
	const apple = icon(brand, { radius: 0, scale: 0.8 });
	// Android's notification badge (status bar): only the alpha counts, so the mark alone on transparent
	const badge = icon(brand, { scale: 1.2, tile: false });

	const [icon192, icon512, mask192, mask512, touch, badge96, fav16, fav32] =
		await Promise.all([
			png(rounded, 192),
			png(rounded, 512),
			png(maskable, 192),
			png(maskable, 512),
			png(apple, 180),
			png(badge, 96),
			png(rounded, 16),
			png(rounded, 32),
		]);
	const image = (body: Buffer): PublicFile => ({ type: "image/png", body });
	return new Map<string, PublicFile>([
		["/sw.js", { type: "text/javascript", body: serviceWorker(brand) }],
		[
			"/manifest.webmanifest",
			{
				type: "application/manifest+json",
				body: JSON.stringify(manifest(brand)),
			},
		],
		// a private app: no search engine has any business in it
		[
			"/robots.txt",
			{ type: "text/plain", body: "User-agent: *\nDisallow: /\n" },
		],
		["/favicon.svg", { type: "image/svg+xml", body: rounded }],
		[
			"/favicon.ico",
			{
				type: "image/x-icon",
				body: ico([
					{ size: 16, data: fav16 },
					{ size: 32, data: fav32 },
				]),
			},
		],
		["/icon-192.png", image(icon192)],
		["/icon-512.png", image(icon512)],
		["/icon-maskable-192.png", image(mask192)],
		["/icon-maskable-512.png", image(mask512)],
		["/apple-touch-icon.png", image(touch)],
		["/badge-96.png", image(badge96)],
	]);
}
