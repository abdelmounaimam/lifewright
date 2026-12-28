// Shared by the tests of the tools (*.test.ts): the assistant's side of the connector, in memory, for one
// invented person, and `on()` which binds the tools to a fake FoodService and a fixed clock. Not imported
// by the app.

import { connectToolList } from "@lifewright/app/testing";

import type { Me } from "#/server/food/me";
import { ROBIN } from "#/server/food/robin";

import type { FoodTool } from "./define.ts";
import { TOOLS } from "./tools.ts";
import {
	createFakeService,
	FORMAT,
	type FakeOptions,
} from "./tools/fake-service.ts";
import { setClock, setServiceFactory, speakingTo } from "./tools/service.ts";

/** Text with its no-break spaces as plain ones. */
export const sp = (s: string | undefined) =>
	(s ?? "").replace(/[\u00a0\u202f]/g, " ");

export { ROBIN };

/** Saturday 21 Nov 2026, 12:30 in Berlin: lunch time. */
export const NOON = "2026-11-21T12:30:00+01:00";

/**
 * A helper of the tools run as if Robin asked: the helpers say numbers in the format of whoever is asking,
 * which only a tool call sets.
 */
export const asked =
	<A extends unknown[], R>(helper: (...args: A) => R) =>
	(...args: A): R =>
		speakingTo(FORMAT, () => helper(...args));

const spaced = (r: { error: boolean; out: string[] }) => ({
	...r,
	out: r.out.map(sp),
});

/** A client whose calls answer `{ error, out }`: whether the tool refused, and its texts. */
export async function connect(
	opts: { tools?: FoodTool[]; me?: Partial<Me> } = {},
) {
	const c = await connectToolList(opts.tools ?? TOOLS, {
		...ROBIN,
		...opts.me,
	});
	return {
		client: c.client,
		close: c.close,
		call: async (name: string, args?: Record<string, unknown>) =>
			spaced(await c.call(name, args)),
	};
}

/**
 * A client whose tools use a fresh fake service (`fake`: its calls, entries, weights) at instant `at`.
 * close() also resets the service factory and the clock.
 */
export async function on(opts: FakeOptions = {}, at = NOON) {
	const fake = createFakeService(opts);
	setServiceFactory(() => fake.service);
	setClock(() => new Date(at));
	const c = await connect();
	return {
		...c,
		fake,
		/** the second text of an answer, parsed */
		json: (r: { out: string[] }) => JSON.parse(r.out[1] ?? "null"),
		close: async () => {
			await c.close();
			setServiceFactory(null);
			setClock(null);
		},
	};
}
