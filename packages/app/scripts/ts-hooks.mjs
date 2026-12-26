// Lets Node run app code that is written for the bundler, for `node --test` in this package and in
// every app:
//   node --import @lifewright/app/ts-hooks --test 'src/**/*.test.ts'
//
// - "#/x" is src/x of the app the command runs in;
// - an import without an extension finds its .ts file, dotted names included (service.server);
// - the app's identity, which Vite writes into the build, is read from its module.json.

import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = path.resolve("src");

registerHooks({
	resolve(specifier, context, next) {
		let spec = specifier;
		if (spec.startsWith("#/"))
			spec = pathToFileURL(path.join(SRC, spec.slice(2))).href;
		const local = spec.startsWith(".") || spec.startsWith("file:");
		// no real extension: "./x" or "./client.server" (a dotted name is not an extension)
		if (local && !/\.(m?[jt]sx?|json|node)$/.test(spec.split("?")[0])) {
			const base = spec.startsWith("file:")
				? fileURLToPath(spec)
				: path.resolve(path.dirname(fileURLToPath(context.parentURL)), spec);
			for (const ext of [".ts", "/index.ts"])
				if (existsSync(base + ext))
					return next(pathToFileURL(base + ext).href, context);
		}
		return next(spec, context);
	},
});

if (existsSync("module.json")) {
	const m = JSON.parse(readFileSync("module.json", "utf8"));
	globalThis.__LIFEWRIGHT_APP__ = {
		id: m.id,
		name: m.name,
		tagline: m.tagline,
		accent: m.app?.accent ?? 250,
		mark: "",
	};
}
