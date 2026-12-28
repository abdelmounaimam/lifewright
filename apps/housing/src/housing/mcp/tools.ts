// What the assistant can do: everything a screen does, with the same service. A description is written for the
// model: what the tool does, when to use it, how to take it back.

import { data, READ, toolKit, WRITE } from "@lifewright/app/mcp";
import { plural } from "@lifewright/app/numbers";
import { UserError } from "@lifewright/app/server";
import { z } from "zod";

import type { tables } from "#/db/schema";

import {
	bySchema,
	channelSchema,
	daySchema,
	decisionSchema,
	factsBeforeSchema,
	factsPatchSchema,
	type HomeDetail,
	MEANS,
	newHomeSchema,
	searchPatchSchema,
	slotSchema,
	STEP_KINDS,
	timeSchema,
	verdictSchema,
	visitStatusSchema,
} from "../contract";
import { toCome } from "../engine/today";
import { finds, namesHour, plain } from "../engine/words";
import type { Me } from "../rows.server";
import { type Added, type HousingService, housingOf } from "../service.server";
import { duration, type Texts, textsFor } from "../text";
import {
	clashesAloud,
	contact,
	homeLong,
	homesAloud,
	homeShort,
	timesAloud,
	visit,
	wait,
	wasThere,
	when,
} from "./present";

const { defineTool } = toolKit<typeof tables>();

const homeId = z.string().describe("the id of the home");
const line = (max: number) => z.string().trim().min(1).max(max);
/** What they pasted is theirs: no tool writes it. */
const THEIRS = { pasted: true } as const;
const facts = factsPatchSchema
	.omit(THEIRS)
	.describe(
		"What is known, and only that. Amounts are numbers in their currency: rent is a month without charges, rentAll with charges, bills beside the rent, fee once to the agency. An amount in another currency or for a week is converted, never written as it is: say it to them, and keep the words of the advert in description. surface in square metres. address and place as they are written. has and hasNot in one or two words each, with the words of their must haves when they fit. moneyAsked: what was asked for before any visit.",
	);

/** `serviceOf` is the service of the person who asks; a test gives one that notes what is called. */
export const toolsWith = (serviceOf: (me: Me) => HousingService) => [
	defineTool({
		name: "get_today",
		title: "Where the search is",
		description:
			"The days left, what waits for them (visits to answer, clashes, answers, messages ready), the next visits, how far the homes written to went, the visits of each week. Start here.",
		inputSchema: {},
		annotations: READ,
		run: async (_args, me) => {
			const t = await serviceOf(me).today();
			const left =
				t.daysLeft === null
					? "They gave no date."
					: t.daysLeft < 0
						? `Their date passed ${plural(-t.daysLeft, "day")} ago.`
						: `${plural(t.daysLeft, "day")} left.`;
			return data(`${left} ${t.sentence}`, {
				today: t.today,
				today_is: textsFor(me.subject).dayLong(t.today),
				move_by: t.moveBy,
				waits: t.waits.map(wait),
				next_visits: t.next.map(visit),
				homes_by_step: t.steps,
				weeks: t.weeks,
			});
		},
	}),
	defineTool({
		name: "list_homes",
		title: "List the homes",
		description:
			"The homes, the newest first, each with its rent with charges, its surface, how it fits what they asked, the sites that show it and the days they wrote for it. When they speak of a home in their words (its street, its site, who lets it), search finds it among all of them. state chooses which: to_look_at (nothing decided, when left out), to_read (what they pasted and nobody read: its link and its words are there), kept, refused, all.",
		inputSchema: {
			search: line(100)
				.optional()
				.describe(
					"words of its name, its address, its site, or of the person written to",
				),
			state: z
				.enum(["to_look_at", "to_read", "kept", "refused", "all"])
				.optional(),
			only_fitting: z
				.boolean()
				.default(false)
				.describe("leaves out the ones that miss something they asked"),
			limit: z.int().min(1).max(100).default(30),
		},
		annotations: READ,
		run: async (
			{ search, state = search ? "all" : "to_look_at", only_fitting, limit },
			me,
		) => {
			const service = serviceOf(me);
			const all = await service.homes();
			const people = search ? await service.contacts() : [];
			const homes = all.filter(
				(h) =>
					(state === "all" ||
						(state === "to_read"
							? h.unread
							: (h.decision ?? "to_look_at") === state)) &&
					(!only_fitting || h.fit.level !== "misses") &&
					(!search ||
						finds(
							[
								h.name,
								h.pasted,
								h.facts.place,
								h.facts.address,
								...h.links.map((l) => l.url),
								...people.filter((c) => c.homeId === h.id).map((c) => c.name),
							],
							search,
						)),
			);
			return data(
				[
					search ? `${homes.length || "None"} found.` : homesAloud(all),
					homes.length > limit
						? `Here: the ${limit} newest of ${homes.length}.`
						: !search && homes.length < all.length
							? `Here: ${homes.length || "none"}.`
							: "",
				]
					.filter(Boolean)
					.join(" "),
				{ total: homes.length, homes: homes.slice(0, limit).map(homeShort) },
			);
		},
	}),
	defineTool({
		name: "get_home",
		title: "Read one home",
		description:
			"Everything about a home: what it costs each month and on the day of the keys, what nobody said, its links, who gave each fact, the people written to, the visits, the text of the advert.",
		inputSchema: {
			home: homeId,
		},
		annotations: READ,
		run: async ({ home }, me) => {
			const h = await serviceOf(me).home(home);
			const t = textsFor(me.subject);
			const cost =
				h.cost.monthly === null || !saysRent(h)
					? "Nobody said the rent."
					: `${t.money(h.cost.monthly)} a month of what is said.`;
			return data(
				[
					h.warning,
					cost,
					h.cost.notSaid.length
						? `Not said: ${h.cost.notSaid.join(", ")}.`
						: "",
					h.writtenOn.length
						? `They wrote for it on ${h.writtenOn.map((d) => t.day(d)).join(", ")}.`
						: "",
				]
					.filter(Boolean)
					.join(" "),
				homeLong(h),
			);
		},
	}),
	defineTool({
		name: "compare_homes",
		title: "Compare two homes",
		description:
			"Two homes side by side: costs, surface, distance, what they liked and did not after each visit. Use it when they hesitate between two.",
		inputSchema: { home: homeId, with: homeId },
		annotations: READ,
		run: async (args, me) => {
			const service = serviceOf(me);
			const [a, b] = [
				await service.home(args.home),
				await service.home(args.with),
			];
			const t = textsFor(me.subject);
			return data(costsAloud(a, b, t), {
				first: homeLong(a),
				second: homeLong(b),
			});
		},
	}),
	defineTool({
		name: "list_contacts",
		title: "List the people written to",
		description:
			"Who was written to about which home, with each step and its day, the exact message, and what waits for them.",
		inputSchema: {
			waiting: z
				.boolean()
				.default(false)
				.describe("only the ones where something waits for them"),
		},
		annotations: READ,
		run: async ({ waiting }, me) => {
			const all = await serviceOf(me).contacts();
			const shown = waiting ? all.filter((c) => c.waits) : all;
			const turn = all.filter((c) => c.waits).length;
			return data(
				`${plural(all.length, "contact")}, ${turn || "none"} waiting for them.`,
				{ contacts: shown.map(contact) },
			);
		},
	}),
	defineTool({
		name: "list_visits",
		title: "List the visits",
		description:
			"The visits with their day, hour and address, the times on offer, and what clashes. Use it before they say yes to a time.",
		inputSchema: {
			which: z.enum(["coming", "past", "all"]).default("coming"),
		},
		annotations: READ,
		run: async ({ which }, me) => {
			const t = textsFor(me.subject);
			const all = (await serviceOf(me).visits()).filter((v) => {
				const coming =
					!v.past && (v.status === "offered" || v.status === "accepted");
				return which === "all" || coming === (which === "coming");
			});
			const next = all.find((v) => v.status === "accepted" && !v.past);
			return data(
				`${plural(all.length, "visit")}.${next ? ` The next one: ${when(next, t)}.` : ""}`,
				{ visits: all.map(visit) },
			);
		},
	}),
	defineTool({
		name: "get_search",
		title: "What they look for",
		description:
			"Their date, the rent with charges, the smallest surface, the places, where they go every day, what they will not live without, what they would give up first; the papers of their file; the sites read on their computer and when each one last answered.",
		inputSchema: {},
		annotations: READ,
		run: async (_args, me) => {
			const service = serviceOf(me);
			const search = await service.search();
			const { papers, sources } = await service.file();
			const ready = papers.filter((p) => p.ready).length;
			const said = papers.length
				? `${ready} of ${plural(papers.length, "paper")} ready.`
				: "No paper on their list yet.";
			const far =
				search.dailyPlace && search.dailyLat === null
					? " No home can show how far it is: the point of where they go every day is not known (dailyLat, dailyLng)."
					: "";
			return data(`${said}${far}`, {
				search,
				papers,
				sources,
			});
		},
	}),

	// ---- writing ----

	defineTool({
		name: "add_homes",
		title: "Add homes",
		description:
			"Keeps one or several homes in one call, from what a page or a message says: the facts that are there, and the url when there is one. The same page is never kept twice, and the same home on another site is joined to the first one: the answer says so, and when they already wrote for it. maybe names homes that may be the same one, with the days they wrote for them: ask before writing. To undo: update_home with remove on its row for one that was added or joined; never remove one that was known, give its before to put_back.",
		inputSchema: {
			homes: z
				.array(newHomeSchema.omit(THEIRS))
				.min(1)
				.max(50)
				.describe("the facts of each as update_home takes them, and its url"),
		},
		annotations: WRITE,
		run: async ({ homes }, me) => {
			const service = serviceOf(me);
			const added: Added[] = [];
			for (const home of homes) added.push(await service.addHome(home));
			const n = (was: string) => added.filter((a) => a.was === was).length;
			const written = added.filter((a) => a.writtenOn.length).length;
			const doubt = added.filter(
				(a) => !a.writtenOn.length && a.maybe.some((m) => m.writtenOn.length),
			).length;
			const maybe = added.filter((a) => a.maybe.length).length - doubt;
			return data(
				[
					`${plural(n("added"), "home")} added.`,
					n("joined") ? `${n("joined")} shown elsewhere already: joined.` : "",
					n("known") ? `${n("known")} already there.` : "",
					written ? `They already wrote for ${written} of them.` : "",
					doubt
						? `${doubt} may be a home they already wrote for: ask them first.`
						: "",
					maybe > 0
						? `${maybe} may be the same as one they have: ask them, then join_homes.`
						: "",
				]
					.filter(Boolean)
					.join(" "),
				{
					homes: added.map(({ before, ...a }) => ({
						...a,
						...(before && wasThere(before)),
					})),
				},
			);
		},
	}),
	defineTool({
		name: "update_home",
		title: "Change a home",
		description:
			"Writes what is known of a home, after reading its page or on their words. A field left out stays, null means not known after all. The answer gives what was there, before: give it whole to put_back to undo, never as facts. remove takes the home off the list, restore brings it back.",
		inputSchema: {
			home: homeId.optional(),
			facts: facts.optional(),
			put_back: factsBeforeSchema
				.optional()
				.describe("the before of an earlier answer, to undo that change"),
			remove: z.boolean().default(false),
			restore: z.boolean().default(false),
		},
		annotations: WRITE,
		run: async ({ home, facts, put_back, remove, restore }, me) => {
			const service = serviceOf(me);
			if (put_back) {
				const { id } = await service.putFactsBack(put_back);
				return data("As it was before.", { home: id });
			}
			if (!home) throw new UserError("invalid", "Say which home.");
			if (remove) {
				await service.removeHome(home);
				return data("Off the list. restore brings it back.", { home });
			}
			if (restore) {
				await service.restoreHome(home);
				if (!facts) return data("It is back.", { home });
			}
			if (!facts || !Object.keys(facts).length)
				throw new UserError("invalid", "Say what changes.");
			const { id, why, before } = await service.updateHome(home, facts);
			return data(
				why === null
					? "Written."
					: "Written. It is a home they already had: joined to it.",
				{ home: id, ...(why !== null && { why }), ...wasThere(before) },
			);
		},
	}),
	defineTool({
		name: "decide_home",
		title: "Keep or refuse a home",
		description:
			"What they decide for a home: kept, refused with their reason, or null to put it back with the ones to look at. Only on their words. The answer gives what they had chosen before.",
		inputSchema: {
			home: homeId,
			decision: decisionSchema.nullable(),
			reason: line(200).optional(),
		},
		annotations: WRITE,
		run: async ({ home, decision, reason = null }, me) => {
			const { id, before } = await serviceOf(me).decide(home, {
				decision,
				reason,
			});
			const left =
				decision === "refused"
					? (await serviceOf(me).visits()).find(
							(v) => v.homeId === id && toCome(v),
						)
					: undefined;
			return data(
				decision === "kept"
					? "Kept."
					: decision === "refused"
						? `Refused.${left ? " A visit of it is still to come: ask them whether to call it off." : ""}`
						: "Back with the ones to look at.",
				{ home: id, before, ...(left && { visit: left.id }) },
			);
		},
	}),
	defineTool({
		name: "join_homes",
		title: "Say that two homes are one, or two",
		description:
			"same: true shows two homes once, with their links together. same: false keeps them apart and never asks again; it also takes a link out of the home it was joined to (one of the two is then the link of get_home). Each undoes the other.",
		inputSchema: { home: homeId, with: homeId, same: z.boolean() },
		annotations: WRITE,
		run: async (args, me) => {
			const service = serviceOf(me);
			if (args.same) {
				const { id, row } = await service.join(args.home, args.with);
				return data("Shown once now.", { home: id, link: row });
			}
			const { id, from } = await service.separate(args.home, args.with);
			return data("Two homes now.", { homes: [id, from] });
		},
	}),
	defineTool({
		name: "set_way",
		title: "Write how long a trip takes",
		description:
			"Keeps a travel time that they gave, or that you looked up: from a home to where they go every day, or to another home (to) for two visits. Never a time worked out from the distance. minutes null removes it.",
		inputSchema: {
			home: homeId,
			to: z.string().optional().describe("the id of another home"),
			minutes: z.int().min(0).max(600).nullable(),
			means: z.enum(MEANS).default("public transport"),
			by: bySchema
				.optional()
				.describe("only to write back what was there: who had given it"),
		},
		annotations: WRITE,
		run: async ({ home, to, minutes, means, by }, me) => {
			const { before } = await serviceOf(me).setWay(
				home,
				to ?? null,
				minutes === null ? null : { minutes, means, by },
			);
			return data(
				minutes === null
					? "Removed."
					: `Written: ${duration(minutes)}, ${means}.`,
				{ before },
			);
		},
	}),
	defineTool({
		name: "write_contact",
		title: "Prepare or write down a message",
		description:
			"Keeps who is written to about a home and the exact text. Without written_on the message is only ready, and waits for their yes to that text. With it, it left that day. It refuses a second one for the same home, or for one that may be the same, unless again is true, which needs their yes. With contact, it changes one that exists; remove and restore take it away and back.",
		inputSchema: {
			home: homeId.optional(),
			contact: z.string().optional().describe("the id of one that exists"),
			name: line(120).optional(),
			channel: channelSchema.optional(),
			phone: line(60).optional(),
			email: line(200).optional(),
			message: line(6000).optional(),
			written_on: daySchema.optional(),
			again: z.boolean().default(false),
			remove: z.boolean().default(false),
			restore: z.boolean().default(false),
		},
		annotations: WRITE,
		run: async (
			{ home, contact, written_on, again, remove, restore, ...rest },
			me,
		) => {
			const service = serviceOf(me);
			if (contact) {
				if (remove) await service.removeContact(contact);
				else if (restore) await service.restoreContact(contact);
				else {
					const { before } = await service.updateContact(contact, rest);
					if (written_on)
						await service.addStep({
							contact,
							kind: "written",
							day: written_on,
						});
					return data("Written.", { contact, ...wasThere(before) });
				}
				return data(remove ? "Removed." : "It is back.", { contact });
			}
			if (!home) throw new UserError("invalid", "Say for which home.");
			const { id } = await service.addContact({
				home,
				...rest,
				writtenOn: written_on,
				again,
			});
			return data(
				written_on
					? "Written down as sent."
					: "Ready. Show them the exact text: it waits for their yes.",
				{ contact: id },
			);
		},
	}),
	defineTool({
		name: "note_step",
		title: "Write what happened",
		description:
			"Adds a step to a contact, with its day: written (it left), answered (they did), replied (the person answered back), file_sent, refused, let (already let), dropped (the person stops). An answer they paste is kept whole in note. A visit is not a step: use add_visit, and what the answer says of the home goes in update_home. To undo, call it with remove and the id of the step.",
		inputSchema: {
			contact: z.string(),
			step: z.enum(STEP_KINDS).optional(),
			day: daySchema.optional().describe("today when left out"),
			note: line(6000)
				.optional()
				.describe("what was said, in their words when they give them"),
			remove: z.string().optional().describe("the id of a step to take away"),
			restore: z.string().optional().describe("the id of one to bring back"),
		},
		annotations: WRITE,
		run: async ({ contact, step, day, note, remove, restore }, me) => {
			const service = serviceOf(me);
			if (remove) {
				await service.removeStep(remove);
				return data("Taken away.", { step: remove });
			}
			if (restore) {
				await service.restoreStep(restore);
				return data("It is back.", { step: restore });
			}
			if (!step) throw new UserError("invalid", "Say which step.");
			const { id } = await service.addStep({ contact, kind: step, day, note });
			return data(
				step === "answered" && note && namesHour(note)
					? "Written. This answer names an hour: if it offers a visit, add_visit with every time of it."
					: "Written.",
				{ step: id },
			);
		},
	}),
	defineTool({
		name: "add_visit",
		title: "Add a visit",
		description:
			"Keeps a visit that was offered (day and time, or every time on the table in slots), one already agreed (status accepted, with its day and hour), or one they made and that was never written (status done, with liked, disliked and verdict). The address as it was given, character for character. The answer says each day by its name: compare it with what was written. It also says what clashes with it: tell them before they say yes. The same visit is kept once: the answer says when it was there. To undo, update_visit with remove, unless it was there.",
		inputSchema: {
			home: homeId,
			day: daySchema.optional(),
			time: timeSchema.optional(),
			minutes: z.int().min(5).max(480).optional(),
			slots: z.array(slotSchema).max(20).optional(),
			address: line(240).optional(),
			who: line(120).optional(),
			phone: line(60).optional(),
			note: line(1000).optional(),
			status: z.enum(["offered", "accepted", "done"]).default("offered"),
			liked: z.array(line(60)).max(30).optional(),
			disliked: z.array(line(60)).max(30).optional(),
			verdict: verdictSchema.optional(),
			offered_on: daySchema.optional(),
		},
		annotations: WRITE,
		run: async ({ offered_on, ...input }, me) => {
			const service = serviceOf(me);
			const { id, known } = await service.addVisit({
				...input,
				offeredOn: offered_on,
			});
			return sayVisit(service, id, me, { known });
		},
	}),
	defineTool({
		name: "update_visit",
		title: "Change a visit",
		description:
			"Changes a visit: its day, hour or address, its status (offered, accepted, done, declined, cancelled), and after it what they liked, did not like, and their verdict. accepted and declined are for an answer that left with their yes. The answer gives what was there: write it back to undo. remove and restore take it away and back.",
		inputSchema: {
			visit: z.string(),
			day: daySchema.nullable().optional(),
			time: timeSchema.nullable().optional(),
			minutes: z.int().min(5).max(480).nullable().optional(),
			slots: z.array(slotSchema).max(20).optional(),
			address: line(240).nullable().optional(),
			addressBy: bySchema
				.nullable()
				.optional()
				.describe(
					"only to write back what was there: who had given the address",
				),
			who: line(120).nullable().optional(),
			phone: line(60).nullable().optional(),
			note: line(1000).nullable().optional(),
			status: visitStatusSchema.optional(),
			liked: z.array(line(60)).max(30).optional(),
			disliked: z.array(line(60)).max(30).optional(),
			verdict: verdictSchema.nullable().optional(),
			remove: z.boolean().default(false),
			restore: z.boolean().default(false),
		},
		annotations: WRITE,
		run: async ({ visit: id, remove, restore, ...patch }, me) => {
			const service = serviceOf(me);
			if (remove) {
				await service.removeVisit(id);
				return data("Removed. restore brings it back.", { visit: id });
			}
			if (restore) await service.restoreVisit(id);
			const { before } = await service.updateVisit(id, patch);
			return sayVisit(service, id, me, { before });
		},
	}),
	defineTool({
		name: "ask_later",
		title: "Leave a request for later",
		description:
			"Writes down what they want when it cannot be done in this conversation: accept, move or decline a visit, or a message for a home. It waits for their assistant on their computer, and nothing leaves. For accept give the time they take, for move what suits them in note. The answer says what clashes: tell them. withdraw takes back a request by its id.",
		inputSchema: {
			want: z.enum(["accept", "move", "decline", "message"]).optional(),
			about: z
				.string()
				.optional()
				.describe("the id of the visit, or of the home for a message"),
			day: daySchema.optional(),
			time: timeSchema.optional(),
			note: line(500).optional(),
			withdraw: z.string().optional(),
		},
		annotations: WRITE,
		run: async ({ want, about, day, time, note, withdraw }, me) => {
			const service = serviceOf(me);
			if (withdraw) {
				await service.withdraw(withdraw);
				return data("Taken back.", { request: withdraw });
			}
			if (!want || !about)
				throw new UserError("invalid", "Say what they want, and about what.");
			const request =
				want === "message"
					? await service.askMessage(about, note ?? null)
					: await service.askVisit({ visit: about, want, day, time, note });
			const v = (await service.visits()).find((v) => v.id === about);
			return data(
				`Written down. Nothing left: it waits for their yes.${v && want !== "decline" ? clashesAloud(v) : ""}`,
				{ request },
			);
		},
	}),
	defineTool({
		name: "update_search",
		title: "Change what they look for",
		description:
			"Changes their criteria, on their words only: say first what changes and wait for their yes. A field left out stays, null means no limit. dailyLat and dailyLng are the point of dailyPlace, from them, from a page, or looked up on a map once they agreed to it and confirmed the name found: another dailyPlace without them forgets the point. The answer gives what was there: write it back to undo.",
		inputSchema: { search: searchPatchSchema },
		annotations: WRITE,
		run: async ({ search }, me) => {
			const { before } = await serviceOf(me).saveSearch(search);
			return data("Written. Every home is compared with it now.", { before });
		},
	}),
	defineTool({
		name: "set_paper",
		title: "Keep the list of their papers",
		description:
			"The papers a landlord will ask for: a name, whether it is ready, why it is asked. Without paper it adds one, or changes the one of that name; with paper it changes that one, and remove or restore take it away and back. Only the name: never the paper, never a number written on it. For the list, read the official page of their country and give its address in note.",
		inputSchema: {
			paper: z.string().optional().describe("the id of one that exists"),
			name: line(120).optional(),
			ready: z.boolean().optional(),
			note: line(400).nullable().optional(),
			remove: z.boolean().default(false),
			restore: z.boolean().default(false),
		},
		annotations: WRITE,
		run: async ({ paper, name, ready, note, remove, restore }, me) => {
			const service = serviceOf(me);
			const named = name && plain(name);
			paper ??= (await service.file()).papers.find(
				(p) => plain(p.name) === named,
			)?.id;
			if (!paper) {
				if (!name) throw new UserError("invalid", "Say its name.");
				const { id } = await service.addPaper({ name, ready, note });
				return data("On the list.", { paper: id });
			}
			if (remove) {
				await service.removePaper(paper);
				return data("Off the list.", { paper });
			}
			if (restore) await service.restorePaper(paper);
			const { before } = await service.updatePaper(paper, {
				name,
				ready,
				note,
			});
			return data("Written.", { paper, before });
		},
	}),
];

const saysRent = (h: HomeDetail) =>
	h.cost.rentAll !== null || h.facts.rent !== null;

/** Which one costs less, only from what is said of both: a rent alone is no match for a rent with charges. */
function costsAloud(a: HomeDetail, b: HomeDetail, t: Texts) {
	const [x, y] = [a.cost, b.cost];
	if (x.rentAll === null || y.rentAll === null) {
		const missing =
			x.rentAll === null && y.rentAll === null
				? "either of them"
				: `the ${x.rentAll === null ? "first" : "second"}`;
		return `They cannot be compared yet: the rent with charges is not said for ${missing}.`;
	}
	const bills = a.facts.bills !== null && b.facts.bills !== null;
	const [m, n] = bills
		? [x.monthly ?? 0, y.monthly ?? 0]
		: [x.rentAll, y.rentAll];
	const of = bills ? "Bills included" : "Charges included";
	return `${of}, ${m === n ? `both cost ${t.money(m)}` : `the ${m < n ? "first" : "second"} costs ${t.money(Math.round(Math.abs(m - n) * 100) / 100)} less`} a month.${bills ? "" : " The bills are not said for both."}`;
}

/** A visit that was just written, said back whole: its day, its hour and its address are never wrong. */
async function sayVisit(
	service: HousingService,
	id: string,
	me: Me,
	{ known = false, before }: { known?: boolean; before?: object } = {},
) {
	const all = await service.visits();
	const v = all.find((v) => v.id === id);
	if (!v) throw new UserError("not_found", "This visit is not there any more.");
	const t = textsFor(me.subject);
	const other =
		!known && !before && toCome(v)
			? all.find((o) => o.id !== id && o.homeId === v.homeId && toCome(o))
			: undefined;
	const late =
		(v.past && ["offered", "accepted"].includes(v.status)) ||
		(v.status === "offered" && !v.day && v.slots.some((s) => s.past));
	return data(
		[
			known && "It was there already, nothing was added.",
			`${v.status === "offered" && !v.day && v.slots.length ? timesAloud(v, t) : `Visit ${v.status}: ${when(v, t)}`}.`,
			late && "A time in it has passed: check the date and its year.",
			!v.address && toCome(v) && "No address yet.",
			other &&
				"This home already had a visit to come: if this one takes its place, remove that one.",
		]
			.filter(Boolean)
			.join(" ") + clashesAloud(v),
		{
			visit: visit(v),
			...(known && { known }),
			...(other && { other_visit: other.id }),
			...(before && wasThere(before)),
		},
	);
}

export const TOOLS = toolsWith((me) => housingOf(me, { by: "assistant" }));
