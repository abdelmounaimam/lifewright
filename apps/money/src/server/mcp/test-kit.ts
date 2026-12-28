// Shared by the tests of the tools (*.test.ts): the assistant's side of the connector, in memory, on a fake service
// built from the real engine and Alex's snapshot at a fixed day, or on canned views. Not imported by the
// app.

import { connectToolList } from "@lifewright/app/testing";

import { shownFor, type Snapshot } from "#/finance/contract";
import { engine, sourceOf } from "#/finance/engine";

import { toolsWith } from "./tools";
import { createFakeService, STYLE, TODAY } from "./tools/fake-service";
import { kitOf } from "./tools/present";

export {
	at,
	behind,
	highFirstLevel,
	moved,
	sp,
} from "#/finance/engine/test-kit";

export const APP = "Headroom";

type Fake = ReturnType<typeof createFakeService>;

/** What the tools of the person of this fake service work with. */
export const kitFor = (fake: Fake) => {
	const s = fake.snapshot();
	return kitOf({
		svc: fake.service,
		shown: shownFor(s?.settings ?? fake.state.settings),
		app: APP,
		today: s?.today ?? TODAY,
		style: s?.style ?? STYLE,
		...(s && { source: sourceOf(s) }),
	});
};

/** Their tools. */
export const toolsOf = (fake: Fake) => toolsWith(kitFor(fake));

/** A client whose calls answer `{ error, out }`: whether the tool refused, and its texts. */
export async function connect(fake: Fake = createFakeService()) {
	const { call, client, close } = await connectToolList(toolsOf(fake));
	return { fake, call, client, close };
}

/** A client whose calls answer the tool's texts only. */
export async function connectTexts(fake: Fake) {
	const { callTexts, close } = await connectToolList(toolsOf(fake));
	return { call: callTexts, close };
}

/** Connected to a fake service on snapshot `s`, calls answering `{ error, out }`. */
export const on = (s: Snapshot) =>
	connect(createFakeService({ snapshot: s, engine }));

/** Connected to a fake service on snapshot `s`, calls answering texts. */
export const onTexts = (s: Snapshot) =>
	connectTexts(createFakeService({ snapshot: s, engine }));
