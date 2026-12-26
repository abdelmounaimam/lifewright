// What the screens call. One line per action: who is asking comes from the session, the arguments are
// checked here and in the service, the work is in service.server.ts. Reads are GET, writes are POST.

import { currentOwner } from "@lifewright/app/owner";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { server } from "#/server/app.server";

import {
	choiceSchema,
	contactPatchSchema,
	factsBeforeSchema,
	factsPatchSchema,
	newContactSchema,
	newHomeSchema,
	newPaperSchema,
	newStepSchema,
	newVisitSchema,
	paperPatchSchema,
	searchPatchSchema,
	visitPatchSchema,
	visitRequestSchema,
	waySchema,
} from "./contract";
import { housingOf } from "./service.server";

const mine = async () => {
	const me = await server.as(currentOwner());
	return { me, housing: housingOf(me) };
};
const id = z.string().min(1).max(200);

// ---- reading ----

export const getToday = createServerFn({ method: "GET" }).handler(async () => {
	const { me, housing } = await mine();
	const [today, { sources }, run] = await Promise.all([
		housing.today(),
		housing.file(),
		me.computer.lastRun(),
	]);
	return { ...today, sources, run };
});
export const getHomes = createServerFn({ method: "GET" }).handler(async () => {
	const { housing } = await mine();
	const [homes, { dailyPlace }] = await Promise.all([
		housing.homes(),
		housing.search(),
	]);
	return { homes, dailyPlace };
});
export const getHome = createServerFn({ method: "GET" })
	.validator(id)
	.handler(async ({ data }) => (await mine()).housing.home(data));
export const getContacts = createServerFn({ method: "GET" }).handler(async () =>
	(await mine()).housing.contacts(),
);
export const getVisits = createServerFn({ method: "GET" }).handler(async () => {
	const { housing } = await mine();
	const [visits, homes] = await Promise.all([
		housing.visits(),
		housing.homes(),
	]);
	const seen = new Set(
		visits.filter((v) => v.status === "done").map((v) => v.homeId),
	);
	return {
		visits,
		/** what can be compared: kept or visited, the visited ones first */
		homes: homes
			.filter((h) => seen.has(h.id) || h.decision === "kept")
			.sort((a, b) => Number(seen.has(b.id)) - Number(seen.has(a.id)))
			.map(({ id, name }) => ({ id, name })),
	};
});
export const getSettings = createServerFn({ method: "GET" }).handler(
	async () => {
		const { me, housing } = await mine();
		const [search, file, run] = await Promise.all([
			housing.search(),
			housing.file(),
			me.computer.lastRun(),
		]);
		return { search, ...file, run };
	},
);

// ---- homes ----

export const addHome = createServerFn({ method: "POST" })
	.validator(newHomeSchema)
	.handler(async ({ data }) => (await mine()).housing.addHome(data));
export const pasteLinks = createServerFn({ method: "POST" })
	.validator(z.string().max(5000))
	.handler(async ({ data }) => (await mine()).housing.pasteLinks(data));
export const updateHome = createServerFn({ method: "POST" })
	.validator(z.object({ id, facts: factsPatchSchema }))
	.handler(async ({ data }) =>
		(await mine()).housing.updateHome(data.id, data.facts),
	);
export const putFactsBack = createServerFn({ method: "POST" })
	.validator(factsBeforeSchema)
	.handler(async ({ data }) => (await mine()).housing.putFactsBack(data));
export const decideHome = createServerFn({ method: "POST" })
	.validator(z.object({ id, choice: choiceSchema }))
	.handler(async ({ data }) =>
		(await mine()).housing.decide(data.id, data.choice),
	);
export const joinHomes = createServerFn({ method: "POST" })
	.validator(z.object({ id, to: id }))
	.handler(async ({ data }) => (await mine()).housing.join(data.id, data.to));
export const separateHomes = createServerFn({ method: "POST" })
	.validator(z.object({ id, from: id, sure: z.boolean() }))
	.handler(async ({ data }) =>
		(await mine()).housing.separate(data.id, data.from, data.sure),
	);
export const setHomeRemoved = createServerFn({ method: "POST" })
	.validator(z.object({ id, removed: z.boolean() }))
	.handler(async ({ data }) => {
		const { housing } = await mine();
		return data.removed
			? housing.removeHome(data.id)
			: housing.restoreHome(data.id);
	});
export const setWay = createServerFn({ method: "POST" })
	.validator(
		z.object({ from: id, to: id.nullable(), way: waySchema.nullable() }),
	)
	.handler(async ({ data }) =>
		(await mine()).housing.setWay(data.from, data.to, data.way),
	);

// ---- people ----

export const addContact = createServerFn({ method: "POST" })
	.validator(newContactSchema)
	.handler(async ({ data }) => (await mine()).housing.addContact(data));
export const updateContact = createServerFn({ method: "POST" })
	.validator(z.object({ id, patch: contactPatchSchema }))
	.handler(async ({ data }) =>
		(await mine()).housing.updateContact(data.id, data.patch),
	);
export const setContactRemoved = createServerFn({ method: "POST" })
	.validator(z.object({ id, removed: z.boolean() }))
	.handler(async ({ data }) => {
		const { housing } = await mine();
		return data.removed
			? housing.removeContact(data.id)
			: housing.restoreContact(data.id);
	});
export const addStep = createServerFn({ method: "POST" })
	.validator(newStepSchema)
	.handler(async ({ data }) => (await mine()).housing.addStep(data));
export const setStepRemoved = createServerFn({ method: "POST" })
	.validator(z.object({ id, removed: z.boolean() }))
	.handler(async ({ data }) => {
		const { housing } = await mine();
		return data.removed
			? housing.removeStep(data.id)
			: housing.restoreStep(data.id);
	});

// ---- visits ----

export const addVisit = createServerFn({ method: "POST" })
	.validator(newVisitSchema)
	.handler(async ({ data }) => (await mine()).housing.addVisit(data));
export const updateVisit = createServerFn({ method: "POST" })
	.validator(z.object({ id, patch: visitPatchSchema }))
	.handler(async ({ data }) =>
		(await mine()).housing.updateVisit(data.id, data.patch),
	);
export const setVisitRemoved = createServerFn({ method: "POST" })
	.validator(z.object({ id, removed: z.boolean() }))
	.handler(async ({ data }) => {
		const { housing } = await mine();
		return data.removed
			? housing.removeVisit(data.id)
			: housing.restoreVisit(data.id);
	});
export const askVisit = createServerFn({ method: "POST" })
	.validator(visitRequestSchema)
	.handler(async ({ data }) => (await mine()).housing.askVisit(data));
export const askMessage = createServerFn({ method: "POST" })
	.validator(z.object({ home: id, note: z.string().max(500).nullable() }))
	.handler(async ({ data }) =>
		(await mine()).housing.askMessage(data.home, data.note),
	);
export const withdraw = createServerFn({ method: "POST" })
	.validator(id)
	.handler(async ({ data }) => (await mine()).housing.withdraw(data));

// ---- the search and the file ----

export const saveSearch = createServerFn({ method: "POST" })
	.validator(searchPatchSchema)
	.handler(async ({ data }) => (await mine()).housing.saveSearch(data));
export const addPaper = createServerFn({ method: "POST" })
	.validator(newPaperSchema)
	.handler(async ({ data }) => (await mine()).housing.addPaper(data));
export const updatePaper = createServerFn({ method: "POST" })
	.validator(z.object({ id, patch: paperPatchSchema }))
	.handler(async ({ data }) =>
		(await mine()).housing.updatePaper(data.id, data.patch),
	);
export const setPaperRemoved = createServerFn({ method: "POST" })
	.validator(z.object({ id, removed: z.boolean() }))
	.handler(async ({ data }) => {
		const { housing } = await mine();
		return data.removed
			? housing.removePaper(data.id)
			: housing.restorePaper(data.id);
	});
