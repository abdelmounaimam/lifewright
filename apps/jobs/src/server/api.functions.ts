// What the screens call. One line per action: who is asking comes from the session, the arguments are
// checked, the work is in jobs.server.ts. Reads are GET, writes are POST.

import { currentOwner } from "@lifewright/app/owner";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
	agreeSchema,
	changedApplicationSchema,
	companyBackSchema,
	decisionSchema,
	factSchema,
	followSchema,
	linkSchema,
	type JobsService,
	markSchema,
	newApplicationSchema,
	newOfferSchema,
	newStepSchema,
	newTextSchema,
	searchSchema,
	textWordsSchema,
	waitingSchema,
} from "#/jobs/contract";
import { server } from "#/server/app.server";

import module from "../../module.json" with { type: "json" };
import { jobsOf } from "./jobs.server";

const me = () => server.as(currentOwner());
const mine = async () => jobsOf(await me());
const idSchema = z.object({ id: z.string().max(60) });

export const getToday = createServerFn({ method: "GET" }).handler(async () => {
	const who = await me();
	const [view, run] = await Promise.all([
		jobsOf(who).today(),
		who.computer.lastRun(),
	]);
	return { ...view, run };
});
export const getApplications = createServerFn({ method: "GET" }).handler(
	async () => {
		const jobs = await mine();
		const [applications, companies] = await Promise.all([
			jobs.applications(),
			jobs.companies(),
		]);
		return { applications, companies: companies.map((c) => c.name) };
	},
);
export const getApplication = createServerFn({ method: "GET" })
	.validator(idSchema)
	.handler(async ({ data }) => {
		const jobs = await mine();
		const [application, facts] = await Promise.all([
			jobs.application(data.id),
			jobs.facts(),
		]);
		return { application, facts };
	});
export const getOffer = createServerFn({ method: "GET" })
	.validator(idSchema)
	.handler(async ({ data }) => (await mine()).offer(data.id));
export const getBefore = createServerFn({ method: "GET" })
	.validator(z.object({ company: z.string().max(200) }))
	.handler(async ({ data }) => (await mine()).before(data.company));
export const getLeftOut = createServerFn({ method: "GET" }).handler(async () =>
	(await mine()).leftOut(),
);
export const getInsights = createServerFn({ method: "GET" }).handler(async () =>
	(await mine()).insights(),
);
export const getTexts = createServerFn({ method: "GET" }).handler(async () => {
	const jobs = await mine();
	const [texts, facts] = await Promise.all([jobs.texts(), jobs.facts()]);
	return { texts, facts };
});
export const getSettings = createServerFn({ method: "GET" }).handler(
	async () => {
		const who = await me();
		const jobs = jobsOf(who);
		const [search, companies, run] = await Promise.all([
			jobs.search(),
			jobs.companies(),
			who.computer.lastRun(),
		]);
		return {
			search,
			companies: companies.filter((c) => c.followed),
			run,
			/** how many offers one look judges, for the first time or again */
			atMost: module.worker.judge.atMost,
		};
	},
);

const input =
	<S extends z.ZodType>(schema: S) =>
	(data: z.input<S>) => {
		schema.parse(data);
		return data;
	};

export const follow = createServerFn({ method: "POST" })
	.validator(input(followSchema))
	.handler(async ({ data }) => (await mine()).follow(data));
export const putBack = createServerFn({ method: "POST" })
	.validator(input(companyBackSchema))
	.handler(async ({ data }) => (await mine()).putBack(data));
export const addOffer = createServerFn({ method: "POST" })
	.validator(input(newOfferSchema))
	.handler(async ({ data }) => (await mine()).addOffer(data, "person"));
export const decide = createServerFn({ method: "POST" })
	.validator(input(decisionSchema))
	.handler(async ({ data }) => (await mine()).decide(data, "person"));
export const addApplication = createServerFn({ method: "POST" })
	.validator(input(newApplicationSchema))
	.handler(async ({ data }) => (await mine()).addApplication(data));
export const changeApplication = createServerFn({ method: "POST" })
	.validator(input(changedApplicationSchema))
	.handler(async ({ data }) => (await mine()).changeApplication(data));
export const addStep = createServerFn({ method: "POST" })
	.validator(
		input(
			z.object({
				applicationId: z.string().max(60),
				step: newStepSchema,
				texts: z.array(z.string().max(60)).max(100).optional(),
			}),
		),
	)
	.handler(async ({ data }) =>
		(await mine()).addStep(data.applicationId, data.step, data.texts),
	);
export const setWaiting = createServerFn({ method: "POST" })
	.validator(input(waitingSchema))
	.handler(async ({ data }) => (await mine()).setWaiting(data));
export const saveText = createServerFn({ method: "POST" })
	.validator(input(newTextSchema))
	.handler(async ({ data }) => (await mine()).saveText(data, "person"));
export const setWords = createServerFn({ method: "POST" })
	.validator(input(textWordsSchema))
	.handler(async ({ data }) => (await mine()).setWords(data, "person"));
export const agree = createServerFn({ method: "POST" })
	.validator(input(agreeSchema))
	.handler(async ({ data }) => (await mine()).agree(data));
export const markText = createServerFn({ method: "POST" })
	.validator(input(markSchema))
	.handler(async ({ data }) => (await mine()).markText(data));
export const saveFact = createServerFn({ method: "POST" })
	.validator(input(factSchema))
	.handler(async ({ data }) => (await mine()).saveFact(data));
export const linkFact = createServerFn({ method: "POST" })
	.validator(input(linkSchema))
	.handler(async ({ data }) => (await mine()).linkFact(data));
export const setSearch = createServerFn({ method: "POST" })
	.validator(input(searchSchema.partial()))
	.handler(async ({ data }) => (await mine()).setSearch(data));

/** The actions that need nothing but an id: remove, bring back. */
const SIMPLE = [
	"unfollow",
	"refollow",
	"undecide",
	"removeOffer",
	"restoreOffer",
	"removeApplication",
	"restoreApplication",
	"askToPrepare",
	"withdrawAsk",
	"removeStep",
	"restoreStep",
	"disagree",
	"removeText",
	"restoreText",
	"removeMark",
	"restoreMark",
	"removeFact",
	"restoreFact",
] as const satisfies readonly (keyof JobsService)[];
export type Simple = (typeof SIMPLE)[number];

const act = createServerFn({ method: "POST" })
	.validator(idSchema.extend({ what: z.enum(SIMPLE) }))
	.handler(async ({ data }): Promise<{ id: string }> => {
		const { id } = await (await mine())[data.what](data.id);
		return { id };
	});
export const simply = (what: Simple, id: string) => act({ data: { what, id } });
