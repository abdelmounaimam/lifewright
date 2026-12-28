// Everything the app can do, for one person: the screens, the assistant's tools and the computer's door all call
// this and nothing else. It gets a Caller (whose rows, the database, what day it is for them) and every
// query names the owner.

import { randomUUID } from "node:crypto";

import { addDays, dayIn } from "@lifewright/app/dates";
import { type Caller, UserError } from "@lifewright/app/server";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { z } from "zod";

import {
	applications,
	companies,
	facts,
	lastLook,
	offers,
	settings,
	steps,
	type tables,
	textFacts,
	textMarks,
	texts,
} from "#/db/schema";
import {
	agreeSchema,
	type Already,
	type Application,
	ASKED,
	type Asked,
	changedApplicationSchema,
	type Claim,
	type Company,
	companyBackSchema,
	decisionSchema,
	type Done,
	type Fact,
	factSchema,
	linkSchema,
	followSchema,
	type JobsService,
	markSchema,
	type Mark,
	newApplicationSchema,
	newOfferSchema,
	newStepSchema,
	newTextSchema,
	type Offer,
	type OfferWithText,
	type Pay,
	type Search,
	searchSchema,
	type Step,
	type TextRow,
	textWordsSchema,
	type Waiting,
	waitingSchema,
} from "#/jobs/contract";
import {
	boardOf,
	companyFrom,
	nameFromLink,
	writeBoard,
} from "#/jobs/engine/boards";
import { counted, insightsOf } from "#/jobs/engine/insights";
import { maybeSame, nameKey, wanted } from "#/jobs/engine/names";
import { payIn, theirDollar } from "#/jobs/engine/pay";
import { calledOff, inOrder, standingOf } from "#/jobs/engine/standing";
import { checksOf, sentencesSent } from "#/jobs/engine/text-checks";
import { COMPANY_PAGE, quietSays, STEP } from "#/jobs/words";

export type Me = Caller<typeof tables>;
type Db = Me["db"];

/** What they may ask of their computer (app.server.ts says what it means). */
export const PREPARE = "prepare";

/** The questions of module.json that Settings can change. */
const ANSWERS = [
	"work",
	"places",
	"remote",
	"payFloor",
	"refuse",
	"silenceDays",
	"quiet",
] as const;

const gone = (what: string) =>
	new UserError("not_found", `This ${what} is not there any more.`);

const payOf = (row: {
	payMin: number | null;
	payMax: number | null;
	payCurrency: string | null;
	payPer: Pay["per"] | null;
	payHours: number | null;
}): Pay | null =>
	row.payCurrency && (row.payMin !== null || row.payMax !== null)
		? {
				min: row.payMin,
				max: row.payMax,
				currency: row.payCurrency,
				...(row.payPer && { per: row.payPer }),
				...(row.payHours && { hours: row.payHours }),
			}
		: null;
export const payColumns = (pay: Pay | null) => ({
	payMin: pay?.min ?? null,
	payMax: pay?.max ?? null,
	payCurrency: pay?.currency ?? null,
	payPer: pay?.per ?? null,
	payHours: pay?.hours ?? null,
});

const companyOf = (r: typeof companies.$inferSelect): Company => ({
	id: r.id,
	name: r.name,
	careersUrl: r.careersUrl,
	board: r.board,
	followed: r.followed,
	readAt: r.readAt?.toISOString() ?? null,
	readFound: r.readFound,
	readProblem: r.readProblem,
});

// everything but what the company wrote, which is long
const { body: offerBody, ...offerColumns } = {
	id: offers.id,
	companyId: offers.companyId,
	company: companies.name,
	title: offers.title,
	url: offers.url,
	place: offers.place,
	remote: offers.remote,
	payMin: offers.payMin,
	payMax: offers.payMax,
	payCurrency: offers.payCurrency,
	payPer: offers.payPer,
	payHours: offers.payHours,
	postedOn: offers.postedOn,
	foundOn: offers.foundOn,
	foundBy: offers.foundBy,
	why: offers.why,
	status: offers.status,
	refusedWhy: offers.refusedWhy,
	closedOn: offers.closedOn,
	seenAt: offers.seenAt,
	body: offers.body,
};
type OfferRow = Omit<typeof offers.$inferSelect, "body"> & { company: string };
const offerOf = ({
	payMin,
	payMax,
	payCurrency,
	payPer,
	payHours,
	seenAt,
	...r
}: Pick<OfferRow, Exclude<keyof typeof offerColumns, "company">> & {
	company: string;
}): Offer => ({
	...r,
	pay: payOf({ payMin, payMax, payCurrency, payPer, payHours }),
	seen: seenAt !== null,
});

const stepOf = (r: typeof steps.$inferSelect, calledOff = false): Step => ({
	id: r.id,
	kind: r.kind,
	day: r.day,
	proof: r.proof,
	note: r.note,
	calledOff,
});

const markOf = (r: typeof textMarks.$inferSelect): Mark => ({
	id: r.id,
	day: r.markedOn,
	truth: r.truth,
	relevance: r.relevance,
	story: r.story,
	honesty: r.honesty,
	specificity: r.specificity,
	tone: r.tone,
	comment: r.comment,
	rewrite: r.rewrite,
});

const groupBy = <T, K>(rows: readonly T[], key: (row: T) => K): Map<K, T[]> => {
	const out = new Map<K, T[]>();
	for (const row of rows) {
		const its = out.get(key(row));
		if (its) its.push(row);
		else out.set(key(row), [row]);
	}
	return out;
};

/** What they answered at setup, then what they changed since. */
function searchFrom(
	answers: Me["answers"],
	row?: typeof settings.$inferSelect,
): Search {
	const now = { ...answers, ...row?.answers };
	const one = <T>(key: string, schema: z.ZodType<T>, otherwise: T): T => {
		const said = schema.safeParse(now[key]);
		return said.success ? said.data : otherwise;
	};
	const { shape } = searchSchema;
	return {
		work: one("work", shape.work, []),
		places: one("places", shape.places, []),
		remote: one("remote", shape.remote, "possible"),
		payFloor: one("payFloor", shape.payFloor, null),
		refuse: one("refuse", shape.refuse, []),
		silenceDays: one("silenceDays", shape.silenceDays, 28),
		quiet: one("quiet", shape.quiet, []),
		neverWords: row?.neverWords ?? [],
		prepareUnasked: row?.prepareUnasked ?? false,
		said: row?.said ?? [],
	};
}

/** What no rule can work without, and that they were not asked yet. */
const missingIn = (s: Search): Asked[] =>
	ASKED.filter(
		(k) =>
			!s.said.includes(k) &&
			(k === "payFloor" ? s.payFloor === null : !s[k].length),
	);

/** The name of their list of companies that must not know that this company has, or may have. */
const quietIn = (quiet: readonly string[], company: string): string | null =>
	quiet.find((q) => nameKey(q) === nameKey(company)) ??
	quiet.find((q) => maybeSame(q, company)) ??
	null;

export function jobsOf(me: Me): JobsService {
	const { db, owner, today } = me;

	// ---- what everything else reads ----

	// inside a transaction everything is read through it: `from`
	const settingsRow = async (from: Db = db) =>
		(await from.select().from(settings).where(eq(settings.owner, owner)))[0];
	const search = async (from: Db = db) =>
		searchFrom(me.answers, await settingsRow(from));
	const dayOf = (at: Date) => dayIn(me.timeZone, at);

	const companyRows = () =>
		db
			.select()
			.from(companies)
			.where(eq(companies.owner, owner))
			.orderBy(asc(companies.name));

	async function allApplications(
		silenceDays?: number,
		from: Db = db,
	): Promise<Application[]> {
		const days = silenceDays ?? (await search(from)).silenceDays;
		const rows = await from
			.select({ a: applications, company: companies.name })
			.from(applications)
			.innerJoin(companies, eq(companies.id, applications.companyId))
			.where(and(eq(applications.owner, owner), isNull(applications.removedAt)))
			.orderBy(desc(applications.createdAt));
		const all = groupBy(
			await from
				.select()
				.from(steps)
				.where(and(eq(steps.owner, owner), isNull(steps.removedAt)))
				.orderBy(asc(steps.createdAt)),
			(s) => s.applicationId,
		);
		return rows
			.map(({ a, company }): Application => {
				const written = (all.get(a.id) ?? []).map((s) => ({
					...s,
					writtenOn: dayOf(s.createdAt),
				}));
				const off = calledOff(written);
				const its = inOrder(written).map((s) => stepOf(s, off.has(s)));
				return {
					id: a.id,
					companyId: a.companyId,
					company,
					offerId: a.offerId,
					title: a.title,
					url: a.url,
					place: a.place,
					source: a.source,
					pay: payOf(a),
					note: a.note,
					waitingFor: a.waitingFor,
					waitingUntil: a.waitingUntil,
					steps: its,
					standing: standingOf(written, today, days),
					day:
						its.find((s) => s.kind === "sent")?.day ??
						its[0]?.day ??
						dayOf(a.createdAt),
				};
			})
			.sort((x, y) => (x.day < y.day ? 1 : x.day > y.day ? -1 : 0));
	}

	async function allTexts(applicationId?: string): Promise<TextRow[]> {
		const here = and(eq(texts.owner, owner), isNull(texts.removedAt));
		const [rows, claims, marks, known, { neverWords }] = await Promise.all([
			db
				.select({
					t: texts,
					title: applications.title,
					companyId: companies.id,
					company: companies.name,
				})
				.from(texts)
				.innerJoin(applications, eq(applications.id, texts.applicationId))
				.innerJoin(companies, eq(companies.id, applications.companyId))
				.where(and(here, isNull(applications.removedAt)))
				.orderBy(desc(texts.createdAt)),
			db
				.select({
					id: textFacts.id,
					textId: textFacts.textId,
					says: textFacts.says,
					factId: facts.id,
					title: facts.title,
					body: facts.body,
					proof: facts.proof,
					confirmedOn: facts.confirmedOn,
				})
				.from(textFacts)
				// a fact that was removed is no ground any more
				.leftJoin(
					facts,
					and(eq(facts.id, textFacts.factId), isNull(facts.removedAt)),
				)
				.where(eq(textFacts.owner, owner))
				.orderBy(asc(textFacts.place)),
			db
				.select()
				.from(textMarks)
				.where(and(eq(textMarks.owner, owner), isNull(textMarks.removedAt)))
				.orderBy(desc(textMarks.createdAt)),
			companyRows(),
			search(),
		]);
		const claimsOf = groupBy(claims, (c) => c.textId);
		const marksOf = groupBy(marks, (m) => m.textId);
		const around = {
			companies: known.map((c) => wanted(c.name)),
			never: neverWords,
			sent: sentencesSent(
				rows
					.filter(({ t }) => t.status !== "draft")
					.map(({ t, company }) => ({ company, words: t.final ?? t.draft })),
			),
		};
		return rows
			.filter(({ t }) => !applicationId || t.applicationId === applicationId)
			.map(({ t, title, companyId, company }): TextRow => {
				const rests = claimsOf.get(t.id) ?? [];
				const its = rests.map((c): Claim => ({
					id: c.id,
					says: c.says,
					fact:
						c.factId && c.title
							? {
									id: c.factId,
									title: c.title,
									confirmed: c.confirmedOn !== null,
								}
							: null,
				}));
				return {
					id: t.id,
					applicationId: t.applicationId,
					companyId,
					company,
					title,
					channel: t.channel,
					question: t.question,
					maxChars: t.maxChars,
					writtenBy: t.writtenBy,
					draft: t.draft,
					final: t.final,
					status: t.status,
					sentOn: t.sentOn,
					day: t.sentOn ?? dayOf(t.createdAt),
					claims: its,
					checks: checksOf(
						{
							words: t.final ?? t.draft,
							question: t.question,
							maxChars: t.maxChars,
							company,
							writtenBy: t.writtenBy,
							claims: its.map(({ says, fact }, i) => ({
								says,
								fact: fact && {
									...fact,
									more: `${rests[i]?.body ?? ""}\n${rests[i]?.proof ?? ""}`,
								},
							})),
						},
						around,
					),
					marks: (marksOf.get(t.id) ?? []).map(markOf),
				};
			});
	}
	const textNow = async (id: string): Promise<TextRow> => {
		const text = (await allTexts()).find((t) => t.id === id);
		if (!text) throw gone("text");
		return text;
	};

	async function allFacts(): Promise<Fact[]> {
		const [rows, used] = await Promise.all([
			db
				.select()
				.from(facts)
				.where(and(eq(facts.owner, owner), isNull(facts.removedAt)))
				.orderBy(desc(facts.createdAt)),
			db
				.select({ id: textFacts.factId, text: textFacts.textId })
				.from(textFacts)
				.innerJoin(texts, eq(texts.id, textFacts.textId))
				.where(and(eq(textFacts.owner, owner), isNull(texts.removedAt))),
		]);
		return rows.map((r): Fact => ({
			id: r.id,
			kind: r.kind,
			title: r.title,
			body: r.body,
			proof: r.proof,
			confirmed: r.confirmedOn !== null,
			used: new Set(used.filter((u) => u.id === r.id).map((u) => u.text)).size,
		}));
	}

	const alreadyOf = (
		all: readonly Application[],
		company: string,
		o: { offerId?: string | null; not?: string } = {},
	): Already[] =>
		all
			.filter(
				(a) =>
					a.id !== o.not &&
					(nameKey(a.company) === nameKey(company) ||
						(o.offerId && a.offerId === o.offerId)),
			)
			.map((a) => ({
				id: a.id,
				company: a.company,
				title: a.title,
				day: a.day,
				standing: a.standing,
				sameOffer: Boolean(o.offerId && a.offerId === o.offerId),
			}));

	const offerRows = (status?: Offer["status"]) =>
		db
			.select(offerColumns)
			.from(offers)
			.innerJoin(companies, eq(companies.id, offers.companyId))
			.where(
				and(
					eq(offers.owner, owner),
					isNull(offers.removedAt),
					status && eq(offers.status, status),
				),
			)
			.orderBy(desc(offers.foundOn), desc(offers.createdAt));

	/** What the computer found at a company that must not know is not shown; what they typed is. One that only
	 * may be such a company is shown, and asked about. What the company took down is nothing to decide. */
	async function offersOf(status?: Offer["status"]): Promise<Offer[]> {
		const all = (await offerRows(status)).map(offerOf);
		if (status !== "new") return all;
		const hidden = new Set((await search()).quiet.map(nameKey));
		return all.filter(
			(o) =>
				o.closedOn === null &&
				(o.foundBy !== "computer" || !hidden.has(nameKey(o.company))),
		);
	}

	async function offerNow(id: string): Promise<OfferWithText> {
		const [row] = await db
			.select({ ...offerColumns, body: offerBody })
			.from(offers)
			.innerJoin(companies, eq(companies.id, offers.companyId))
			.where(
				and(
					eq(offers.owner, owner),
					eq(offers.id, id),
					isNull(offers.removedAt),
				),
			);
		if (!row) throw gone("offer");
		const { body, ...rest } = row;
		return {
			...offerOf(rest),
			text: body,
			already: alreadyOf(await allApplications(), row.company, { offerId: id }),
			quiet: quietIn((await search()).quiet, row.company),
		};
	}

	// ---- what writes share ----

	/** The company of this name, made when it is new. */
	async function companyNamed(tx: Db, name: string): Promise<string> {
		const key = nameKey(name);
		await tx
			.insert(companies)
			.values({ id: randomUUID(), owner, name, nameKey: key })
			.onConflictDoNothing();
		const [row] = await tx
			.select({ id: companies.id })
			.from(companies)
			.where(and(eq(companies.owner, owner), eq(companies.nameKey, key)));
		if (!row) throw gone("company");
		return row.id;
	}

	/** A second application to a company, and one to a company that may be one that must not know, are said
	 * first. Each needs its own yes. The company is locked: two devices never both pass. */
	async function mayApply(
		tx: Db,
		{ id, name }: { id: string; name: string },
		offerId: string | null,
		{ again, quietToo }: { again: boolean; quietToo: boolean },
	): Promise<void> {
		await tx
			.select({ id: companies.id })
			.from(companies)
			.where(and(eq(companies.owner, owner), eq(companies.id, id)))
			.for("update");
		const { quiet, silenceDays } = await search(tx);
		if (!quietToo) mustNotKnow(quiet, name);
		if (again) return;
		const [before] = alreadyOf(await allApplications(silenceDays, tx), name, {
			offerId,
		});
		if (before)
			throw new UserError(
				"conflict",
				`There is an application at ${before.company} already, of ${before.day}.`,
			);
	}

	function mustNotKnow(quiet: readonly string[], company: string) {
		const name = quietIn(quiet, company);
		if (!name) return;
		throw new UserError("conflict", quietSays(company, name));
	}

	type Marked =
		| typeof offers
		| typeof applications
		| typeof steps
		| typeof texts
		| typeof textMarks
		| typeof facts;
	const mark =
		(table: Marked, what: string, at: () => Date | null) =>
		async (id: string, tx: Db = db): Promise<Done> => {
			const [row] = await tx
				.update(table)
				.set({ removedAt: at() })
				.where(and(eq(table.owner, owner), eq(table.id, id)))
				.returning({ id: table.id });
			if (!row) throw gone(what);
			return row;
		};
	const both = (table: Marked, what: string) =>
		[
			mark(table, what, () => new Date()),
			mark(table, what, () => null),
		] as const;
	const [removeApplication, showApplication] = both(
		applications,
		"application",
	);
	const [removeText, restoreText] = both(texts, "text");
	const [removeMark, restoreMark] = both(textMarks, "mark");
	const [removeFact, restoreFact] = both(facts, "fact");
	const [removeOffer, restoreOffer] = both(offers, "offer");
	const [hideStep, showStep] = both(steps, "step");

	async function writeSteps(
		tx: Db,
		applicationId: string,
		list: readonly z.output<typeof newStepSchema>[],
	): Promise<Step[]> {
		if (!list.length) return [];
		const ahead = list.find(
			(s) => s.kind !== "interview" && s.day !== undefined && s.day > today,
		);
		if (ahead)
			throw new UserError(
				"invalid",
				`${ahead.day} is still to come: only an interview is written down before its day.`,
			);
		const now = Date.now();
		return (
			await tx
				.insert(steps)
				.values(
					list.map(({ kind, day = today, proof, note }, i) => ({
						id: randomUUID(),
						owner,
						applicationId,
						kind,
						day,
						proof,
						note,
						// two steps of one day keep the order they were given in
						createdAt: new Date(now + i),
					})),
				)
				.returning()
		).map((s) => stepOf(s));
	}

	const oneApplication = async (id: string): Promise<Application> => {
		const found = (await allApplications()).find((a) => a.id === id);
		if (!found) throw gone("application");
		return found;
	};

	const askedFor = async (applicationId: string) =>
		(await me.computer.requests()).find(
			(r) =>
				r.about === applicationId &&
				(r.status === "open" || r.status === "taken"),
		);

	/** Takes back what was asked of the assistant for an application; false: nothing was. */
	const takeBackAsk = async (applicationId: string): Promise<boolean> => {
		const asked = await askedFor(applicationId);
		if (asked) await me.computer.withdraw(asked.id);
		return asked !== undefined;
	};

	/** The application that stands for an offer, if there is one. */
	const applicationFor = async (tx: Db, offerId: string) =>
		(
			await tx
				.select({ id: applications.id })
				.from(applications)
				.where(
					and(
						eq(applications.owner, owner),
						eq(applications.offerId, offerId),
						isNull(applications.removedAt),
					),
				)
		)[0];

	/** Another board: what the one before said is not true of it. */
	const onBoard = (board: string | null) => ({
		board,
		readAt: null,
		readFound: null,
		readProblem: null,
	});

	const setFollowed = async (id: string, followed: boolean) => {
		const [row] = await db
			.update(companies)
			.set({ followed })
			.where(and(eq(companies.owner, owner), eq(companies.id, id)))
			.returning();
		if (!row) throw gone("company");
		return companyOf(row);
	};

	const setOffer = async (
		id: string,
		set: Partial<typeof offers.$inferInsert>,
	): Promise<Offer> => {
		await db
			.update(offers)
			.set(set)
			.where(and(eq(offers.owner, owner), eq(offers.id, id)));
		return offerNow(id);
	};

	const setText = async (
		id: string,
		set: Partial<typeof texts.$inferInsert>,
	): Promise<TextRow> => {
		await db
			.update(texts)
			.set(set)
			.where(and(eq(texts.owner, owner), eq(texts.id, id)));
		return textNow(id);
	};

	/** A text whose every word is the assistant's. */
	const notTheirs = and(eq(texts.writtenBy, "assistant"), isNull(texts.final));
	const whyNotChanged = async (tx: Db, id: string): Promise<UserError> => {
		const [text] = await tx
			.select({ status: texts.status })
			.from(texts)
			.where(
				and(eq(texts.owner, owner), eq(texts.id, id), isNull(texts.removedAt)),
			);
		if (!text) return gone("text");
		return new UserError(
			"conflict",
			text.status === "sent"
				? "This text left already."
				: "The person wrote these words: they stay as they are. Leave the id out to prepare another text beside it.",
		);
	};

	return {
		// ---- reads ----

		async today() {
			const chosen = await search();
			const [all, written, offered, refused, known, look] = await Promise.all([
				allApplications(chosen.silenceDays),
				// where each text stands, without the checks: they read every word that was ever sent
				db
					.select({
						id: texts.id,
						applicationId: texts.applicationId,
						status: texts.status,
						writtenBy: texts.writtenBy,
					})
					.from(texts)
					.where(and(eq(texts.owner, owner), isNull(texts.removedAt)))
					.orderBy(desc(texts.createdAt)),
				offersOf("new"),
				db
					.select({ why: offers.refusedWhy })
					.from(offers)
					.where(and(eq(offers.owner, owner), eq(offers.status, "refused"))),
				companyRows(),
				db
					.select({ leftOut: lastLook.leftOut })
					.from(lastLook)
					.where(eq(lastLook.owner, owner)),
			]);
			const toDecide = offered
				// what they looked at without deciding comes back last
				.sort((a, b) => Number(a.seen) - Number(b.seen));
			const next = toDecide[0];
			const yesterday = addDays(today, -1);

			const waiting = all.flatMap((a): Waiting[] => {
				const about = {
					applicationId: a.id,
					company: a.company,
					title: a.title,
				};
				const out: Waiting[] = [];
				if (a.waitingFor)
					out.push({
						...about,
						kind: "answer",
						textId: null,
						what: a.waitingFor,
						until: a.waitingUntil,
					});
				if (!a.standing.open) return out;
				const met = a.steps.find(
					(s) => s.kind === "interview" && s.day >= today && !s.calledOff,
				);
				// a short note is the hour or the place, a long one is for the application
				const note = met?.note && met.note.length <= 60 ? met.note : null;
				if (met)
					out.push({
						...about,
						kind: "interview",
						textId: null,
						what: note ? `Interview, ${note}` : "Interview",
						until: met.day,
					});
				const its = written.filter((t) => t.applicationId === a.id);
				const unread = its.filter(
					(t) => t.status === "draft" && t.writtenBy === "assistant",
				);
				if (unread[0])
					out.push({
						...about,
						kind: "read",
						textId: unread[0].id,
						what:
							unread.length > 1
								? `${unread.length} texts to read before they leave`
								: "A text to read before it leaves",
						until: null,
					});
				else if (
					its.some((t) => t.status === "agreed") &&
					its.every((t) => t.status !== "draft")
				)
					out.push({
						...about,
						kind: "send",
						textId: null,
						what: "Ready to send: you agreed to its texts",
						until: null,
					});
				return out;
			});
			// a day that comes first, then what has none
			waiting.sort((a, b) =>
				(a.until ?? "9999") < (b.until ?? "9999")
					? -1
					: (a.until ?? "9999") > (b.until ?? "9999")
						? 1
						: 0,
			);
			const followed = known.filter((c) => c.followed);
			return {
				today,
				waiting,
				offer: next ? await offerNow(next.id) : null,
				toDecide: toDecide.length,
				fresh: toDecide.filter((o) => !o.seen && o.foundOn >= yesterday).length,
				// what they can still apply to first
				kept: (await offersOf("kept")).sort(
					(a, b) => Number(a.closedOn !== null) - Number(b.closedOn !== null),
				),
				followed: followed.length,
				readable: followed.filter((c) => c.board).length,
				silent: followed.filter((c) => c.readProblem).map(companyOf),
				applications: all.length,
				reasons: counted(refused.flatMap((r) => r.why ?? [])).map(([w]) => w),
				missing: missingIn(chosen),
				unread: look[0]?.leftOut.length ?? 0,
			};
		},

		offers: offersOf,
		offer: offerNow,
		applications: () => allApplications(),

		async application(id) {
			const all = await allApplications();
			const found = all.find((a) => a.id === id);
			if (!found) throw gone("application");
			const [offer] = found.offerId
				? await db
						.select({ body: offers.body, closedOn: offers.closedOn })
						.from(offers)
						.where(and(eq(offers.owner, owner), eq(offers.id, found.offerId)))
				: [];
			const asked = await askedFor(id);
			return {
				...found,
				texts: await allTexts(id),
				others: alreadyOf(all, found.company, {
					offerId: found.offerId,
					not: id,
				}),
				offerText: offer?.body ?? null,
				offerClosedOn: offer?.closedOn ?? null,
				asked:
					asked?.status === "open" || asked?.status === "taken"
						? asked.status
						: null,
				quiet: quietIn((await search()).quiet, found.company),
			};
		},

		async leftOut() {
			const [[row], known] = await Promise.all([
				db.select().from(lastLook).where(eq(lastLook.owner, owner)),
				companyRows(),
			]);
			const names = new Map(known.map((c) => [c.id, c.name]));
			return (row?.leftOut ?? []).flatMap(({ companyId, ...o }) => {
				const company = names.get(companyId);
				return company ? [{ company, ...o }] : [];
			});
		},

		async before(company) {
			const { quiet, silenceDays } = await search();
			return {
				already: alreadyOf(await allApplications(silenceDays), company),
				quiet: quietIn(quiet, company),
			};
		},

		async insights() {
			const chosen = await search();
			const [all, refused] = await Promise.all([
				allApplications(chosen.silenceDays),
				db
					.select({ why: offers.refusedWhy })
					.from(offers)
					.where(and(eq(offers.owner, owner), eq(offers.status, "refused"))),
			]);
			return insightsOf(
				all,
				refused.flatMap((r) => r.why ?? []),
				{
					today,
					weekStartsOn: me.subject.weekStartsOn,
					currency: me.subject.currency,
					search: chosen,
				},
			);
		},

		texts: () => allTexts(),

		facts: allFacts,

		companies: async () => (await companyRows()).map(companyOf),
		search,

		// ---- companies ----

		async follow(input) {
			const { name: said, careersUrl } = followSchema.parse(input);
			const name = said ?? (careersUrl && nameFromLink(careersUrl));
			if (!name)
				throw new UserError("invalid", "Give the company a name, or a link.");
			const board = careersUrl ? boardOf(careersUrl) : null;
			const written = board && writeBoard(board);
			return db.transaction(async (tx) => {
				const id = await companyNamed(tx, name);
				const [had] = await tx
					.select()
					.from(companies)
					.where(and(eq(companies.owner, owner), eq(companies.id, id)))
					.for("update");
				if (!had) throw gone("company");
				// a page that no program may read never takes the place of a board that one reads
				const better = careersUrl && (written || !had.board);
				const [row] = await tx
					.update(companies)
					.set({
						followed: true,
						...(better && { careersUrl }),
						...(better && written !== had.board && onBoard(written)),
					})
					.where(and(eq(companies.owner, owner), eq(companies.id, id)))
					.returning();
				const isNew = !had.followed && !had.careersUrl;
				return {
					...companyOf(row),
					was: isNew
						? null
						: { id, careersUrl: had.careersUrl, followed: had.followed },
				};
			});
		},
		async putBack(input) {
			const { id, careersUrl, followed } = companyBackSchema.parse(input);
			const board = careersUrl ? boardOf(careersUrl) : null;
			const written = board && writeBoard(board);
			const here = and(eq(companies.owner, owner), eq(companies.id, id));
			const [had] = await db.select().from(companies).where(here);
			if (!had) throw gone("company");
			const [row] = await db
				.update(companies)
				.set({
					careersUrl,
					followed,
					...(written !== had.board && onBoard(written)),
				})
				.where(here)
				.returning();
			return companyOf(row);
		},
		unfollow: (id) => setFollowed(id, false),
		refollow: (id) => setFollowed(id, true),

		// ---- offers ----

		async addOffer(input, by) {
			const { company, title, url, place, remote, pay, text } =
				newOfferSchema.parse(input);
			const id = randomUUID();
			await db.transaction(async (tx) =>
				tx.insert(offers).values({
					id,
					owner,
					companyId: await companyNamed(tx, company),
					foundBy: by,
					title,
					url,
					place,
					remote,
					// what nobody typed is read in the words of the offer, when it is sure
					...payColumns(
						pay ?? payIn(text ?? "", theirDollar(me.subject.currency)),
					),
					body: text,
					foundOn: today,
				}),
			);
			return offerNow(id);
		},

		async decide(input, by) {
			const { id, decision, why, again, quietToo } =
				decisionSchema.parse(input);
			const at = new Date();
			const here = and(eq(offers.owner, owner), eq(offers.id, id));
			const application = await db.transaction(async (tx) => {
				const [offer] = await tx
					.select()
					.from(offers)
					.where(and(here, isNull(offers.removedAt)))
					.for("update");
				if (!offer) throw gone("offer");
				const { companyId, title, url, place, foundBy, status } = offer;
				if (
					status === "applied" ||
					(decision === "apply" && (await applicationFor(tx, id)))
				)
					throw new UserError(
						"conflict",
						"You already chose to apply to this one. Its application has its steps.",
					);
				if (decision !== "apply") {
					await tx
						.update(offers)
						.set(
							decision === "later"
								? { seenAt: at }
								: {
										status: decision === "keep" ? "kept" : "refused",
										refusedWhy: decision === "refuse" ? why : null,
										seenAt: at,
										decidedAt: at,
									},
						)
						.where(here);
					return null;
				}
				const [company] = await tx
					.select({ id: companies.id, name: companies.name })
					.from(companies)
					.where(eq(companies.id, companyId));
				await mayApply(tx, company, id, {
					again,
					quietToo,
				});
				const opened = randomUUID();
				await tx.insert(applications).values({
					id: opened,
					owner,
					companyId,
					offerId: id,
					title,
					url,
					place,
					source: foundBy === "computer" ? COMPANY_PAGE : null,
					...payColumns(payOf(offer)),
				});
				await tx
					.update(offers)
					.set({
						status: "applied",
						refusedWhy: null,
						seenAt: at,
						decidedAt: at,
					})
					.where(here);
				return opened;
			});
			// an assistant that decides with them is there to prepare it: nothing to write down
			if (application && by === "person")
				await me.computer.ask({ kind: PREPARE, about: application });
			return { offer: await offerNow(id), application };
		},

		async undecide(id) {
			const its = (await allApplications()).filter((a) => a.offerId === id);
			if (its.some((a) => a.standing.sent))
				throw new UserError(
					"conflict",
					"The application was sent. If it was not, remove that step from it first.",
				);
			for (const a of its) {
				if ((await askedFor(a.id))?.status === "open") await takeBackAsk(a.id);
				await removeApplication(a.id);
			}
			return setOffer(id, {
				status: "new",
				refusedWhy: null,
				seenAt: null,
				decidedAt: null,
			});
		},

		async removeOffer(id) {
			if ((await offerNow(id)).foundBy === "computer")
				throw new UserError(
					"conflict",
					"Your computer found this one: say no to it, or it comes back.",
				);
			return removeOffer(id);
		},
		restoreOffer: (id) => restoreOffer(id),

		// ---- applications ----

		async addApplication(input) {
			const {
				company,
				steps: past,
				again,
				quietToo,
				pay,
				...rest
			} = newApplicationSchema.parse(input);
			const id = randomUUID();
			await db.transaction(async (tx) => {
				const companyId = await companyNamed(tx, company);
				await mayApply(tx, { id: companyId, name: company }, null, {
					again,
					quietToo,
				});
				await tx.insert(applications).values({
					id,
					owner,
					companyId,
					...rest,
					...payColumns(pay),
				});
				await writeSteps(tx, id, past);
			});
			return oneApplication(id);
		},

		async changeApplication(input) {
			const { id, company, pay, quietToo, ...rest } =
				changedApplicationSchema.parse(input);
			const was = await oneApplication(id);
			if (!quietToo && nameKey(company) !== nameKey(was.company))
				mustNotKnow((await search()).quiet, company);
			await db.transaction(async (tx) => {
				await tx
					.update(applications)
					.set({
						companyId: await companyNamed(tx, company),
						...rest,
						...payColumns(pay),
					})
					.where(and(eq(applications.owner, owner), eq(applications.id, id)));
			});
			const { title, url, place, source, note } = was;
			return {
				id,
				company: was.company,
				title,
				url,
				place,
				source,
				pay: was.pay,
				note,
				// it was there: to bring it back asks nothing
				quietToo: true,
			};
		},
		removeApplication: (id) => removeApplication(id),
		async restoreApplication(id) {
			return db.transaction(async (tx) => {
				const [row] = await tx
					.select({ offerId: applications.offerId })
					.from(applications)
					.where(and(eq(applications.owner, owner), eq(applications.id, id)));
				if (row?.offerId) {
					const [offer] = await tx
						.select({ id: offers.id })
						.from(offers)
						.where(and(eq(offers.owner, owner), eq(offers.id, row.offerId)))
						.for("update");
					const other = await applicationFor(tx, row.offerId);
					if (other && other.id !== id)
						throw new UserError(
							"conflict",
							"Another application for the same offer took its place.",
						);
					if (offer)
						await tx
							.update(offers)
							.set({ status: "applied", refusedWhy: null })
							.where(and(eq(offers.owner, owner), eq(offers.id, offer.id)));
				}
				return showApplication(id, tx);
			});
		},

		async askToPrepare(id) {
			await oneApplication(id);
			await me.computer.ask({ kind: PREPARE, about: id });
			return { id };
		},
		async withdrawAsk(id) {
			if (!(await takeBackAsk(id)))
				throw new UserError("not_found", "Nothing is asked for this one.");
			return { id };
		},

		async addStep(applicationId, input, named) {
			const step = newStepSchema.parse(input);
			const { kind, day = today, note, proof } = step;
			return db.transaction(async (tx) => {
				const [application] = await tx
					.select({ id: applications.id })
					.from(applications)
					.where(
						and(
							eq(applications.owner, owner),
							eq(applications.id, applicationId),
							isNull(applications.removedAt),
						),
					)
					.for("update");
				if (!application) throw gone("application");
				const leaving =
					kind === "sent"
						? await tx
								.select({ id: texts.id })
								.from(texts)
								.where(
									and(
										eq(texts.owner, owner),
										eq(texts.applicationId, applicationId),
										isNull(texts.removedAt),
										ne(texts.status, "sent"),
										named
											? inArray(texts.id, named)
											: eq(texts.status, "agreed"),
									),
								)
						: [];
				const same = await tx
					.select({ note: steps.note, proof: steps.proof })
					.from(steps)
					.where(
						and(
							eq(steps.owner, owner),
							eq(steps.applicationId, applicationId),
							eq(steps.kind, kind),
							eq(steps.day, day),
							isNull(steps.removedAt),
						),
					);
				// written on two devices, or told twice. Another text that leaves is another sending
				if (
					!leaving.length &&
					same.some(
						(s) =>
							(note === null || s.note === note) &&
							(kind !== "sent" || s.proof === proof),
					)
				)
					throw new UserError(
						"conflict",
						`This is written already: ${STEP[kind].toLowerCase()}, on ${day}.`,
					);
				const [written] = await writeSteps(tx, applicationId, [step]);
				if (leaving.length)
					await tx
						.update(texts)
						.set({
							status: "sent",
							beforeSent: sql`${texts.status}`,
							sentOn: written.day,
							sentStep: written.id,
						})
						.where(
							and(
								eq(texts.owner, owner),
								inArray(
									texts.id,
									leaving.map((t) => t.id),
								),
							),
						);
				// what they waited for has come, or does not matter any more
				if (["refused", "closed", "withdrawn"].includes(step.kind))
					await tx
						.update(applications)
						.set({ waitingFor: null, waitingUntil: null })
						.where(
							and(
								eq(applications.owner, owner),
								eq(applications.id, applicationId),
							),
						);
				return written;
			});
		},
		async removeStep(id) {
			return db.transaction(async (tx) => {
				const done = await hideStep(id, tx);
				await tx
					.update(texts)
					.set({
						status: sql`coalesce(${texts.beforeSent}, 'draft')`,
						sentOn: null,
					})
					.where(
						and(
							eq(texts.owner, owner),
							eq(texts.sentStep, id),
							eq(texts.status, "sent"),
						),
					);
				return done;
			});
		},
		async restoreStep(id) {
			return db.transaction(async (tx) => {
				const done = await showStep(id, tx);
				const [step] = await tx
					.select({ day: steps.day })
					.from(steps)
					.where(and(eq(steps.owner, owner), eq(steps.id, id)));
				await tx
					.update(texts)
					.set({
						status: "sent",
						beforeSent: sql`${texts.status}`,
						sentOn: step?.day ?? today,
					})
					.where(
						and(
							eq(texts.owner, owner),
							eq(texts.sentStep, id),
							ne(texts.status, "sent"),
						),
					);
				return done;
			});
		},

		async setWaiting(input) {
			const { id, what, until } = waitingSchema.parse(input);
			const was = await oneApplication(id);
			await db
				.update(applications)
				.set({ waitingFor: what, waitingUntil: what && until })
				.where(and(eq(applications.owner, owner), eq(applications.id, id)));
			return { id, what: was.waitingFor, until: was.waitingUntil };
		},

		// ---- texts ----

		async saveText(input, by) {
			const {
				id: given,
				applicationId,
				facts: said,
				...rest
			} = newTextSchema.parse(input);
			await oneApplication(applicationId);
			const own = new Set(
				(
					await db
						.select({ id: facts.id })
						.from(facts)
						.where(and(eq(facts.owner, owner), isNull(facts.removedAt)))
				).map((f) => f.id),
			);
			const wrong = said.find((c) => c.factId && !own.has(c.factId));
			if (wrong)
				throw new UserError(
					"not_found",
					"One of the facts it rests on does not exist. Leave it out rather than guess.",
				);
			const id = given ?? randomUUID();
			await db.transaction(async (tx) => {
				if (given) {
					const [changed] = await tx
						.update(texts)
						.set({
							...rest,
							applicationId,
							writtenBy: by,
							final: null,
							finalBy: null,
							status: "draft",
							// other words: the sending that was taken back was not theirs
							sentStep: null,
						})
						.where(
							and(
								eq(texts.owner, owner),
								eq(texts.id, given),
								isNull(texts.removedAt),
								ne(texts.status, "sent"),
								by === "assistant" ? notTheirs : undefined,
							),
						)
						.returning({ id: texts.id });
					if (!changed) throw await whyNotChanged(tx, id);
					await tx
						.delete(textFacts)
						.where(and(eq(textFacts.owner, owner), eq(textFacts.textId, id)));
				} else
					await tx
						.insert(texts)
						.values({ id, owner, applicationId, writtenBy: by, ...rest });
				if (said.length)
					await tx.insert(textFacts).values(
						said.map(({ says, factId }, place) => ({
							id: randomUUID(),
							owner,
							textId: id,
							place,
							says,
							factId,
						})),
					);
			});
			return textNow(id);
		},

		async setWords(input, by) {
			const { id, words } = textWordsSchema.parse(input);
			const [changed] = await db
				.update(texts)
				.set({
					final: sql`nullif(${words}::text, ${texts.draft})`,
					finalBy: sql`case when ${texts.draft} = ${words} then null else ${by} end`,
					// a text that left stays what it is: this corrects what is kept of it, and no yes was for it
					status: sql`case when ${texts.status} = 'sent' then 'sent' else 'draft' end`,
					beforeSent: "draft",
					sentStep: sql`case when ${texts.status} = 'sent' then ${texts.sentStep} end`,
				})
				.where(
					and(
						eq(texts.owner, owner),
						eq(texts.id, id),
						isNull(texts.removedAt),
						// what the assistant wrote down for them in a conversation, it may write down again
						by === "assistant"
							? and(
									eq(texts.writtenBy, "assistant"),
									or(isNull(texts.final), eq(texts.finalBy, "assistant")),
								)
							: undefined,
					),
				)
				.returning({ id: texts.id });
			if (changed) return textNow(id);
			await textNow(id);
			throw new UserError(
				"conflict",
				"The person wrote these words in the app: they change them there.",
			);
		},
		async agree(input) {
			const { id, words } = agreeSchema.parse(input);
			const [agreed] = await db
				.update(texts)
				.set({ status: "agreed" })
				.where(
					and(
						eq(texts.owner, owner),
						eq(texts.id, id),
						isNull(texts.removedAt),
						ne(texts.status, "sent"),
						eq(sql`coalesce(${texts.final}, ${texts.draft})`, words),
					),
				)
				.returning({ id: texts.id });
			const text = await textNow(id);
			if (agreed) return text;
			throw new UserError(
				"conflict",
				text.status === "sent"
					? "This text left already."
					: "These words changed since you read them. Read them again.",
			);
		},
		async disagree(id) {
			if ((await textNow(id)).status === "sent")
				throw new UserError("conflict", "This text left already.");
			return setText(id, { status: "draft" });
		},
		removeText: (id) => removeText(id),
		restoreText: (id) => restoreText(id),

		async markText(input) {
			const said = markSchema.parse(input);
			await textNow(said.textId);
			const [row] = await db
				.insert(textMarks)
				.values({ id: randomUUID(), owner, markedOn: today, ...said })
				.returning();
			return markOf(row);
		},
		removeMark: (id) => removeMark(id),
		restoreMark: (id) => restoreMark(id),

		// ---- facts ----

		async saveFact(input) {
			const { id: given, confirmed, ...rest } = factSchema.parse(input);
			const id = given ?? randomUUID();
			const confirmedOn = confirmed ? today : null;
			if (given) {
				const [changed] = await db
					.update(facts)
					.set({ ...rest, confirmedOn })
					.where(
						and(
							eq(facts.owner, owner),
							eq(facts.id, given),
							isNull(facts.removedAt),
						),
					)
					.returning({ id: facts.id });
				if (!changed) throw gone("fact");
			} else await db.insert(facts).values({ id, owner, ...rest, confirmedOn });
			const saved = (await allFacts()).find((f) => f.id === id);
			if (!saved) throw gone("fact");
			return saved;
		},
		async linkFact(input) {
			const { claimId, factId } = linkSchema.parse(input);
			const its = and(eq(textFacts.owner, owner), eq(textFacts.id, claimId));
			const [was] = await db
				.select({ factId: textFacts.factId })
				.from(textFacts)
				.where(its);
			if (!was) throw gone("line");
			if (factId && !(await allFacts()).some((f) => f.id === factId))
				throw gone("fact");
			await db.update(textFacts).set({ factId }).where(its);
			return { claimId, factId: was.factId };
		},
		removeFact: (id) => removeFact(id),
		restoreFact: (id) => restoreFact(id),

		// ---- settings ----

		async setSearch(input) {
			const changed = searchSchema.partial().parse(input);
			const row = await settingsRow();
			const was = searchFrom(me.answers, row);
			const setup = searchFrom(me.answers);
			const next = { ...was, ...changed };
			const said = changed.said ?? [
				...new Set([
					...was.said,
					...ASKED.filter((k) => changed[k] !== undefined),
				]),
			];
			const set = {
				// what says the same as setup is not a change: a new answer there still counts
				answers: Object.fromEntries(
					ANSWERS.filter(
						(k) => JSON.stringify(next[k]) !== JSON.stringify(setup[k]),
					).map((k) => [k, next[k]]),
				),
				neverWords: next.neverWords,
				prepareUnasked: next.prepareUnasked,
				said,
			};
			await db
				.insert(settings)
				.values({ owner, ...set })
				.onConflictDoUpdate({ target: settings.owner, set });
			return was;
		},
	};
}

const listOf = (answer: unknown) =>
	Array.isArray(answer) ? answer.map(String) : [];

async function followNamed(me: Me, named: readonly string[]) {
	const jobs = jobsOf(me);
	for (const answer of named) {
		const company = companyFrom(answer);
		if (company) await jobs.follow(company);
	}
}

/** The companies they named at setup, once: a person who has any company was here before. */
export async function firstCompanies(me: Me): Promise<void> {
	const named = listOf(me.answers.companies);
	if (!named.length) return;
	const [one] = await me.db
		.select({ id: companies.id })
		.from(companies)
		.where(eq(companies.owner, me.owner))
		.limit(1);
	if (!one) await followNamed(me, named);
}

/**
 * They told their assistant something else: what Settings kept over that answer goes, nothing else does. A
 * company they add is followed; one they no longer name stays, they stop following it in the app.
 */
export async function answersChanged(
	me: Me,
	was: Me["answers"],
): Promise<void> {
	const [row] = await me.db
		.select({ answers: settings.answers })
		.from(settings)
		.where(eq(settings.owner, me.owner));
	if (row)
		await me.db
			.update(settings)
			.set({
				answers: Object.fromEntries(
					Object.entries(row.answers).filter(([id]) => !(id in was)),
				),
			})
			.where(eq(settings.owner, me.owner));
	if ("companies" in was) {
		const had = listOf(was.companies);
		await followNamed(
			me,
			listOf(me.answers.companies).filter((c) => !had.includes(c)),
		);
	}
}
