// Format and lint for the whole workspace: `vp check` (format, lint, type check), `vp fmt`, `vp lint`.
// Vite+ reads only this root `fmt` and `lint` block; packages must not declare their own. Each app
// and package keeps its own vite.config.ts for dev, build and tests.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { defineConfig } from "vite-plus";

// The apps are the folders that have a package.json. Nothing to register: a new app or extension is
// formatted, linted and held to the same rules as the others from its first file.
const root = import.meta.dirname;
const inside = (folder: string) =>
	existsSync(join(root, folder))
		? readdirSync(join(root, folder), { withFileTypes: true })
				.filter((d) => d.isDirectory())
				.map((d) => `${folder}/${d.name}`)
		: [];
const apps = [
	...inside("apps"),
	...inside("extensions"),
	...inside("templates"),
].filter((path) => existsSync(join(root, path, "package.json")));

const ignored = [
	"**/node_modules/**",
	// what belongs to the person who owns this copy, never to the project
	"life/**",
	"profile/**",
	".local/**",
	// generated
	"**/routeTree.gen.ts",
	"**/.output/**",
	"**/.tanstack/**",
	"**/.nitro/**",
	"**/.running/**",
	"**/dist/**",
	// data, not code
	"**/knowledge/**",
	"**/public/**",
	"**/fixtures/**",
];

const appCode = apps.map((app) => `${app}/src/**`);

// The environment is read only through one typed module per app (src/env.server.ts, built with
// defineEnv), so every variable is declared, checked at boot and typed.
const envReaders = [...appCode, "packages/platform/src/**"];
const envModules = [
	...apps.map((app) => `${app}/src/env.server.ts`),
	"packages/platform/src/env.server.ts",
	// tests set variables for the code under test
	"packages/platform/src/test-kit.ts",
	"**/*.test.ts",
];

const uiSdkOnlyInPackage = {
	// Oxlint matches "@ui-sdk/*" against one path segment only: "/**" catches the entries.
	group: ["@ui-sdk/*", "@ui-sdk/**"],
	message:
		"Only packages/ui imports ui-sdk. Use the component from @lifewright/ui.",
};

const control = (element: string, component: string, from = element) => ({
	element,
	message: `use ${component} from @lifewright/ui/${from}`,
});

export default defineConfig({
	fmt: {
		useTabs: true,
		printWidth: 80,
		singleQuote: false,
		// keep package.json key order as written (Oxfmt sorts it by default)
		sortPackageJson: false,
		// Sorted imports, in groups: Node built-ins, packages, `#/` app paths, relative paths.
		// Side-effect imports (`import "./x.css"`) are never sorted: each keeps its place.
		sortImports: true,
		// SQL migrations are checksummed by the runner once applied: never reformatted
		ignorePatterns: [...ignored, "**/*.md", "**/*.sql"],
		// JSON and YAML keep two spaces: package managers rewrite package.json and the workspace
		// file with spaces.
		overrides: [
			{
				files: ["**/*.json", "**/*.jsonc", "**/*.yaml", "**/*.yml"],
				options: { useTabs: false, tabWidth: 2 },
			},
		],
	},
	lint: {
		plugins: ["typescript", "react"],
		ignorePatterns: ignored,
		options: {
			typeAware: true,
			typeCheck: true,
			// a warning fails `vp lint` and `vp check`: the result reads as pass or fail
			denyWarnings: true,
		},
		rules: {
			// not in the default set, and the one hooks rule that prevents real crashes
			"react/rules-of-hooks": "error",
			// a query left unawaited runs out of order or loses its error
			"typescript/no-floating-promises": "error",
			"typescript/await-thenable": "error",
			"no-restricted-imports": ["error", { patterns: [uiSdkOnlyInPackage] }],
			// The React Compiler rules. The apps do not use the React Compiler, so its constraints
			// do not apply; turn these back on when an app adopts the compiler.
			"react/globals": "off",
			"react/incompatible-library": "off",
			"react/immutability": "off",
			"react/preserve-manual-memoization": "off",
			"react/purity": "off",
			"react/refs": "off",
			"react/set-state-in-effect": "off",
			"react/static-components": "off",
		},
		overrides: [
			{
				// node:test's test() returns a promise by design, and the runner awaits it
				files: ["**/*.test.ts"],
				rules: { "typescript/no-floating-promises": "off" },
			},
			{
				files: ["packages/ui/**"],
				rules: { "no-restricted-imports": "off" },
			},
			{
				files: envReaders,
				rules: {
					"no-restricted-properties": [
						"error",
						{
							object: "process",
							property: "env",
							message:
								"read the environment through env() of src/env.server.ts (@lifewright/platform/env), declaring the variable there",
						},
					],
				},
			},
			{
				files: envModules,
				rules: { "no-restricted-properties": "off" },
			},
			{
				// App code builds every control from @lifewright/ui: same look, same behaviour on a
				// phone, and a change of library only touches the package. A link styled as a button is
				// ButtonAnchor or ButtonLink from @lifewright/ui/link.
				files: appCode,
				rules: {
					"react/forbid-elements": [
						"error",
						{
							forbid: [
								control("button", "Button"),
								control("a", "Link", "link"),
								control("input", "Input"),
								control("textarea", "Textarea"),
								control("select", "Select"),
							],
						},
					],
					"no-restricted-imports": [
						"error",
						{
							paths: [
								{
									name: "@tanstack/react-router",
									importNames: ["Link"],
									message: "use Link from @lifewright/ui/link",
								},
							],
							patterns: [uiSdkOnlyInPackage],
						},
					],
				},
			},
		],
	},
});
