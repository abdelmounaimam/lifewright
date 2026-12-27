// The screens of an app, for `lw modules <id>`: the bottom bar of the apps has icons without words, so an
// assistant that says "open Activity" names something nobody can see. It gives the address, or the picture.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { Entry } from "@lifewright/core/registry";

import { onlineAddress } from "./hosting.ts";
import { addressOf, portOf } from "./run.ts";
import { ROOT } from "./shell.ts";

export type Screen = {
	name: string;
	/** what its icon looks like; left out for one that the app draws itself, whose name says nothing */
	icon?: string;
	address: string;
};

/** "ArrowLeftRightIcon": "arrow left right", the nearest to what the person sees. */
const pictureOf = (icon: string) =>
	icon
		.replace(/Icon$/, "")
		.replace(/([a-z])([A-Z0-9])/g, "$1 $2")
		.toLowerCase();

/** The bar as routes/_app.tsx writes it: read as text, because the file is a screen and pulls in the whole
 * app. The frame adds Settings to every one. */
export function screensOf(entry: Entry, root = ROOT): Screen[] {
	const file = join(root, entry.path, "src/routes/_app.tsx");
	const port = portOf(entry, root);
	const at =
		onlineAddress(entry.module.id, root) ??
		(port ? addressOf(port) : undefined);
	if (!at || !existsSync(file)) return [];
	const text = readFileSync(file, "utf8");
	const drawn = /import \{([^}]*)\} from "lucide-react"/.exec(text)?.[1] ?? "";
	const bar = [
		...text.matchAll(
			/\bto:\s*"(\/[^"]*)",\s*label:\s*"([^"]+)",(?:\s*short:\s*"[^"]*",)?\s*icon:\s*(\w+)/g,
		),
	].map(([, to, name, icon]) => ({
		name,
		...(drawn.includes(icon) && { icon: pictureOf(icon) }),
		address: `${at}${to}`,
	}));
	return bar.length
		? [...bar, { name: "Settings", icon: "gear", address: `${at}/settings` }]
		: [];
}
