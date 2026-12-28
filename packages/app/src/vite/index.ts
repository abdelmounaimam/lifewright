// The whole Vite configuration of an app. Its vite.config.ts:
//
//   import { appConfig } from "@lifewright/app/vite";
//   export default appConfig(import.meta.dirname);
//
// The port, the name, the accent come from module.json; the logo from mark.svg. The app's server starts
// from src/server/boot.ts.

import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { moduleSchema } from "@lifewright/core/module";
import { publishedStyles } from "@lifewright/platform/build";
import { uiOptimizeDeps } from "@lifewright/ui/vite";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { type Plugin, type UserConfig } from "vite";

import type { Build } from "../build.ts";
import {
	type Brand,
	markOf,
	type PublicFile,
	publicFiles,
} from "./public-files.ts";

// PGlite (Postgres in WebAssembly, used when there is no DATABASE_URL) loads its .wasm and .data files
// next to its own module: it stays a plain node_modules import, never bundled.
const EXTERNAL = ["@electric-sql/pglite"];

// What the frame's own screens import. Vite only scans the app: found late, one of these makes it bundle
// again and reload in the middle of the first page, with two copies of React.
const FRAME_DEPS = ["lucide-react", "next-themes"].map(
	(name) => `@lifewright/app > ${name}`,
);

const frameFile = (path: string) =>
	fileURLToPath(new URL(path, import.meta.url));

/** What the app says about itself: module.json and mark.svg. */
function readApp(root: string) {
	const parsed = moduleSchema.safeParse(
		JSON.parse(readFileSync(join(root, "module.json"), "utf8")),
	);
	if (!parsed.success)
		throw new Error(
			`module.json: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`,
		);
	const { id, name, tagline, app } = parsed.data;
	if (!app) throw new Error('module.json: "app" is missing');
	const mark = markOf(readFileSync(join(root, "mark.svg"), "utf8"), "mark.svg");
	const brand: Brand = { id, name, tagline, accent: app.accent, mark };
	return { brand, port: app.port };
}

/** The commit being built: given by the host (a deploy may carry no git), else asked to git. */
function commit(root: string): string | undefined {
	const given = [
		process.env.BUILD_SHA,
		process.env.RAILWAY_GIT_COMMIT_SHA,
		process.env.SOURCE_COMMIT,
	]
		.map((x) => x?.trim())
		.find((x) => x && /^[0-9a-f]{7,40}$/i.test(x));
	if (given) return given.slice(0, 7).toLowerCase();
	try {
		const sha = execSync("git rev-parse --short=7 HEAD", {
			cwd: root,
			stdio: ["ignore", "pipe", "ignore"],
		});
		return sha.toString().trim() || undefined;
	} catch {
		return undefined;
	}
}

/** Unique per build: the build time, plus the commit when known (src/build.ts compares them). */
function newBuild(root: string): Build {
	const builtAt = Date.now();
	const sha = commit(root);
	const time = builtAt.toString(36);
	return { id: sha ? `${time}-${sha}` : time, builtAt, sha };
}

/** The generated files: served from memory while developing, written among the public files by a build. */
function publicFilesPlugin(brand: Brand): Plugin {
	let made: Promise<Map<string, PublicFile>> | undefined;
	const files = () => (made ??= publicFiles(brand));
	return {
		name: "lifewright:public-files",
		applyToEnvironment: (environment) => environment.name === "client",
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const path = req.url?.split("?")[0] ?? "";
				files().then((all) => {
					const file = all.get(path);
					if (!file) return next();
					res.setHeader("content-type", file.type);
					res.setHeader("cache-control", "no-store");
					res.end(file.body);
				}, next);
			});
		},
		async generateBundle() {
			for (const [path, { body }] of await files())
				this.emitFile({
					type: "asset",
					fileName: path.slice(1),
					source: body,
				});
		},
	};
}

/**
 * While developing, Nitro leaves a request that asks for an image, or for a sound, to Vite, which has no such file. An
 * address under /api/ is always the app's: without this, `<img src="/api/files/…">` shows nothing until it is built.
 */
function apiInDev(): Plugin {
	return {
		name: "lifewright:api-in-dev",
		configureServer(server) {
			server.middlewares.use((req, _res, next) => {
				if (req.url?.startsWith("/api/")) delete req.headers["sec-fetch-dest"];
				next();
			});
		},
	};
}

export function appConfig(root: string): UserConfig {
	const { brand, port } = readApp(root);
	return {
		root,
		resolve: { tsconfigPaths: true },
		// always the same address: the assistant is connected to it
		// never on the network
		server: { host: "127.0.0.1", port, strictPort: true },
		ssr: { external: EXTERNAL },
		optimizeDeps: {
			include: [...uiOptimizeDeps, ...FRAME_DEPS],
			exclude: EXTERNAL,
		},
		define: {
			__LIFEWRIGHT_APP__: JSON.stringify(brand),
			__LIFEWRIGHT_BUILD__: JSON.stringify(newBuild(root)),
		},
		plugins: [
			publicFilesPlugin(brand),
			apiInDev(),
			nitro({
				// the build fails when the server names a stylesheet that is not published
				modules: [publishedStyles],
				rollupConfig: { external: [/^@electric-sql\/pglite/] },
				// compressed copies (.br, .gz) of every public file over 1 KB, written by the build: nothing
				// compresses them on the fly, so without this the app ships raw bytes
				compressPublicAssets: { gzip: true, brotli: true },
				// Global ("/**"), the handler checks the path: this Nitro beta calls a middleware with a
				// narrower route as if it were a function and fails every request it matches.
				handlers: [
					{
						route: "/**",
						middleware: true,
						handler: frameFile("../nitro/server-fn.ts"),
					},
				],
				plugins: [
					frameFile("../nitro/listen.ts"),
					frameFile("../nitro/security.ts"),
					frameFile("../nitro/cache.ts"),
					join(root, "src/server/boot.ts"),
				],
			}),
			tailwindcss(),
			tanstackStart(),
			viteReact(),
		],
	};
}
