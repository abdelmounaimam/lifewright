// The files made from module.json and mark.svg: icons, manifest, service worker. And the service
// worker at work, in a vm with a fake Cache Storage and a fake network: a new build's assets replace
// the old ones, without ever leaving the app unable to open.

import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";

import sharp from "sharp";

import { accentHex } from "../src/vite/color";
import { markOf, publicFiles, serviceWorker } from "../src/vite/public-files";
import { fakeCaches } from "./browser";

const BRAND = {
	id: "example",
	name: "Example",
	tagline: "An app under test.",
	accent: 200,
	mark: '<circle cx="16" cy="16" r="8" fill="currentColor"/>',
};

test("a mark is a drawing on a 32 by 32 grid, and only that", () => {
	const svg = (inside: string, box = "0 0 32 32") =>
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${inside}</svg>`;
	assert.equal(markOf(svg("<!-- a dot -->\n <g/>\n"), "mark.svg"), "<g/>");
	for (const bad of [
		svg(""),
		svg("<g/>", "0 0 24 24"),
		svg("<script>x</script>"),
		svg('<g onclick="x"/>'),
		svg('<a href="javascript:x"/>'),
	])
		assert.throws(() => markOf(bad, "mark.svg"), /mark\.svg/, bad);
});

test("one name, one colour, one drawing make every file", async () => {
	const files = await publicFiles(BRAND);
	const manifest = JSON.parse(
		String(files.get("/manifest.webmanifest")?.body),
	) as {
		name: string;
		description: string;
		icons: { src: string; sizes: string }[];
	};
	assert.equal(manifest.name, "Example");
	assert.equal(manifest.description, BRAND.tagline);
	for (const { src, sizes } of manifest.icons) {
		const file = files.get(src);
		assert.ok(file, `${src} is in the manifest, not made`);
		if (sizes === "any") continue;
		const { width, height } = await sharp(file.body as Buffer).metadata();
		assert.equal(`${width}x${height}`, sizes, src);
	}
	assert.ok(String(files.get("/favicon.svg")?.body).includes(accentHex(200)));
	// Android draws the badge from its transparency
	const { data } = await sharp(files.get("/badge-96.png")?.body as Buffer)
		.raw()
		.toBuffer({ resolveWithObject: true });
	assert.equal(data[3], 0, "the corner of the badge is empty");
	// two images inside, 16 and 32
	assert.equal(
		Buffer.from(files.get("/favicon.ico")?.body ?? "").readUInt16LE(4),
		2,
	);
	assert.match(String(files.get("/robots.txt")?.body), /Disallow: \//);
});

test("the accent is the colour a browser gives to oklch(47% 0.1 hue)", () => {
	// read from a canvas in Chromium
	for (const [hue, hex] of [
		[30, "#8a4338"],
		[250, "#295e90"],
	] as const)
		assert.equal(accentHex(hue), hex);
});

// ---- the service worker ----

function worker(network: Record<string, string>, buildId: string) {
	const caches = fakeCaches();
	const fetched: string[] = [];
	const state = { offline: false };
	const on = new Map<string, (event: unknown) => void>();
	const ctx = vm.createContext({
		self: {
			addEventListener: (name: string, does: (event: unknown) => void) =>
				on.set(name, does),
			location: { origin: "http://x" },
		},
		caches: caches.api,
		fetch: async (asked: string | Request) => {
			if (state.offline) throw new TypeError("Failed to fetch");
			const { pathname } = new URL(
				typeof asked === "string" ? asked : asked.url,
				"http://x",
			);
			fetched.push(pathname);
			if (pathname.startsWith("/looks/"))
				return new Response("someone", {
					headers: { "cache-control": "private, no-cache" },
				});
			if (pathname === "/api/version")
				return new Response(JSON.stringify({ id: buildId }));
			return pathname in network
				? new Response(network[pathname])
				: new Response("", { status: 404 });
		},
		Response,
		URL,
	});
	vm.runInContext(serviceWorker(BRAND), ctx);
	return {
		caches,
		fetched,
		state,
		seed: async (paths: string[]) => {
			const c = await caches.api.open("example-assets-v1");
			for (const path of paths) await c.put(path, new Response("kept"));
		},
		/** What a page gets for a file; undefined: the worker leaves it to the browser. */
		get: async (path: string) => {
			let given: Promise<Response> | undefined;
			on.get("fetch")?.({
				request: new Request(`http://x${path}`),
				respondWith: (r: Promise<Response>) => (given = r),
				waitUntil: () => {},
			});
			const text = await (await given)?.text();
			await new Promise((done) => setTimeout(done, 5));
			return text;
		},
		refs: (text: string) => [...(ctx.assetRefs(text) as string[])].sort(),
		prune: (html: string) => ctx.pruneAssets(html) as Promise<void>,
	};
}

const HTML = `<link rel="stylesheet" href="/assets/styles-NEW.css"><script type="module">import("/assets/index-NEW.js")</script>`;
const NETWORK = {
	"/assets/index-NEW.js": `const m=["assets/log-NEW.js"];import{a}from"./utils-NEW.js";`,
	"/assets/log-NEW.js": "const w=`/assets/engine-SAME.wasm`",
	"/assets/utils-NEW.js": `export const x="node_modules/lib/assets/ghost.png"`,
	"/assets/styles-NEW.css": "@font-face{src:url(/assets/inter-SAME.woff2)}",
};
const ASSETS = "example-assets-v1";

test("the worker is named after the app, whatever its name holds", () => {
	const source = serviceWorker({ id: "example", name: 'A "$&" name' });
	assert.ok(
		source.includes('const APP = {"id":"example","name":"A \\"$&\\" name"}'),
	);
	new vm.Script(source);
});

test("assets are found absolute, bare and next to each other", () => {
	assert.deepEqual(
		worker({}, "b2").refs(
			`"/assets/a-1.js" ["assets/b-2.css"] from"./c-3.js" \`./d-4.wasm\` ./not-quoted.js`,
		),
		["/assets/a-1.js", "/assets/b-2.css", "/assets/c-3.js", "/assets/d-4.wasm"],
	);
});

test("a new build: old assets go, its own stay, its scripts are ready for offline", async () => {
	const w = worker(NETWORK, "b2");
	await w.seed([
		"/assets/index-OLD.js",
		"/assets/engine-SAME.wasm",
		"/assets/inter-OLD.woff2",
		"/assets/inter-SAME.woff2",
		"/icon-192.png",
	]);
	await w.prune(HTML);
	assert.deepEqual(w.caches.paths(ASSETS), [
		"/assets/engine-SAME.wasm",
		"/assets/index-NEW.js",
		"/assets/inter-SAME.woff2",
		"/assets/log-NEW.js",
		"/assets/styles-NEW.css",
		"/assets/utils-NEW.js",
		"/icon-192.png",
	]);
	assert.ok(!w.fetched.includes("/assets/engine-SAME.wasm"), "kept as it was");
	assert.equal(w.caches.text("example-meta-v1", "/__sw/build"), "b2");
	const before = w.fetched.length;
	await w.prune(HTML);
	assert.deepEqual(w.fetched.slice(before), ["/api/version"], "read once");
});

test("offline half way: nothing is deleted, the next page tries again", async () => {
	const w = worker(NETWORK, "b2");
	await w.seed(["/assets/index-OLD.js"]);
	w.state.offline = true;
	await w.prune(HTML);
	assert.deepEqual(w.caches.paths(ASSETS), ["/assets/index-OLD.js"]);
	w.state.offline = false;
	await w.prune(HTML);
	assert.ok(!w.caches.paths(ASSETS).includes("/assets/index-OLD.js"));
});

test("a picture given to one person is never kept for the next one", async () => {
	const w = worker({ "/icon-192.png": "icon" }, "b2");
	assert.equal(await w.get("/api/files/1"), undefined);
	assert.equal(await w.get("/looks/1.png"), "someone");
	assert.equal(await w.get("/icon-192.png"), "icon");
	assert.deepEqual(w.caches.paths(ASSETS), ["/icon-192.png"]);
});
