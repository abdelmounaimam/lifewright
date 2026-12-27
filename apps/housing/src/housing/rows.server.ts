// The rows of one person, read at once, and the homes they make: adverts joined together are one home,
// with the facts of all of them. Everything that is shown starts here, so two screens never disagree.

import type { Caller } from "@lifewright/app/server";
import { and, eq, isNull } from "drizzle-orm";

import {
	contacts,
	homePairs,
	homes,
	papers,
	search,
	sources,
	steps,
	type tables,
	visits,
	ways,
} from "#/db/schema";

import {
	type By,
	FACT_KEYS,
	type FactKey,
	type Facts,
	type Search,
	searchSchema,
} from "./contract";
import { type Advert, saysMore } from "./engine/same";

export type Me = Caller<typeof tables>;
export type HomeRecord = typeof homes.$inferSelect;
export type VisitRecord = typeof visits.$inferSelect;
export type ContactRecord = typeof contacts.$inferSelect;
export type StepRecord = typeof steps.$inferSelect;

/** A home: the first advert, and the ones joined to it. */
export type Group = {
	id: string;
	rows: [HomeRecord, ...HomeRecord[]];
	facts: Facts;
	given: Partial<Record<FactKey, { by: By; site: string | null }>>;
};

export const factsOf = (row: HomeRecord) =>
	Object.fromEntries(FACT_KEYS.map((k) => [k, row[k]])) as Facts;

/** Adverts as engine/same.ts compares them. */
export const advertsOf = (rows: readonly HomeRecord[]): Advert[] =>
	rows.map((r) => ({ site: r.site, facts: factsOf(r) }));

/** The home that a row belongs to: joined adverts lead to the first one. */
export function rootOf(id: string, rows: ReadonlyMap<string, HomeRecord>) {
	let at = id;
	// a removed first advert leaves the others standing alone
	for (let next = rows.get(at)?.joinedTo; next && rows.has(next);)
		[at, next] = [next, rows.get(next)?.joinedTo];
	return at;
}

const written = (row: HomeRecord, key: FactKey) => {
	const by = row.given[key];
	return by === "you" || by === "assistant";
};

/** One home out of its adverts: what a person wrote first, then the first advert that says it. */
function groupOf(id: string, rows: [HomeRecord, ...HomeRecord[]]): Group {
	const facts: Partial<Record<FactKey, unknown>> = {};
	const given: Group["given"] = {};
	for (const key of FACT_KEYS) {
		const from =
			// a correction counts even when it says "not known"
			(written(rows[0], key) && rows[0]) ||
			rows.find((r) => r.given[key] === "you" && r[key] !== null) ||
			rows.find((r) => r[key] !== null);
		facts[key] = from ? from[key] : null;
		if (from && from[key] !== null)
			given[key] = { by: from.given[key] ?? "site", site: from.site };
	}
	// a door is what a visit needs: the advert that gives it completes the one that names the street
	for (const r of rows)
		if (
			given.address?.by !== "you" &&
			typeof facts.address === "string" &&
			r.address &&
			saysMore(facts.address, r.address)
		) {
			facts.address = r.address;
			given.address = { by: r.given.address ?? "site", site: r.site };
		}
	// each site lists what it wants: a home has all that was said of it
	for (const key of ["has", "hasNot"] as const) {
		if (written(rows[0], key)) continue;
		const all = [...new Set(rows.flatMap((r) => r[key] ?? []))];
		facts[key] = all.length ? all : null;
	}
	return { id, rows, facts: facts as Facts, given };
}

export function groupsOf(records: readonly HomeRecord[]): Map<string, Group> {
	const byId = new Map(records.map((r) => [r.id, r]));
	const members = new Map<string, HomeRecord[]>();
	for (const r of records) {
		const root = rootOf(r.id, byId);
		members.set(root, [...(members.get(root) ?? []), r]);
	}
	const groups = new Map<string, Group>();
	for (const [id, rows] of members) {
		const first = byId.get(id);
		if (first)
			groups.set(id, groupOf(id, [first, ...rows.filter((r) => r.id !== id)]));
	}
	return groups;
}

export const pairKey = (a: string, b: string) => [a, b].sort().join("|");

/** What they look for: Settings once saved, else what they answered at setup. */
export async function searchOf({ db, owner, answers }: Me): Promise<Search> {
	const [row] = await db.select().from(search).where(eq(search.owner, owner));
	if (row) {
		const { owner: _, ...saved } = row;
		return saved;
	}
	return searchFrom(answers);
}

/** The search as they answered it at setup. */
export function searchFrom(answers: Me["answers"]): Search {
	const s = searchSchema.shape;
	const list = (answer: unknown) => s.places.catch([]).parse(answer);
	return {
		moveBy: s.moveBy.catch(null).parse(answers.moveBy),
		rentMax: s.rentMax.catch(null).parse(answers.rentMax),
		surfaceMin: s.surfaceMin.catch(null).parse(answers.surfaceMin),
		furnished: s.furnished.catch("any").parse(answers.furnished),
		places: list(answers.places),
		dailyPlace: s.dailyPlace.catch(null).parse(answers.dailyPlace),
		dailyLat: null,
		dailyLng: null,
		mustHave: s.mustHave.catch([]).parse(answers.mustHave),
		giveUpFirst: s.giveUpFirst.catch(null).parse(answers.giveUpFirst),
	};
}

export const homeRecords = ({ db, owner }: Me) =>
	db
		.select()
		.from(homes)
		.where(and(eq(homes.owner, owner), isNull(homes.removedAt)))
		.orderBy(homes.createdAt, homes.id);

/** Everything a screen may need, for one person. */
export async function load(me: Me) {
	const { db, owner } = me;
	const [records, pairs, trips, people, happened, seen, file, read, s, asked] =
		await Promise.all([
			homeRecords(me),
			db.select().from(homePairs).where(eq(homePairs.owner, owner)),
			db.select().from(ways).where(eq(ways.owner, owner)),
			db
				.select()
				.from(contacts)
				.where(and(eq(contacts.owner, owner), isNull(contacts.removedAt)))
				.orderBy(contacts.createdAt),
			db
				.select()
				.from(steps)
				.where(and(eq(steps.owner, owner), isNull(steps.removedAt)))
				.orderBy(steps.createdAt),
			db
				.select()
				.from(visits)
				.where(and(eq(visits.owner, owner), isNull(visits.removedAt)))
				.orderBy(visits.createdAt),
			db
				.select()
				.from(papers)
				.where(and(eq(papers.owner, owner), isNull(papers.removedAt)))
				.orderBy(papers.createdAt, papers.id),
			db
				.select()
				.from(sources)
				.where(eq(sources.owner, owner))
				.orderBy(sources.name),
			searchOf(me),
			me.computer.requests(),
		]);
	const byId = new Map(records.map((r) => [r.id, r]));
	const groups = groupsOf(records);
	const root = (id: string) => rootOf(id, byId);
	const inHome = <T extends { homeId: string }>(rows: T[]) =>
		// what is about a removed home goes with it, and comes back with it. `advert`: the one it was
		// written for, whatever was joined to it since
		rows.flatMap((r) =>
			byId.has(r.homeId)
				? [{ ...r, homeId: root(r.homeId), advert: byId.get(r.homeId) }]
				: [],
		);
	return {
		groups,
		root,
		apart: new Set(pairs.map((p) => pairKey(root(p.homeA), root(p.homeB)))),
		ways: new Map(
			trips
				.filter((w) => byId.has(w.fromHome))
				.map((w) => [
					w.toHome
						? pairKey(root(w.fromHome), root(w.toHome))
						: root(w.fromHome),
					{ minutes: w.minutes, means: w.means, by: w.givenBy },
				]),
		),
		contacts: inHome(people),
		steps: happened,
		visits: inHome(seen),
		papers: file.map(({ id, name, ready, note }) => ({
			id,
			name,
			ready,
			note,
		})),
		sources: read.map((r) => ({
			name: r.name,
			ok: r.ok,
			answeredAt: r.answeredAt?.toISOString() ?? null,
		})),
		search: s,
		asked,
	};
}
export type Loaded = Awaited<ReturnType<typeof load>>;
