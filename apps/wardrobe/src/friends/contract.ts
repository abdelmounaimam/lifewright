// Others see us better than we do: a private link where friends vote on pictures, and someone of the same copy who
// dresses someone else.

import { z } from "zod";

import type { Outfit } from "#/outfits/contract";
import { idSchema, type Picture, type UserSizes } from "#/rack/contract";

// ---------- A link to vote ----------

export const VOTE_LIMITS = {
	outfits: 10,
	titleChars: 60,
	nameChars: 40,
	/** how long a link stays open when nothing is said, and at most */
	days: 14,
	maxDays: 90,
	/** votes from one network on one link in a day: a family, not a robot */
	votesPerNetwork: 20,
} as const;

/** Gold, silver, bronze: the visitor's first three among what they liked. */
export const PODIUM_STEPS = ["gold", "silver", "bronze"] as const;
export type PodiumStep = (typeof PODIUM_STEPS)[number];
export const PODIUM_POINTS: Record<PodiumStep, number> = {
	gold: 3,
	silver: 2,
	bronze: 1,
};
/** The podium is passed when the visitor liked fewer than this. */
export const PODIUM_MIN_LIKED = 2;

export const NO_LONGER_SHARED = "This link is closed.";
export const votePath = (token: string) => `/s/${token}`;
export const defaultVoteTitle = (count: number) =>
	count === 1 ? "One outfit" : `${count} outfits`;

export type Vote = { liked: string[]; disliked: string[]; podium: string[] };

export type OutfitScore = {
	outfitId: string;
	likes: number;
	dislikes: number;
	/** share of the visitors who liked it, 0 to 100; null before anyone said */
	likePct: number | null;
	gold: number;
	silver: number;
	bronze: number;
	/** PODIUM_POINTS */
	points: number;
};

/** Points first, then the share of likes, then their number. */
export const rankScores = <
	S extends Pick<OutfitScore, "points" | "likePct" | "likes">,
>(
	scores: S[],
): S[] =>
	[...scores].sort(
		(a, b) =>
			b.points - a.points ||
			(b.likePct ?? -1) - (a.likePct ?? -1) ||
			b.likes - a.likes,
	);

/** Each outfit's likes and places, from every vote of the link. */
export function scoreVotes(outfitIds: string[], votes: Vote[]): OutfitScore[] {
	return outfitIds.map((outfitId) => {
		const count = (of: (v: Vote) => boolean) => votes.filter(of).length;
		const likes = count((v) => v.liked.includes(outfitId));
		const dislikes = count((v) => v.disliked.includes(outfitId));
		const [gold, silver, bronze] = PODIUM_STEPS.map((_, i) =>
			count((v) => v.podium[i] === outfitId),
		) as [number, number, number];
		return {
			outfitId,
			likes,
			dislikes,
			likePct:
				likes + dislikes
					? Math.round((likes / (likes + dislikes)) * 100)
					: null,
			gold,
			silver,
			bronze,
			points:
				gold * PODIUM_POINTS.gold +
				silver * PODIUM_POINTS.silver +
				bronze * PODIUM_POINTS.bronze,
		};
	});
}

/** A link as its owner sees it. */
export type VoteLink = {
	id: string;
	token: string;
	/** "/s/<token>": the screen adds the address of the app (`VoteLinks.origin`) */
	path: string;
	title: string | null;
	/** the name the person typed for their friends; empty: none is shown */
	byName: string;
	createdAt: string;
	endsAt: string;
	revokedAt: string | null;
	/** neither revoked nor ended */
	open: boolean;
	outfitIds: string[];
	/** visitors who opened it, the owner left out */
	views: number;
	voters: number;
	scores: OutfitScore[];
};

export type VoteLinks = {
	links: VoteLink[];
	/** the app has an address on the internet. false: the links open on this computer only, and the screen says so */
	online: boolean;
	/** "https://…", what goes before `path`; null when not online */
	origin: string | null;
};

const title = z.string().trim().max(VOTE_LIMITS.titleChars);
const byName = z.string().trim().max(VOTE_LIMITS.nameChars);
const some = z.array(idSchema).max(VOTE_LIMITS.outfits);
const days = z.int().min(1).max(VOTE_LIMITS.maxDays);

export const NewVoteLink = z.object({
	outfitIds: some.min(1),
	title: title.optional(),
	byName: byName.default(""),
	days: days.default(VOTE_LIMITS.days),
});
export type NewVoteLink = z.input<typeof NewVoteLink>;

/** The address stays the same. `days` counts from now. */
export const VoteLinkChange = z.object({
	id: idSchema,
	title: title.nullable().optional(),
	byName: byName.optional(),
	days: days.optional(),
	add: some.optional(),
	remove: some.optional(),
});

// ---------- What a visitor sees (GET /api/s/<token>, no account) ----------

/** What a piece is called: neither its price nor where it is sold, which say something of the person. */
export type PublicPiece = {
	/** "Shoes" */
	label: string;
	brand: string;
	name: string;
	colour: string;
	hex: string | null;
};

export type PublicOutfit = {
	id: string;
	/** its address: `votePictureUrl(token, id, width)` of src/lib/pictures.ts. The photos of the pieces are not here */
	picture: Omit<Picture, "id">;
	pieces: PublicPiece[];
};

export type PublicVote = {
	token: string;
	title: string | null;
	byName: string;
	endsAt: string;
	outfits: PublicOutfit[];
	/** what this visitor gave, once given */
	vote: Vote | null;
	/** everyone's, only once this visitor has voted */
	results: OutfitScore[] | null;
	voters: number;
};

/** POST /api/s/<token>, `{ liked, disliked }` first, then `{ podium }`: once each, 409 after. */
export const VisitorSwipes = z.strictObject({ liked: some, disliked: some });
export const VisitorPodium = z.strictObject({
	podium: z.array(idSchema).min(1).max(PODIUM_STEPS.length),
});

// ---------- Dressing someone of the same copy ----------

export type Person = { id: string; name: string };

/** Someone I dress: what the fitting room needs for them, and nothing more. */
export type DressedPerson = Person & {
	linkId: string;
	/** null: not said yet */
	side: "women" | "men" | "both" | null;
	sizes: UserSizes;
};
export type MyStylist = Person & { linkId: string; since: string };
export type Invitation = Person & { linkId: string; createdAt: string };
export type Suggestion = {
	id: string;
	/** the other person */
	person: Person;
	title: string;
	outfits: Outfit[];
	status: "waiting" | "accepted" | "declined";
	createdAt: string;
};

export type Styling = {
	/** who else uses this copy: empty when they are alone */
	people: Person[];
	/** I asked them to dress me and they said yes */
	stylists: MyStylist[];
	/** they asked me and I said yes */
	dressing: DressedPerson[];
	/** someone asks me to dress them */
	received: Invitation[];
	/** I asked, they have not answered */
	sent: Invitation[];
	/** my stylists would show these to my friends: accepting makes a link to vote, mine */
	suggestions: Suggestion[];
	/** what I suggested, and what became of it */
	suggested: Suggestion[];
	/** the outfits I made for the people I dress, newest first */
	outfits: Outfit[];
};

export const NewSuggestion = z.object({
	forOwner: idSchema,
	outfitIds: some.min(1),
	title: title.min(1),
});
export type NewSuggestion = z.input<typeof NewSuggestion>;
