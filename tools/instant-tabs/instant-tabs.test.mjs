// Run from the root: node --test 'tools/instant-tabs/*.test.mjs'
// The rule "Instant navigation" of packages/ui/CLAUDE.md, read from the sources of every app that uses
// the shared frame (AppShell), so that a new app or a new section cannot skip it: the shared router
// settings, a skeleton of its own for each section of the tab bar, no route that delays it, and, for
// an app that reads its data with TanStack Query, the data loaded ahead with the code.
// What the settings do in a browser is tested in packages/ui (app-router.spec.tsx).

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { findApps, ROOT } from "../screens/apps.mjs";

const read = (file) => readFileSync(file, "utf8");

/** Every TypeScript source under a directory. */
const sources = (dir) =>
	readdirSync(dir, { recursive: true })
		.filter((file) => /\.tsx?$/.test(file) && !/\.(test|spec)\./.test(file))
		.map((file) => join(dir, file));

/** The sections of an app: `NAV` in the file of its signed-in layout. */
const navFile = (src) => join(src, "routes", "_app.tsx");

/**
 * An app of the shared frame renders AppShell (@lifewright/ui/app-shell) or the frame that wraps it
 * (@lifewright/app/frame): an app that changes how it is written fails a test below instead of leaving
 * the list without a word.
 */
const usesFrame = (app) => {
	const src = join(app.dir, "src");
	return (
		existsSync(src) &&
		sources(src).some((file) =>
			/<AppShell\b|"@lifewright\/ui\/app-shell"|"@lifewright\/app\/frame"/.test(
				read(file),
			),
		)
	);
};
const apps = findApps().filter(usesFrame);

/** The path a route file answers: its id without the layouts (`_app`) nor the trailing slash. */
const pathOf = (id) =>
	`/${id
		.split("/")
		.filter((part) => part !== "" && !part.startsWith("_"))
		.join("/")}`;

// a copy with no app yet is a normal case: this file then has nothing else to check
void test(`apps of the shared frame: ${apps.map((app) => app.path).join(", ") || "none"}`, () => {
	for (const app of apps)
		assert.ok(
			existsSync(navFile(join(app.dir, "src"))),
			`${app.path}: keep its sections in src/routes/_app.tsx, which this test reads`,
		);
});

/** The router of a file: the shared settings and the skeleton rule, both. */
function takesSharedSettings(file) {
	const text = read(file);
	assert.match(text, /\.\.\.routerDefaults\b/, file);
	assert.match(text, /\binstantNavigation\(/, file);
}
/** The router of @lifewright/app, for the apps that take it whole (when the package is there). */
const frameRouter = ["ts", "tsx"]
	.map((ext) => join(ROOT, "packages/app/src/client", `router.${ext}`))
	.find((file) => existsSync(file));

/** A layout with no path of its own (`/_app`): not a page, though it reads as `/`. */
const isLayout = (id) => id.split("/").at(-1).startsWith("_");

for (const app of apps) {
	const src = join(app.dir, "src");
	const routes = sources(join(src, "routes")).flatMap((file) => {
		const text = read(file);
		const id = /createFileRoute\(\s*"([^"]*)"/.exec(text)?.[1];
		return id === undefined ? [] : [{ file, id, text }];
	});

	void test(`${app.path}: the router takes the shared settings`, () => {
		const own = join(src, "router.tsx");
		const wrapped = /"@lifewright\/app\/router"/.test(read(own));
		if (wrapped) assert.ok(frameRouter, "packages/app has no router");
		takesSharedSettings(wrapped ? frameRouter : own);
	});

	void test(`${app.path}: no route delays its skeleton`, () => {
		for (const { file, text } of routes) {
			assert.doesNotMatch(text, /\bpending(Min)?Ms\b/, file);
		}
	});

	// the router splits a route into several bundles: a variable of its file gets one copy in each
	void test(`${app.path}: no route file keeps a variable of its own`, () => {
		for (const { file, text } of routes) {
			assert.doesNotMatch(text, /^(export )?(let|var) /m, file);
		}
	});

	void test(`${app.path}: every section of the tab bar has its skeleton`, () => {
		const nav = read(navFile(src));
		const sections = [...nav.matchAll(/\bto: "(\/[^"]*)",/g)]
			.map((match) => match[1])
			// the gear of a page header, not the tab bar: the default skeleton does
			.filter((path) => path !== "/settings");
		assert.ok(sections.length > 0, "no section read from src/routes/_app.tsx");
		for (const path of sections) {
			const files = routes.filter(
				(route) => pathOf(route.id) === path && !isLayout(route.id),
			);
			assert.ok(files.length > 0, `no route file for ${path}`);
			for (const { file, text } of files) {
				assert.match(
					text,
					/\bpendingComponent:(?!\s*\(\)\s*=>\s*null)/,
					`${file}: add a pendingComponent shaped like the page`,
				);
			}
		}
	});

	const manifest = read(join(app.dir, "package.json"));
	if (manifest.includes('"@tanstack/react-query"')) {
		void test(`${app.path}: its queries are loaded ahead with the sections`, () => {
			assert.ok(
				sources(src).some((file) => /\bprefetch(=\{|:|,)/.test(read(file))),
				"give the frame `prefetch`: what the app reads outside of the route loaders",
			);
		});
	}
}
