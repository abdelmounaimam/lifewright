// Everything the app can do, for one person. The screens, the assistant's tools and the work of their computer
// call this and nothing else, so they can never disagree. Every query names the owner. A write gives back
// what it takes to undo it.

import { randomUUID } from "node:crypto";

import { daysBetween } from "@lifewright/app/dates";
import { UserError } from "@lifewright/app/server";
import type { Run } from "@lifewright/app/worker";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";

import {
	contacts,
	homePairs,
	homes,
	papers,
	search,
	sources,
	steps,
	visits,
	ways,
} from "#/db/schema";

import {
	type By,
	type Choice,
	choiceSchema,
	type ContactPatch,
	contactPatchSchema,
	FACT_KEYS,
	type FactKey,
	type FactsBefore,
	factsBeforeSchema,
	type FactsPatch,
	factsPatchSchema,
	type FoundHome,
	type Given,
	type HomeDetail,
	type HomeRow,
	type NewContact,
	newContactSchema,
	type NewHome,
	newHomeSchema,
	type NewPaper,
	newPaperSchema,
	type NewStep,
	newStepSchema,
	type NewVisit,
	type NewWay,
	newVisitSchema,
	pasteSchema,
	type PaperPatch,
	paperPatchSchema,
	type RequestKind,
	type SearchPatch,
	searchSchema,
	type Slot,
	type Today,
	type VisitPatch,
	visitPatchSchema,
	type VisitRequest,
	visitRequestSchema,
	waySchema,
} from "./contract";
import { isDone, wishNote } from "./engine/asked";
import { clockIn, minutesOf } from "./engine/clock";
import { rentWithCharges } from "./engine/cost";
import { linkKey, linksIn, siteOf, wordsIn } from "./engine/links";
import { surelyIs } from "./engine/same";
import { countSteps, countWeeks } from "./engine/steps";
import { sayToday, waitsFor } from "./engine/today";
import { plain } from "./engine/words";
import {
	advertsOf,
	groupsOf,
	type HomeRecord,
	homeRecords,
	load,
	type Me,
	pairKey,
	rootOf,
	searchFrom,
	searchOf,
	type VisitRecord,
} from "./rows.server";
import { textsFor } from "./text";
import { viewsOf } from "./views";

/** What adding one home gave. */
export type Added = {
	/** the home it is in now */
	id: string;
	/** its own row: what removing it needs */
	row: string;
	/** added: new. joined: the same home was there, it has one more link. known: this very page was there */
	was: "added" | "joined" | "known";
	/** why it was joined */
	why: string | null;
	/** the days they already wrote for that home */
	writtenOn: string[];
	/** other homes that may be this one, with the days they wrote for them */
	maybe: { id: string; writtenOn: string[] }[];
	/** what this very page did not say before, for putFactsBack; null: nothing changed */
	before: FactsBefore | null;
};

const NEXT_VISITS = 3;
/** What only reads. Everything else is a write. */
const READS = new Set([
	"today",
	"homes",
	"home",
	"contacts",
	"visits",
	"search",
	"file",
]);

/** A patch without what it does not name: a tool gives every field it knows, most of them undefined. */
const named = <T extends object>(patch: T) =>
	Object.fromEntries(
		Object.entries(patch).filter(([, v]) => v !== undefined),
	) as T;
/** The values of a row that a patch is about to change. */
const before = <T extends object>(row: T, patch: object) =>
	Object.fromEntries(
		Object.keys(patch).map((k) => [k, row[k as keyof T]]),
	) as unknown;

const gone = (what: string) =>
	new UserError("not_found", `This ${what} is not there any more.`);

export function housingOf(
	me: Me,
	{
		by = "you",
		now = new Date(),
		alone = false,
	}: {
		/** who writes: the person on a screen, or their assistant */
		by?: Exclude<By, "site">;
		now?: Date;
		/** `me` is in a transaction that no other write of this person is in */
		alone?: boolean;
	} = {},
) {
	const { db, owner } = me;
	const clock = clockIn(me.timeZone, now);
	const today = clock.day;
	const texts = textsFor(me.subject);

	const views = async () => {
		const loaded = await load(me);
		return { loaded, ...viewsOf(loaded, clock) };
	};

	// ---- finding a row of this person ----

	async function homeRow(id: string) {
		const rows = new Map((await homeRecords(me)).map((r) => [r.id, r]));
		const row = rows.get(rootOf(id, rows));
		if (!row) throw gone("home");
		return { row, rows };
	}
	async function visitRow(id: string) {
		const [row] = await db
			.select()
			.from(visits)
			.where(
				and(
					eq(visits.id, id),
					eq(visits.owner, owner),
					isNull(visits.removedAt),
				),
			);
		if (!row) throw gone("visit");
		return row;
	}
	async function contactRow(id: string) {
		const [row] = await db
			.select()
			.from(contacts)
			.where(
				and(
					eq(contacts.id, id),
					eq(contacts.owner, owner),
					isNull(contacts.removedAt),
				),
			);
		if (!row) throw gone("contact");
		return row;
	}

	type Asking = Awaited<ReturnType<typeof me.computer.requests>>[number];
	/** What they had asked is done or useless: it stops waiting. One that the assistant took is left to it,
	 * unless `taken`: what it was about is gone, or they want something else. */
	async function noLongerAsked(
		which: (request: Asking) => boolean,
		{ taken = false }: { taken?: boolean } = {},
	) {
		for (const r of await me.computer.requests())
			if ((r.status === "open" || (taken && r.status === "taken")) && which(r))
				await me.computer.withdraw(r.id, { taken }).catch((e: unknown) => {
					// taken or done a moment ago: the assistant says itself that it is done
					if (!(e instanceof UserError)) throw e;
				});
	}
	const about =
		(ids: readonly string[], kinds: readonly RequestKind[]) => (r: Asking) =>
			r.about !== null &&
			ids.includes(r.about) &&
			(kinds as readonly string[]).includes(r.kind);

	/** What was asked about these when they were removed waits again, now that they are back. */
	async function askAgain(ids: readonly string[], removedAt: Date) {
		const all = await me.computer.requests();
		for (const id of ids) {
			const last = all.find((r) => r.about === id);
			if (
				last?.status === "withdrawn" &&
				last.changedAt >= removedAt.toISOString()
			)
				await me.computer.ask({ kind: last.kind, about: id, note: last.note });
		}
	}

	// ---- homes ----

	const givenBy = (patch: FactsPatch, who: By): Given =>
		Object.fromEntries(
			FACT_KEYS.filter((k) => patch[k] !== undefined).map((k) => [k, who]),
		);

	const link = async (id: string, to: string, joinedBy: By | "rule") => {
		if (joinedBy === "site") return;
		await db
			.update(homes)
			.set({ joinedTo: to, joinedBy })
			.where(and(eq(homes.id, id), eq(homes.owner, owner)));
	};
	const unlink = (id: string) =>
		db
			.update(homes)
			.set({ joinedTo: null, joinedBy: null })
			.where(and(eq(homes.id, id), eq(homes.owner, owner)));

	/** Of two homes that are one, the one that becomes a link of the other: never the only one that has
	 * their answer. */
	const linkFirst = (row: HomeRecord, other: HomeRecord) =>
		row.decision && !other.decision ? [other, row] : [row, other];

	/**
	 * Joins a new advert to the home it shows, when there is no doubt (engine/same.ts). A home that the
	 * rule had made and that this advert puts in doubt is taken apart: the person is asked instead.
	 */
	async function joinIfSure(id: string, all: Map<string, HomeRecord>) {
		const groups = () => {
			const made = new Map<string, HomeRecord[]>();
			for (const r of all.values()) {
				const root = rootOf(r.id, all);
				made.set(root, [...(made.get(root) ?? []), r]);
			}
			return made;
		};
		const now = groups();
		const apart = new Set(
			(await db.select().from(homePairs).where(eq(homePairs.owner, owner))).map(
				(p) => pairKey(rootOf(p.homeA, all), rootOf(p.homeB, all)),
			),
		);
		const own = rootOf(id, all);
		const found = surelyIs(
			{ id: own, adverts: advertsOf(now.get(own) ?? []) },
			[...now]
				.filter(([root]) => root !== own)
				.map(([root, rows]) => ({ id: root, adverts: advertsOf(rows) })),
			(a, b) => apart.has(pairKey(a, b)),
		);
		for (const root of found.doubted)
			for (const r of now.get(root) ?? [])
				if (r.joinedBy === "rule") {
					await unlink(r.id);
					all.set(r.id, { ...r, joinedTo: null, joinedBy: null });
				}
		const answers = [own, ...found.same.map((s) => s.id)].flatMap(
			(root) => all.get(root)?.decision ?? [],
		);
		// kept here and refused there: only they can say which one holds
		if (!found.same.length || new Set(answers).size > 1) return null;
		const joined: FactsBefore["joined"] = [];
		let root = own;
		for (const { id: other } of found.same) {
			const [from, to] = linkFirst(
				all.get(root) as HomeRecord,
				all.get(other) as HomeRecord,
			);
			await link(from.id, to.id, "rule");
			all.set(from.id, { ...from, joinedTo: to.id, joinedBy: "rule" });
			joined.push({ link: from.id, to: to.id });
			root = to.id;
		}
		return { root, joined, why: found.same[0]?.why ?? "" };
	}

	/** The row of this very page, removed ones included: a page is kept once. */
	const byLink = async (url: string) => {
		const [row] = await db
			.select()
			.from(homes)
			.where(and(eq(homes.owner, owner), eq(homes.urlKey, linkKey(url))));
		return row;
	};

	const newRow = (
		url: string | null,
		facts: FactsPatch,
		more: Partial<typeof homes.$inferInsert> = {},
	) => ({
		id: randomUUID(),
		owner,
		...facts,
		url,
		urlKey: url && linkKey(url),
		site: url && siteOf(url),
		given: givenBy(facts, by),
		firstSeenOn: today,
		lastSeenOn: today,
		...more,
	});

	/** What they wrote for a home, and for those that may be the same one. */
	async function writtenFor(id: string) {
		const { loaded, homes } = await views();
		const home = homes().find((h) => h.id === loaded.root(id));
		return {
			writtenOn: home?.writtenOn ?? [],
			maybe: (home?.maybeSame ?? []).map((m) => ({
				id: m.id,
				writtenOn: m.writtenOn,
			})),
		};
	}

	async function addHome(input: NewHome): Promise<Added> {
		const { url, ...facts } = newHomeSchema.parse(input);
		if (!url && !FACT_KEYS.some((k) => facts[k] != null))
			throw new UserError("invalid", "Say one thing about this home first.");
		const there = url ? await byLink(url) : undefined;
		if (there) {
			// what is new about it is kept, what was there stays
			const unknown = Object.fromEntries(
				Object.entries(facts).filter(
					([k, v]) => v != null && there[k as FactKey] === null,
				),
			) as FactsPatch;
			const known = Object.keys(unknown).length > 0;
			const was = there.removedAt ? ("added" as const) : ("known" as const);
			// a link that waited to be read: it is read now, and may show a home they have
			if (there.unread && known) {
				if (there.removedAt)
					await db
						.update(homes)
						.set({ removedAt: null })
						.where(and(eq(homes.id, there.id), eq(homes.owner, owner)));
				const { id, why, before } = await service.updateHome(there.id, unknown);
				return {
					id,
					row: there.id,
					was,
					why,
					before,
					...(await writtenFor(id)),
				};
			}
			await db
				.update(homes)
				.set({
					...unknown,
					given: { ...there.given, ...givenBy(unknown, by) },
					removedAt: null,
				})
				.where(and(eq(homes.id, there.id), eq(homes.owner, owner)));
			const { row } = await homeRow(there.id);
			return {
				id: row.id,
				row: there.id,
				was,
				why: null,
				before: known ? factsBefore(there, unknown) : null,
				...(await writtenFor(row.id)),
			};
		}
		const [row] = await db
			.insert(homes)
			.values(newRow(url ?? null, facts))
			.returning();
		const all = new Map((await homeRecords(me)).map((r) => [r.id, r]));
		const joined = await joinIfSure(row.id, all);
		return {
			id: joined?.root ?? row.id,
			row: row.id,
			was: joined ? "joined" : "added",
			why: joined?.why ?? null,
			before: null,
			...(await writtenFor(row.id)),
		};
	}
	const factsBefore = (
		row: HomeRecord,
		patch: FactsPatch,
		joined: FactsBefore["joined"] = [],
	): FactsBefore => ({
		home: row.id,
		facts: before(row, patch) as FactsPatch,
		given: Object.fromEntries(
			Object.entries(row.given).filter(([k]) => k in patch),
		),
		unread: row.unread,
		joined,
	});

	/** The address is not in the request: a stranger wrote it, and get_home gives it as such. */
	const askToRead = (id: string) =>
		me.computer.ask({ kind: "read_link", about: id });

	/** An advert and those joined to it, removed or brought back together. */
	async function setHomeRemoved(id: string, removed: boolean) {
		const all = await db.select().from(homes).where(eq(homes.owner, owner));
		const byId = new Map(all.map((r) => [r.id, r]));
		const row = byId.get(id);
		if (!row) throw gone("home");
		const under = (r: HomeRecord): boolean =>
			r.id === id ||
			(r.joinedTo !== null &&
				byId.has(r.joinedTo) &&
				under(byId.get(r.joinedTo) as HomeRecord));
		const ids = all
			.filter(
				(r) =>
					under(r) &&
					// one removed before the others stays removed
					r.removedAt?.getTime() ===
						(removed ? undefined : row.removedAt?.getTime()),
			)
			.map((r) => r.id);
		await db
			.update(homes)
			.set({ removedAt: removed ? now : null })
			.where(and(eq(homes.owner, owner), inArray(homes.id, ids)));
		// nobody answers for a home that is off the list: its visits go with it
		const theirs = await db
			.select({ id: visits.id })
			.from(visits)
			.where(
				and(
					eq(visits.owner, owner),
					isNull(visits.removedAt),
					inArray(visits.homeId, ids),
				),
			);
		const withVisits = [...ids, ...theirs.map((v) => v.id)];
		if (removed)
			await noLongerAsked(
				(r) => r.about !== null && withVisits.includes(r.about),
				{
					taken: true,
				},
			);
		else if (row.removedAt) {
			await askAgain(withVisits, row.removedAt);
			const waits = (await me.computer.requests()).some(
				(r) => r.about === row.id && r.status === "open",
			);
			if (row.unread && !waits) await askToRead(row.id);
		}
		return { id };
	}

	// ---- visits ----

	/** A visit is never kept without what makes one possible. */
	function checkVisit(v: Pick<VisitRecord, "status" | "day" | "time">) {
		if (v.time && !v.day)
			throw new UserError("invalid", "This hour needs its day.");
		if (v.status === "accepted" && !(v.day && v.time))
			throw new UserError(
				"invalid",
				"An accepted visit has a day and an hour.",
			);
		if (v.status === "done" && !v.day)
			throw new UserError("invalid", "Say on which day you saw it.");
	}

	/** Removes a row or brings it back: contacts, steps, visits and papers do it the same way. */
	const removal =
		(
			table: typeof contacts | typeof steps | typeof visits | typeof papers,
			what: string,
		) =>
		async (id: string, removed: boolean) => {
			const rows = await db
				.update(table)
				.set({ removedAt: removed ? now : null })
				.where(and(eq(table.id, id), eq(table.owner, owner)))
				.returning({ id: table.id });
			if (!rows.length) throw gone(what);
			return { id };
		};
	const setContactRemoved = removal(contacts, "contact");
	const setStepRemoved = removal(steps, "step");
	const setVisitRemoved = removal(visits, "visit");
	const VISIT_REQUESTS = [
		"accept_visit",
		"move_visit",
		"decline_visit",
	] as const;
	const live = ({ status }: Pick<VisitRecord, "status">) =>
		status === "offered" || status === "accepted";
	const passed = (s: Slot) =>
		minutesOf(s.day, s.time) < minutesOf(clock.day, clock.time);
	const setPaperRemoved = removal(papers, "paper");

	const service = {
		// ---- reading ----

		async today(): Promise<Today> {
			const { loaded, visits, contacts, homes, homesWritten } = await views();
			const waits = waitsFor(
				{ visits, contacts, homes: homes(), papers: loaded.papers },
				texts,
			);
			const { moveBy } = loaded.search;
			const writtenHomes = homesWritten();
			return {
				today,
				moveBy,
				daysLeft: moveBy ? daysBetween(today, moveBy) : null,
				sentence: sayToday(visits, waits, today, texts),
				waits,
				next: visits
					.filter((v) => v.status === "accepted" && !v.past)
					.sort(byTime)
					.slice(0, NEXT_VISITS),
				steps: countSteps(writtenHomes),
				weeks: countWeeks(
					writtenHomes.flatMap((s) =>
						s.filter((x) => x.kind === "written").map((x) => x.day),
					),
					visits.flatMap((v) => (v.status === "done" && v.day ? [v.day] : [])),
					today,
					me.subject.weekStartsOn,
				),
				empty: loaded.groups.size === 0,
			};
		},

		homes: async (): Promise<HomeRow[]> => (await views()).homes(),

		async home(id: string): Promise<HomeDetail> {
			const home = (await views()).home(id);
			if (!home) throw gone("home");
			return home;
		},

		contacts: async () =>
			(await views()).contacts.sort((a, b) => b.since.localeCompare(a.since)),

		visits: async () => (await views()).visits.sort(byTime),

		search: () => searchOf(me),

		async file() {
			const { papers, sources } = await load(me);
			return { papers, sources };
		},

		// ---- homes ----

		addHome,

		/**
		 * Keeps what was pasted: every link, each one a home, or a message without a link, which is one
		 * home. The words stay with it, whole: the page may be closed to the assistant, and the message is
		 * often all there is. The assistant is asked to read them.
		 */
		async paste(input: string) {
			const text = pasteSchema.parse(input);
			const [urls, pasted] = [linksIn(text), wordsIn(text)];
			if (!urls.length && !pasted)
				throw new UserError("invalid", "Paste a link or a message.");
			/** the homes they were in already, the rows that are new, and what new words were added to */
			const [known, added]: [string[], string[]] = [[], []];
			const before: FactsBefore[] = [];
			const facts = pasted ? { pasted } : {};
			const all = await db.select().from(homes).where(eq(homes.owner, owner));
			for (const url of urls.length ? urls : [null]) {
				const key = url && linkKey(url);
				const there = all.find((h) =>
					key ? h.urlKey === key : !h.urlKey && h.pasted === pasted,
				);
				if (!there) {
					const row = newRow(url, facts, { unread: true });
					await db.insert(homes).values(row);
					await askToRead(row.id);
					added.push(row.id);
					continue;
				}
				// one that was removed comes back as it was, and asks again if nobody had read it
				if (there.removedAt) {
					await setHomeRemoved(there.id, false);
					added.push(there.id);
				} else known.push((await homeRow(there.id)).row.id);
				if (!pasted || there.pasted?.includes(pasted)) continue;
				const words = {
					pasted: [there.pasted, pasted].filter(Boolean).join("\n\n"),
				};
				// both together may be too long: what was there stays
				if (!factsPatchSchema.safeParse(words).success) continue;
				before.push(factsBefore(there, words));
				await db
					.update(homes)
					.set({ ...words, given: { ...there.given, pasted: by } })
					.where(and(eq(homes.id, there.id), eq(homes.owner, owner)));
			}
			return { known, added, before };
		},

		/** Changes what is known of a home. Gives back what was there, for putFactsBack. */
		async updateHome(id: string, input: FactsPatch) {
			const patch = named(factsPatchSchema.parse(input));
			const { row, rows } = await homeRow(id);
			const { rent, charges, rentAll } = {
				...groupsOf([...rows.values()]).get(row.id)?.facts,
				...patch,
			};
			// the two parts are said now: another total, said before, does not hold any more
			if (
				(patch.rent != null || patch.charges != null) &&
				patch.rentAll === undefined &&
				rentAll != null &&
				rent != null &&
				charges != null &&
				rentAll !== rentWithCharges({ rent, charges, rentAll: null })
			)
				patch.rentAll = null;
			const [next] = await db
				.update(homes)
				.set({
					...patch,
					given: { ...row.given, ...givenBy(patch, by) },
					unread: false,
				})
				.where(and(eq(homes.id, row.id), eq(homes.owner, owner)))
				.returning();
			let joined = null;
			if (row.unread) {
				await noLongerAsked(about([row.id], ["read_link"]));
				// only now is it known what this link shows
				joined = await joinIfSure(row.id, rows.set(next.id, next));
			}
			return {
				id: joined?.root ?? row.id,
				why: joined?.why ?? null,
				before: factsBefore(row, patch, joined?.joined),
			};
		},

		/** Undo of updateHome, on the advert that was changed: the facts, who had given them, and what the
		 * change had joined. */
		async putFactsBack(input: FactsBefore) {
			const { home, facts, given, unread, joined } =
				factsBeforeSchema.parse(input);
			const rows = new Map((await homeRecords(me)).map((r) => [r.id, r]));
			const row = rows.get(home);
			if (!row) throw gone("home");
			for (const { link, to } of joined)
				if (rows.get(link)?.joinedTo === to) await unlink(link);
			await db
				.update(homes)
				.set({
					...facts,
					given: {
						...Object.fromEntries(
							Object.entries(row.given).filter(([k]) => !(k in facts)),
						),
						...given,
					},
					unread,
				})
				.where(and(eq(homes.id, row.id), eq(homes.owner, owner)));
			if (unread && !row.unread) await askToRead(row.id);
			return { id: row.id };
		},

		/** Keeps a home, refuses it with a reason, or neither. Gives back what they had chosen. */
		async decide(id: string, choice: Choice) {
			const { decision, reason } = choiceSchema.parse(choice);
			const { row } = await homeRow(id);
			await db
				.update(homes)
				.set({ decision, reason: decision === "refused" ? reason : null })
				.where(and(eq(homes.id, row.id), eq(homes.owner, owner)));
			const { decision: d, reason: r } = row;
			return { id: row.id, before: { decision: d, reason: r } };
		},

		/** Two homes are one: the first becomes a link of the other, unless it alone has their answer. */
		async join(id: string, to: string) {
			const { row, rows } = await homeRow(id);
			const other = rows.get(rootOf(to, rows));
			if (!other) throw gone("home");
			if (other.id === row.id)
				throw new UserError("conflict", "It is already the same home.");
			const [from, root] = linkFirst(row, other);
			await link(from.id, root.id, by);
			await db.delete(homePairs).where(pair(from.id, root.id));
			return { id: root.id, row: from.id };
		},

		/**
		 * Two homes are two: the advert is taken out of the home it was joined to. `sure`: never ask about
		 * these two again. Not sure: back to how it was before a join, or before they said so.
		 */
		async separate(id: string, from: string, sure = true) {
			const rows = new Map((await homeRecords(me)).map((r) => [r.id, r]));
			// whichever of the two is named first, the one that comes out is the one that was joined
			const [out, stays] =
				rootOf(from, rows) === id ? [from, id] : [id, rootOf(from, rows)];
			const [row, root] = [rows.get(out), rows.get(stays)];
			if (!row || !root || row.id === root.id) throw gone("home");
			const [homeA, homeB] = [row.id, root.id].sort();
			if (row.joinedTo) await unlink(row.id);
			if (sure)
				await db
					.insert(homePairs)
					.values({ owner, homeA, homeB })
					.onConflictDoNothing();
			else await db.delete(homePairs).where(pair(homeA, homeB));
			return { id: row.id, from: root.id };
		},

		removeHome: (id: string) => setHomeRemoved(id, true),
		restoreHome: (id: string) => setHomeRemoved(id, false),

		/** Keeps a travel time someone gave: to another home, or (`to` null) to where they go every day. */
		async setWay(from: string, to: string | null, input: NewWay | null) {
			const way = input && waySchema.parse(input);
			const { row, rows } = await homeRow(from);
			const other = to === null ? "" : rootOf(to, rows);
			if (other && !rows.has(other)) throw gone("home");
			if (other === row.id)
				throw new UserError("invalid", "These are the same home.");
			const { loaded } = await views();
			const [fromHome, toHome] = other ? [row.id, other].sort() : [row.id, ""];
			const had = loaded.ways.get(other ? pairKey(row.id, other) : row.id);
			// a time noted on an advert that was joined since is replaced too
			const known = await db.select().from(ways).where(eq(ways.owner, owner));
			const same = known.filter((w) =>
				other
					? w.toHome !== "" &&
						pairKey(loaded.root(w.fromHome), loaded.root(w.toHome)) ===
							pairKey(row.id, other)
					: w.toHome === "" && loaded.root(w.fromHome) === row.id,
			);
			for (const w of same)
				await db
					.delete(ways)
					.where(
						and(
							eq(ways.owner, owner),
							eq(ways.fromHome, w.fromHome),
							eq(ways.toHome, w.toHome),
						),
					);
			if (way)
				await db.insert(ways).values({
					owner,
					fromHome,
					toHome,
					minutes: way.minutes,
					means: way.means,
					givenBy: way.by ?? by,
				});
			return { before: had ?? null };
		},

		// ---- people ----

		/** Someone written to about a home, or a message that is only ready. */
		async addContact(input: NewContact) {
			const { home, writtenOn, again, ...c } = newContactSchema.parse(input);
			const { row, rows } = await homeRow(home);
			const { contacts: known, homes: all } = await views();
			if (!again) {
				const sentFor = (ids: readonly string[]) => {
					const found = known.filter((k) => ids.includes(k.homeId));
					const sent = found
						.flatMap((k) => k.steps.filter((s) => s.kind === "written"))
						.at(0);
					return { any: found.length > 0, day: sent && texts.day(sent.day) };
				};
				const here = sentFor([row.id]);
				if (here.any)
					throw new UserError(
						"conflict",
						here.day
							? `You already wrote for this home on ${here.day}.`
							: "A message is already ready for this home.",
					);
				const twin = sentFor(
					all()
						.find((h) => h.id === row.id)
						?.maybeSame.map((m) => m.id) ?? [],
				);
				if (twin.any)
					throw new UserError(
						"conflict",
						`This may be a home ${twin.day ? `you wrote for on ${twin.day}` : "that has a message ready"}. Say first if they are one or two.`,
					);
			}
			const id = randomUUID();
			await db.insert(contacts).values({
				id,
				owner,
				homeId: row.id,
				...c,
				channel: c.channel ?? "site",
				createdOn: today,
			});
			if (writtenOn)
				await db.insert(steps).values({
					id: randomUUID(),
					owner,
					contactId: id,
					kind: "written",
					day: writtenOn,
				});
			await noLongerAsked(
				about(
					[...rows.keys()].filter((r) => rootOf(r, rows) === row.id),
					["write_message"],
				),
			);
			return { id };
		},

		async updateContact(id: string, input: ContactPatch) {
			const patch = named(contactPatchSchema.parse(input));
			const row = await contactRow(id);
			if (Object.keys(patch).length)
				await db
					.update(contacts)
					.set(patch)
					.where(and(eq(contacts.id, id), eq(contacts.owner, owner)));
			return { id, before: before(row, patch) as ContactPatch };
		},
		removeContact: (id: string) => setContactRemoved(id, true),
		restoreContact: (id: string) => setContactRemoved(id, false),

		async addStep(input: NewStep) {
			const { contact, kind, day = today, note } = newStepSchema.parse(input);
			const row = await contactRow(contact);
			const [same] = await db
				.select({ id: steps.id })
				.from(steps)
				.where(
					and(
						eq(steps.owner, owner),
						eq(steps.contactId, row.id),
						eq(steps.kind, kind),
						eq(steps.day, day),
						note === undefined ? isNull(steps.note) : eq(steps.note, note),
						isNull(steps.removedAt),
					),
				);
			if (same)
				throw new UserError("conflict", "This is written down already.");
			const id = randomUUID();
			await db
				.insert(steps)
				.values({ id, owner, contactId: row.id, kind, day, note });
			return { id };
		},
		removeStep: (id: string) => setStepRemoved(id, true),
		restoreStep: (id: string) => setStepRemoved(id, false),

		// ---- visits ----

		async addVisit(input: NewVisit) {
			const {
				home,
				offeredOn,
				addressBy: _,
				...v
			} = newVisitSchema.parse(input);
			const { row, rows } = await homeRow(home);
			const visit = {
				id: randomUUID(),
				owner,
				homeId: row.id,
				...v,
				status: v.status ?? "offered",
				day: v.day ?? null,
				time: v.time ?? null,
				addressBy: v.address ? by : null,
				offeredOn: offeredOn ?? today,
			};
			checkVisit(visit);
			const offers =
				visit.day && visit.time
					? [{ day: visit.day, time: visit.time }]
					: (visit.slots ?? []);
			// nobody offers a time that is over: the year, or the month, was read wrong
			if (visit.status === "offered" && offers.length && offers.every(passed)) {
				const [{ day }] = offers;
				throw new UserError(
					"invalid",
					`${texts.dayLong(day)} ${day.slice(0, 4)} has passed. Check the date.`,
				);
			}
			const times = (o: Pick<VisitRecord, "day" | "time" | "slots">) =>
				JSON.stringify([
					o.day,
					o.time,
					o.slots.map((s) => `${s.day} ${s.time}`).sort(),
				]);
			const same = (
				await db
					.select()
					.from(visits)
					.where(and(eq(visits.owner, owner), isNull(visits.removedAt)))
			).find(
				(o) =>
					rootOf(o.homeId, rows) === row.id &&
					live(o) &&
					live(visit) &&
					times(o) === times({ ...visit, slots: visit.slots ?? [] }) &&
					// two people may each offer theirs
					(!o.who || !visit.who || plain(o.who) === plain(visit.who)),
			);
			if (same) return { id: same.id, known: true, late: false };
			await db.insert(visits).values(visit);
			return {
				id: visit.id,
				known: false,
				/** agreed, and over: a date read wrong, or a visit they already made */
				late: visit.status === "accepted" && offers.some(passed),
			};
		},

		async updateVisit(id: string, input: VisitPatch) {
			const patch = named(visitPatchSchema.parse(input));
			const row = await visitRow(id);
			if (!Object.keys(patch).length) return { id, before: {} as VisitPatch };
			const next = { ...row, ...patch };
			checkVisit(next);
			// whose address it is changes with the address, and only with it
			const { addressBy, ...rest } = patch;
			const whose = patch.address !== undefined && {
				addressBy: patch.address ? (addressBy ?? by) : null,
			};
			if (Object.keys(rest).length)
				await db
					.update(visits)
					.set({ ...rest, ...whose })
					.where(and(eq(visits.id, id), eq(visits.owner, owner)));
			if (patch.status || patch.day || patch.time)
				await noLongerAsked(
					(r) =>
						about([id], VISIT_REQUESTS)(r) &&
						(isDone(r, next) ||
							// another time than the one they asked for, and it is agreed
							(r.kind === "move_visit" && patch.status === "accepted")),
				);
			return { id, before: before(row, { ...rest, ...whose }) as VisitPatch };
		},
		async removeVisit(id: string) {
			await noLongerAsked(about([id], VISIT_REQUESTS), { taken: true });
			return setVisitRemoved(id, true);
		},
		async restoreVisit(id: string) {
			const [row] = await db
				.select()
				.from(visits)
				.where(and(eq(visits.id, id), eq(visits.owner, owner)));
			const back = await setVisitRemoved(id, false);
			if (row?.removedAt) await askAgain([id], row.removedAt);
			return back;
		},

		/**
		 * Writes down what they want for a visit. Nothing leaves: it waits for the assistant, who shows them
		 * the exact answer first.
		 */
		async askVisit(input: VisitRequest) {
			const { visit, want, day, time, note } = visitRequestSchema.parse(input);
			const row = await visitRow(visit);
			if (!live(row)) throw new UserError("conflict", "This visit is over.");
			let when = day && time ? { day, time } : null;
			const has = row.day && row.time ? { day: row.day, time: row.time } : null;
			if (want === "accept") {
				if (row.status === "accepted")
					throw new UserError(
						"conflict",
						"This visit is agreed already. Ask for another time instead.",
					);
				const left = row.slots.filter((s) => !passed(s));
				when ??= has ?? (left.length === 1 ? left[0] : null);
				if (!when)
					throw new UserError(
						"invalid",
						row.slots.length && !left.length
							? "This time has passed. Ask for another one."
							: "Choose one of the times.",
					);
			}
			if (want !== "decline" && when && passed(when))
				throw new UserError(
					"invalid",
					"This time has passed. Ask for another one.",
				);
			if (want === "move" && !when && !note)
				throw new UserError("invalid", "Say which time suits you.");
			if (want === "move" && when?.day === has?.day && when?.time === has?.time)
				if (when) throw new UserError("invalid", "It is at this time already.");
			// one that was taken and never done gives its place to what they want now
			await noLongerAsked(
				(r) => about([visit], VISIT_REQUESTS)(r) && r.status === "taken",
				{ taken: true },
			);
			return me.computer.ask({
				kind: `${want}_visit`,
				about: visit,
				note: wishNote(when, note),
			});
		},

		/** Asks the assistant to prepare a message for a home. */
		async askMessage(home: string, note: string | null = null) {
			const { row } = await homeRow(home);
			await noLongerAsked(
				(r) => about([row.id], ["write_message"])(r) && r.status === "taken",
				{ taken: true },
			);
			return me.computer.ask({ kind: "write_message", about: row.id, note });
		},

		/** Takes back what they asked, even when the assistant took it: it may have stopped before the end. */
		withdraw: (request: string) =>
			me.computer.withdraw(request, { taken: true }),

		// ---- the search and the file ----

		async saveSearch(change: SearchPatch) {
			const had = await searchOf(me);
			const input = named(change);
			// the point is the one of the place before: a distance from there would be wrong
			if (
				input.dailyPlace !== undefined &&
				input.dailyPlace !== had.dailyPlace &&
				input.dailyLat === undefined &&
				input.dailyLng === undefined
			)
				Object.assign(input, { dailyLat: null, dailyLng: null });
			const next = searchSchema.parse({ ...had, ...input });
			await db
				.insert(search)
				.values({ owner, ...next })
				.onConflictDoUpdate({ target: search.owner, set: next });
			return { before: before(had, input) as SearchPatch };
		},

		async addPaper(input: NewPaper) {
			const paper = { id: randomUUID(), owner, ...newPaperSchema.parse(input) };
			const { papers: had } = await load(me);
			if (had.some((p) => plain(p.name) === plain(paper.name)))
				throw new UserError("conflict", "It is on the list already.");
			await db.insert(papers).values(paper);
			return { id: paper.id };
		},
		async updatePaper(id: string, input: PaperPatch) {
			const patch = named(paperPatchSchema.parse(input));
			const which = and(
				eq(papers.id, id),
				eq(papers.owner, owner),
				isNull(papers.removedAt),
			);
			const [row] = await db.select().from(papers).where(which);
			if (!row) throw gone("paper");
			if (Object.keys(patch).length)
				await db.update(papers).set(patch).where(which);
			return { id, before: before(row, patch) as PaperPatch };
		},
		removePaper: (id: string) => setPaperRemoved(id, true),
		restorePaper: (id: string) => setPaperRemoved(id, false),

		// ---- the work of their computer ----

		/**
		 * Keeps what the clients of the person found, in the transaction of the run. A home seen before gets
		 * the newer facts of its site, and nothing that a person or the assistant wrote is touched.
		 */
		async take(items: FoundHome[], run: Pick<Run, "sources" | "lookedAt">) {
			const all = new Map(
				(await db.select().from(homes).where(eq(homes.owner, owner))).map(
					(r) => [r.id, r],
				),
			);
			const bySource = new Map([...all.values()].map((r) => [r.sourceId, r]));
			const byKey = new Map([...all.values()].map((r) => [r.urlKey, r]));
			const fresh: HomeRecord[] = [];
			for (const { id: sourceId, url, ...facts } of items) {
				const row = bySource.get(sourceId) ?? byKey.get(linkKey(url));
				if (row) {
					const theirs = Object.fromEntries(
						Object.entries(facts).filter(
							([k]) =>
								!["you", "assistant"].includes(row.given[k as FactKey] ?? ""),
						),
					) as FactsPatch;
					await db
						.update(homes)
						.set({
							...theirs,
							given: { ...row.given, ...givenBy(theirs, "site") },
							sourceId: row.sourceId ?? sourceId,
							unread: false,
							lastSeenOn: today,
						})
						.where(and(eq(homes.id, row.id), eq(homes.owner, owner)));
					if (row.unread) await noLongerAsked(about([row.id], ["read_link"]));
					continue;
				}
				const [added] = await db
					.insert(homes)
					.values(
						newRow(url, facts, {
							sourceId,
							given: givenBy(facts, "site"),
						}),
					)
					.returning();
				bySource.set(sourceId, added);
				byKey.set(added.urlKey, added);
				fresh.push(added);
			}
			// one that was removed is no home to join to
			const shown = new Map([...all].filter(([, r]) => !r.removedAt));
			// all of them first: ten flats of one building are a doubt that the first one does not show
			for (const row of fresh) shown.set(row.id, row);
			for (const row of fresh) await joinIfSure(row.id, shown);
			for (const s of run.sources) {
				const said = {
					ok: s.ok,
					...(s.ok && { answeredAt: new Date(run.lookedAt) }),
				};
				await db
					.insert(sources)
					.values({ owner, name: s.name, ...said })
					.onConflictDoUpdate({
						target: [sources.owner, sources.name],
						set: said,
					});
			}
		},
	};
	if (alone) return service;
	// two devices, or a tool called twice at once: a write waits for the one before, sees what it did, and
	// is kept whole or not at all
	const inTurn = Object.entries(service)
		.filter(([name]) => !READS.has(name))
		.map(([name]) => [
			name,
			(...args: unknown[]) =>
				db.transaction(async (tx) => {
					await tx.execute(
						sql`select pg_advisory_xact_lock(hashtextextended(${`housing:${owner}`}, 0))`,
					);
					const mine = housingOf(me.within(tx), { by, now, alone: true });
					return (
						mine[name as keyof typeof mine] as (...a: unknown[]) => unknown
					)(...args);
				}),
		]);
	return { ...service, ...Object.fromEntries(inTurn) } as typeof service;

	function pair(a: string, b: string) {
		const [homeA, homeB] = [a, b].sort();
		return and(
			eq(homePairs.owner, owner),
			eq(homePairs.homeA, homeA),
			eq(homePairs.homeB, homeB),
		);
	}
}
export type HousingService = ReturnType<typeof housingOf>;

/** The next one first; without a day, before all: it waits for one. */
function byTime(
	a: { day: string | null; time: string | null },
	b: { day: string | null; time: string | null },
) {
	return `${a.day ?? ""}${a.time ?? ""}`.localeCompare(
		`${b.day ?? ""}${b.time ?? ""}`,
	);
}

/** They told their assistant something else: it goes over what Settings had, and nothing else does. */
export async function answersChanged(me: Me, was: Me["answers"]) {
	const [saved] = await me.db
		.select({ owner: search.owner })
		.from(search)
		.where(eq(search.owner, me.owner));
	// nothing saved in the app: the answers are read as they are
	if (!saved) return;
	await housingOf(me).saveSearch(
		Object.fromEntries(
			Object.entries(searchFrom(me.answers)).filter(([key]) => key in was),
		),
	);
}
