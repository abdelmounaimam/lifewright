// What a visitor of a link gets, with no account: the pictures that were chosen, their pieces, and one vote. A
// visitor is a random id in a signed cookie. Their network counts votes for a day, as a keyed hash and never as an
// address. A link that is closed, ended or unknown answers one sentence and nothing else.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { UserError } from "@lifewright/app/server";
import {
	clientIp,
	createLimiter,
	crossSiteRefusal,
	jsonResponse,
	networkOf,
	readJsonBody,
} from "@lifewright/platform/http";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type { z } from "zod";

import { voteLinks, voteVisits } from "#/db/schema";
import { givePicture } from "#/pictures/files.server";
import { SLOTS } from "#/rack/contract";
import { server } from "#/server/app.server";

import {
	NO_LONGER_SHARED,
	PODIUM_MIN_LIKED,
	type PublicVote,
	scoreVotes,
	VisitorPodium,
	VisitorSwipes,
	VOTE_LIMITS,
} from "./contract";
import { isOpen, type LinkRow, shownOn, voteOf } from "./votes.server";

const COOKIE = "vote_visitor";
const COOKIE_DAYS = 400;

const keyed = (what: "vote visitor" | "vote network", value: string) =>
	createHmac("sha256", server.config.sessionSecret(what))
		.update(value)
		.digest("base64url")
		.slice(0, 32);

function readVisitor(request: Request): string | null {
	const raw = new RegExp(
		`(?:^|;\\s*)${COOKIE}=([\\w-]{22})\\.([\\w-]{32})`,
	).exec(request.headers.get("cookie") ?? "");
	if (!raw) return null;
	const [, id, sign] = raw as unknown as [string, string, string];
	return timingSafeEqual(
		Buffer.from(sign),
		Buffer.from(keyed("vote visitor", id)),
	)
		? id
		: null;
}

function visitorCookie(id: string) {
	const secure = server.config.secureCookies() ? "; Secure" : "";
	return `${COOKIE}=${id}.${keyed("vote visitor", id)}; Max-Age=${COOKIE_DAYS * 86_400}; Path=/api/s/; HttpOnly; SameSite=Lax${secure}`;
}

/** New visitors counted from one network: past it the page still opens, and nobody is counted. */
const arrivals = createLimiter({
	name: "vote pages",
	perKey: 60,
	windowMs: 60 * 60_000,
	globalPerHour: 3000,
});

const HEADERS = { "x-robots-tag": "noindex, nofollow" };
const answer = (status: number, body: unknown, more?: Record<string, string>) =>
	jsonResponse(status, body, { ...HEADERS, ...more });
const closed = (known: boolean) =>
	answer(known ? 410 : 404, { error: NO_LONGER_SHARED });

/** The link when it is open, whatever the reason it is not. */
async function openLink(token: string) {
	const db = await server.getDb();
	const [link] = await db
		.select()
		.from(voteLinks)
		.where(eq(voteLinks.token, token));
	const known = Boolean(link && !link.removedAt);
	// someone whose access to the app was taken away shares nothing any more
	const ownerIsHere = link && server.access.labelList().includes(link.owner);
	if (!link || !ownerIsHere || !isOpen(link))
		return { link: null, known, shown: [] };
	return { link, known, shown: (await shownOn(db, [link]))(link) };
}
type Shown = Awaited<ReturnType<typeof openLink>>["shown"];

async function view(
	link: LinkRow,
	shown: Shown,
	visitor: string | null,
): Promise<PublicVote> {
	const db = await server.getDb();
	const visits = await db
		.select()
		.from(voteVisits)
		.where(eq(voteVisits.linkId, link.id));
	const votes = visits.flatMap((v) => voteOf(v) ?? []);
	const own = visits.find((v) => v.visitor === visitor);
	const vote = own ? voteOf(own) : null;
	return {
		token: link.token,
		title: link.title,
		byName: link.byName,
		endsAt: link.endsAt.toISOString(),
		outfits: shown.map(({ id, picture: { w, h, blur }, pieces }) => ({
			id,
			picture: { w, h, blur },
			pieces: pieces.map((p) => ({
				label: SLOTS[p.slot].label,
				brand: p.brand,
				name: p.name,
				colour: p.colour.name,
				hex: p.colour.hex,
			})),
		})),
		vote,
		results: vote
			? scoreVotes(
					shown.map((o) => o.id),
					votes,
				)
			: null,
		voters: votes.length,
	};
}

export async function openVote(
	request: Request,
	token: string,
): Promise<Response> {
	const { link, known, shown } = await openLink(token);
	if (!link) return closed(known);
	const isOwner = server.access.requestLabel(request) === link.owner;
	const before = readVisitor(request);
	const network = networkOf(clientIp(request));
	if (isOwner || (!before && arrivals.blocked(network)))
		return answer(200, await view(link, shown, before));
	if (!before) arrivals.hit(network);
	const visitor = before ?? randomBytes(16).toString("base64url");
	const db = await server.getDb();
	await db
		.insert(voteVisits)
		.values({ linkId: link.id, owner: link.owner, visitor })
		.onConflictDoNothing();
	return answer(200, await view(link, shown, visitor), {
		"set-cookie": visitorCookie(visitor),
	});
}

/** The words of a refusal, with the status a page can act on. */
const STATUS = {
	invalid: 400,
	not_found: 404,
	conflict: 409,
	rate_limited: 429,
} as const;

export async function castVote(
	request: Request,
	token: string,
): Promise<Response> {
	const elsewhere = crossSiteRefusal(request, { json: true });
	if (elsewhere) return elsewhere;
	const { link, known, shown } = await openLink(token);
	if (!link) return closed(known);
	const body = await readJsonBody(request);
	const swipes = VisitorSwipes.safeParse(body);
	const podium = VisitorPodium.safeParse(body);
	const visitor = readVisitor(request) ?? randomBytes(16).toString("base64url");
	try {
		if (server.access.requestLabel(request) === link.owner)
			throw new UserError("conflict", "This is your own link: friends vote.");
		if (swipes.success)
			await keepSwipes(link, shown, visitor, clientIp(request), swipes.data);
		else if (podium.success)
			await keepPodium(link, shown, visitor, podium.data.podium);
		else throw new UserError("invalid", "This is not a vote.");
	} catch (err) {
		if (!(err instanceof UserError)) throw err;
		return answer(STATUS[err.code], { error: err.message });
	}
	return answer(200, await view(link, shown, visitor), {
		"set-cookie": visitorCookie(visitor),
	});
}

const VOTED = "You have voted already.";

async function keepSwipes(
	link: LinkRow,
	shown: Shown,
	visitor: string,
	ip: string,
	v: z.output<typeof VisitorSwipes>,
) {
	const liked = [...new Set(v.liked)];
	const disliked = [...new Set(v.disliked)];
	const all = [...liked, ...disliked];
	if (!all.length) throw new UserError("invalid", "Say what you like first.");
	if (all.some((id) => !shown.some((o) => o.id === id)))
		throw new UserError(
			"invalid",
			"One of these outfits is not here any more. Open the link again.",
		);
	if (new Set(all).size !== all.length)
		throw new UserError(
			"invalid",
			"An outfit is liked or not, one of the two.",
		);
	const network = keyed("vote network", networkOf(ip));
	const db = await server.getDb();
	await db.transaction(async (tx) => {
		// one vote at a time on a link: the count below is the count there is
		await tx
			.select({ id: voteLinks.id })
			.from(voteLinks)
			.where(eq(voteLinks.id, link.id))
			.for("update");
		const [{ n }] = await tx
			.select({ n: sql<number>`count(*)::int` })
			.from(voteVisits)
			.where(
				and(
					eq(voteVisits.linkId, link.id),
					eq(voteVisits.network, network),
					gt(voteVisits.votedAt, sql`now() - interval '1 day'`),
				),
			);
		const vote = { votedAt: new Date(), network, liked, disliked, podium: [] };
		const [own] = await tx
			.select({ votedAt: voteVisits.votedAt })
			.from(voteVisits)
			.where(
				and(eq(voteVisits.linkId, link.id), eq(voteVisits.visitor, visitor)),
			);
		if (own?.votedAt) throw new UserError("conflict", VOTED);
		if (n >= VOTE_LIMITS.votesPerNetwork)
			throw new UserError(
				"rate_limited",
				"Too many votes from this network today. Try again tomorrow.",
			);
		await tx
			.insert(voteVisits)
			.values({ linkId: link.id, owner: link.owner, visitor, ...vote })
			.onConflictDoUpdate({
				target: [voteVisits.linkId, voteVisits.visitor],
				set: vote,
				setWhere: isNull(voteVisits.votedAt),
			});
	});
}

async function keepPodium(
	link: LinkRow,
	shown: Shown,
	visitor: string,
	podium: string[],
) {
	const db = await server.getDb();
	await db.transaction(async (tx) => {
		const at = and(
			eq(voteVisits.linkId, link.id),
			eq(voteVisits.visitor, visitor),
		);
		const [row] = await tx.select().from(voteVisits).where(at).for("update");
		const vote = row && voteOf(row);
		if (!vote) throw new UserError("conflict", "Say what you like first.");
		if (vote.podium.length) throw new UserError("conflict", VOTED);
		if (
			vote.liked.length < PODIUM_MIN_LIKED ||
			new Set(podium).size !== podium.length ||
			podium.some(
				(id) => !vote.liked.includes(id) || !shown.some((o) => o.id === id),
			)
		)
			throw new UserError("invalid", "The podium is made of what you liked.");
		await tx.update(voteVisits).set({ podium }).where(at);
	});
}

/** One picture of a link that is open, small enough for a screen. Asked again each time: a closed link shows nothing. */
export async function votePicture(
	request: Request,
	token: string,
): Promise<Response> {
	const { link, known, shown } = await openLink(token);
	const wanted = new URL(request.url).searchParams.get("outfit");
	const outfit = shown.find((o) => o.id === wanted);
	if (!link || !outfit) return closed(known);
	const res = await givePicture(
		request,
		await server.as(link.owner),
		outfit.picture.id,
		{ shared: true },
	);
	res.headers.set("x-robots-tag", HEADERS["x-robots-tag"]);
	return res;
}
