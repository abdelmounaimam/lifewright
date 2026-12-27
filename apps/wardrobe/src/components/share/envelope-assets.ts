import type { EnvelopeScene } from "#/components/share/envelope-scene";
import type { EnvelopeArea } from "#/components/share/envelope-timeline";
import { appScroller, portalRoot } from "#/lib/shell";

/*
 * What the share envelope needs before the Share tap, kept apart from its component: the WebGL check, the display
 * images made into bitmaps at pick time, the grid area, and the warm scene (envelope-scene.ts) built in idle time.
 */

let sceneModule: typeof import("./envelope-scene") | null = null;
/** three.js and the scene: their own chunk, fetched once. */
export const loadScene = () =>
	import("./envelope-scene").then((m) => {
		sceneModule = m;
		return m;
	});

// ---------- Prefetch ----------

let webglOk: boolean | null = null;
/** Whether this browser gives a WebGL context (asked once, the test context is let go at once). */
export function hasWebGL() {
	if (webglOk !== null) return webglOk;
	try {
		const c = document.createElement("canvas");
		const gl = (c.getContext("webgl2") ??
			c.getContext("webgl")) as WebGLRenderingContext | null;
		webglOk = Boolean(gl);
		gl?.getExtension("WEBGL_lose_context")?.loseContext();
	} catch {
		webglOk = false;
	}
	return webglOk;
}

const images = new Map<string, Promise<HTMLImageElement>>();
/** An outfit's display image, fetched with the session cookie and decoded, once per URL. */
function outfitImage(src: string) {
	let p = images.get(src);
	if (!p) {
		p = new Promise<HTMLImageElement>((resolve, reject) => {
			const img = new Image();
			img.crossOrigin = "use-credentials";
			img.onload = () =>
				img.decode().then(
					() => resolve(img),
					() => resolve(img),
				);
			img.onerror = reject;
			img.src = src;
		});
		p.catch(() => images.delete(src));
		images.set(src, p);
		// A handful at most: the last selection.
		if (images.size > 24) images.delete(images.keys().next().value!);
	}
	return p;
}

/** The grid area the veil covers: the scroll container, under the select bar when there is one. Shell coordinates. */
export function shareArea(shell: HTMLElement): EnvelopeArea {
	const s = shell.getBoundingClientRect();
	const r = appScroller()?.getBoundingClientRect() ?? s;
	let top = r.top - s.top;
	const above = document.querySelector<HTMLElement>("[data-envelope-above]");
	if (above) top = Math.max(top, above.getBoundingClientRect().bottom - s.top);
	return { top, bottom: r.bottom - s.top };
}

/** The stage the scene measures against: the app shell and its grid area. */
export const stageOf = (shell: HTMLElement) => ({
	shell,
	area: () => shareArea(shell),
});
/** A scene done with: back to the warm slot for the next tap. */
export const park = (scene: EnvelopeScene) =>
	sceneModule ? sceneModule.parkEnvelope(scene) : scene.dispose();

/** A photo to have ready: its display image, and the box it shows in (the texture is made at that size). */
export interface EnvelopePhoto {
	src: string | null | undefined;
	el?: HTMLElement | null;
}

/**
 * Gets the envelope ready ahead of the Share tap (select mode opening, a card picked, the outfit page): three and the
 * scene module, the paper, these photos as bitmaps, and a warm WebGL scene (context, textures, shaders), built in idle
 * time. The tap then only adds the cards.
 */
export function prefetchEnvelope(photos: EnvelopePhoto[] = []) {
	if (!hasWebGL()) return;
	for (const { src, el } of photos)
		if (src) cardBitmap(src, boxWidth(el)).catch(() => {});
	void loadScene()
		.then((m) => {
			const shell = portalRoot();
			if (shell) return m.warmEnvelope(stageOf(shell));
		})
		.catch(() => {});
}

/** Select mode closed or the outfit page left without sharing: the warm scene lets its WebGL context go. */
export function releaseEnvelope() {
	sceneModule?.releaseEnvelope();
}

/** The CSS width a photo box shows at, rounded up: the bitmaps are cached by it. */
const boxWidth = (el: HTMLElement | null | undefined) =>
	Math.ceil((el?.getBoundingClientRect().width || 200) / 32) * 32;

/** An image as a bitmap the size a card needs on this screen, upside down as WebGL wants it. */
function toBitmap(img: HTMLImageElement, box: number) {
	const width = Math.min(
		img.naturalWidth,
		Math.ceil((box * Math.min(window.devicePixelRatio || 1, 2) * 1.15) / 32) *
			32,
	);
	return createImageBitmap(img, {
		resizeWidth: width,
		resizeHeight: Math.round((width * img.naturalHeight) / img.naturalWidth),
		resizeQuality: "high",
		imageOrientation: "flipY",
	});
}

const bitmaps = new Map<string, Promise<ImageBitmap | HTMLImageElement>>();
/** The display image fetched and made into a bitmap when the card is picked (resizing costs tens of ms per photo). */
function cardBitmap(src: string, box: number) {
	const key = `${src} ${box}`;
	let p = bitmaps.get(key);
	if (!p) {
		p = outfitImage(src).then((img) => toBitmap(img, box).catch(() => img));
		p.catch(() => bitmaps.delete(key));
		bitmaps.set(key, p);
		if (bitmaps.size > 24) bitmaps.delete(bitmaps.keys().next().value!);
	}
	return p;
}

/**
 * The card's texture: the display image's bitmap when it is there in time (made at pick time), else the photo the card
 * already drew.
 */
export async function cardImage(item: {
	el: HTMLElement | null;
	src: string | null;
}): Promise<HTMLImageElement | ImageBitmap | null> {
	const drawn =
		item.el?.querySelector<HTMLImageElement>("img:not([aria-hidden])") ??
		item.el?.querySelector("img") ??
		null;
	const ready =
		drawn && drawn.complete && drawn.naturalWidth > 0 ? drawn : null;
	if (item.src) {
		const display = await Promise.race([
			cardBitmap(item.src, boxWidth(item.el)).catch(() => null),
			new Promise<null>((r) =>
				window.setTimeout(() => r(null), ready ? 300 : 2000),
			),
		]);
		if (display) return display;
	}
	if (!ready) return null;
	try {
		return await toBitmap(ready, boxWidth(item.el));
	} catch {
		return ready;
	}
}
