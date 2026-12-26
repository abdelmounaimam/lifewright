// Reads the homes that the clients of this person give. A client is made on this computer, by the person
// and their assistant, for their own use (the site-client skill): none comes with the app. One that has a
// read called "homes" feeds this, with a list of clientHomeSchema (src/housing/contract.ts).
//
// Nothing is left out for its rent or its surface: the app compares each home with what they ask today,
// and a criterion changed in Settings shows at once what it lets in. A home that is not in the shape is
// counted, and a site that does not answer is said.

import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type { Collect, Source } from "@lifewright/app/worker";

import { clientHomeSchema, type FoundHome } from "../src/housing/contract";

/** What this needs of a client, whatever the site. */
type Client = {
	site: string;
	reads: string[];
	read: (
		name: string,
		args?: Record<string, string>,
	) => Promise<{ data: unknown; leftOut: Record<string, number> }>;
	doctor: () => Promise<{ ok: boolean }[]>;
};

const CLIENTS = resolve(import.meta.dirname, "..", "..", "..", "clients");
export const NONE =
	"No site is followed yet: no client was made on this computer that gives homes. Links pasted in the app work without one. To follow a site, the site-client skill looks at the official ways first.";

async function clientsIn(folder: string): Promise<Client[]> {
	if (!existsSync(folder)) return [];
	const found: Client[] = [];
	for (const site of readdirSync(folder).sort()) {
		const file = join(folder, site, "client.ts");
		if (!existsSync(file)) continue;
		const { default: client } = (await import(pathToFileURL(file).href)) as {
			default: Client;
		};
		if (client.reads.includes("homes")) found.push(client);
	}
	return found;
}

/** One site: its homes in the shape of the app, and what is said of it. */
export async function readSite(client: Client) {
	const items: FoundHome[] = [];
	const leftOut: Record<string, number> = {};
	let source: Omit<Source, "problem"> & { problem?: string };
	try {
		const { data, leftOut: skipped } = await client.read("homes");
		Object.assign(leftOut, skipped);
		if (!Array.isArray(data)) throw new Error('"homes" gives no list');
		for (const raw of data) {
			const home = clientHomeSchema.safeParse(raw);
			if (home.success)
				items.push({ ...home.data, id: `${client.site}:${home.data.id}` });
			else
				leftOut["not in the shape of a home"] =
					(leftOut["not in the shape of a home"] ?? 0) + 1;
		}
		source = { name: client.site, ok: true, found: data.length };
		if (data.length && !items.length)
			source = {
				...source,
				ok: false,
				problem: "none of its homes is in the shape the app takes",
			};
		// an empty list is a quiet day only when the site still answers what it always answers
		else if (!data.length && !(await client.doctor()).every((c) => c.ok))
			source = {
				...source,
				ok: false,
				problem: "it showed nothing, and its client needs a repair",
			};
	} catch (e) {
		source = {
			name: client.site,
			ok: false,
			found: 0,
			problem: e instanceof Error ? e.message : "it did not answer",
		};
	}
	return { items, leftOut, source };
}

export const collectFrom =
	(folder: string): Collect =>
	async ({ log, signal }) => {
		const clients = await clientsIn(folder);
		if (!clients.length) throw new Error(NONE);
		const all = [];
		for (const client of clients) {
			if (signal.aborted) break;
			const one = await readSite(client);
			log(`${client.site}: ${one.items.length} homes`);
			all.push(one);
		}
		const leftOut: Record<string, number> = {};
		for (const one of all)
			for (const [why, n] of Object.entries(one.leftOut))
				leftOut[why] = (leftOut[why] ?? 0) + n;
		return {
			items: all.flatMap((o) => o.items),
			sources: all.map((o) => o.source),
			leftOut,
		};
	};

export const collect = collectFrom(CLIENTS);
