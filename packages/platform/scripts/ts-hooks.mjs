// Lets `node --test` run the package's tests: an import without an extension finds its .ts file (the
// package is written for the bundler), dotted names included (client.server, access.server).
//   node --import ./scripts/ts-hooks.mjs --test src/http/compress.test.ts

import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
	resolve(specifier, context, next) {
		const local = specifier.startsWith(".") || specifier.startsWith("file:");
		// no real extension: "./x" or "./client.server" (a dotted name is not an extension)
		if (local && !/\.(m?[jt]sx?|json|node)$/.test(specifier.split("?")[0])) {
			const base = specifier.startsWith("file:")
				? fileURLToPath(specifier)
				: path.resolve(
						path.dirname(fileURLToPath(context.parentURL)),
						specifier,
					);
			for (const ext of [".ts", "/index.ts"])
				if (existsSync(base + ext))
					return next(pathToFileURL(base + ext).href, context);
		}
		return next(specifier, context);
	},
});
