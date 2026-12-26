// Which app this is, for the browser and the server alike. Vite writes both constants into the build
// (src/vite/index.ts reads them from the app's module.json and mark.svg), so an app never repeats its
// name in its code, and the page and the server that drew it always agree on the build.

import type { Build } from "./build";

export type Identity = {
	/** folder name, database schema, prefix of everything kept in the browser */
	id: string;
	/** the name people see */
	name: string;
	/** one line under the name */
	tagline: string;
	/** hue of the accent colour, 0 to 359 */
	accent: number;
	/** the drawing of the logo, SVG elements on a 32 by 32 grid in currentColor */
	mark: string;
};

declare global {
	var __LIFEWRIGHT_APP__: Identity | undefined;
	var __LIFEWRIGHT_BUILD__: Build | undefined;
}

// under `node --test` there is no Vite: scripts/ts-hooks.mjs gives the identity, the build is fixed
export const APP: Identity = (typeof __LIFEWRIGHT_APP__ === "undefined"
	? undefined
	: __LIFEWRIGHT_APP__) ?? {
	id: "example",
	name: "Example",
	tagline: "An app under test.",
	accent: 250,
	mark: "",
};

export const BUILD: Build = (typeof __LIFEWRIGHT_BUILD__ === "undefined"
	? undefined
	: __LIFEWRIGHT_BUILD__) ?? { id: "test", builtAt: 0 };

/** A name for something kept in the browser: two apps on one origin never read each other's. */
export const storageKey = (name: string) => `${APP.id}:${name}`;
