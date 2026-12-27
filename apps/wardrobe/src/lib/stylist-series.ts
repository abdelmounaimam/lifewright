import {
	SERIES_PODIUM,
	type Outfit,
	type SeriesResult,
	type SeriesTile,
	type SeriesVote,
	type StylistBlock,
	type StylistLook,
	type StylistSeries,
	type StylistThread,
} from "#/lib/contract";

/*
 * A series board as the browser reads it: what each tile shows, when the board is ready to vote, and the vote being
 * drafted (hearts, crosses, the top three in tap order). Pure functions, no React.
 */

/** Where one tile stands: from the look's own state, then its outfit's. */
export type TileState =
	/** Waiting for "Make them all": the look's pieces. */
	| { kind: "proposed" }
	/** The picture is waiting or being made; no outfit yet: it was asked for a moment ago. */
	| { kind: "generating"; outfit: Outfit | null }
	/** The picture is there (or the outfit was kept flat): the tile can be voted on. */
	| { kind: "ready"; outfit: Outfit }
	/** The picture failed: the tile is skipped. */
	| { kind: "failed"; error: string };

/** The outfit a tile shows: the reference's own, or the one its look made once tried. */
export const tileOutfitId = (
	tile: SeriesTile,
	looks: Map<string, StylistLook>,
) =>
	tile.outfitId ??
	(tile.lookId ? (looks.get(tile.lookId)?.outfitId ?? null) : null);

export function tileState(
	tile: SeriesTile,
	look: StylistLook | undefined,
	outfit: Outfit | undefined,
	seriesStatus: StylistSeries["status"],
): TileState {
	// The reference is an outfit the person already has.
	if (tile.outfitId || (look?.status === "tried" && look.outfitId)) {
		if (!outfit) return { kind: "generating", outfit: null };
		if (outfit.status === "done" || outfit.status === "flat")
			return { kind: "ready", outfit };
		if (outfit.status === "failed")
			return {
				kind: "failed",
				error: outfit.failure?.title ?? "This one could not be made.",
			};
		return { kind: "generating", outfit };
	}
	// Proposed: still waiting for the tap, or the tap was made and the look has not moved yet.
	return seriesStatus === "generating"
		? { kind: "generating", outfit: null }
		: { kind: "proposed" };
}

/** Looks "Make them all" would try on: the ones not tried yet (the reference costs nothing). */
export const untried = (
	series: StylistSeries,
	looks: Map<string, StylistLook>,
) =>
	series.tiles.filter(
		(t) =>
			!t.reference &&
			t.lookId !== null &&
			looks.get(t.lookId)?.status === "proposed",
	).length;

/** Every tile is either ready or failed (a failed one is skipped), and one at least is ready: the vote can start. */
export const readyToVote = (states: TileState[]) =>
	states.some((s) => s.kind === "ready") &&
	states.every((s) => s.kind === "ready" || s.kind === "failed");

// ---------- The vote being drafted ----------

export const emptyVote = (): SeriesVote => ({
	liked: [],
	disliked: [],
	podium: [],
});

const without = (ids: string[], id: string) => ids.filter((x) => x !== id);

/** ♥: on, or off when it was on. A heart takes the cross off; taking the heart off takes the tile off the podium. */
export function toggleLike(vote: SeriesVote, tileId: string): SeriesVote {
	if (vote.liked.includes(tileId))
		return trimPodium({
			...vote,
			liked: without(vote.liked, tileId),
			podium: without(vote.podium, tileId),
		});
	return {
		...vote,
		liked: [...vote.liked, tileId],
		disliked: without(vote.disliked, tileId),
	};
}

/** ✗: on, or off when it was on. A cross takes the heart and the podium place off. */
export function toggleDislike(vote: SeriesVote, tileId: string): SeriesVote {
	if (vote.disliked.includes(tileId))
		return { ...vote, disliked: without(vote.disliked, tileId) };
	return trimPodium({
		liked: without(vote.liked, tileId),
		disliked: [...vote.disliked, tileId],
		podium: without(vote.podium, tileId),
	});
}

/** The top three needs two hearts at least: below that it is empty. */
export const podiumOpen = (vote: SeriesVote) => vote.liked.length >= 2;

function trimPodium(vote: SeriesVote): SeriesVote {
	return podiumOpen(vote) ? vote : { ...vote, podium: [] };
}

/**
 * A tap on a liked tile in the top three row: the next medal (gold, silver, bronze in tap order), or off when it had
 * one (the ones after it move up). A full podium takes no more.
 */
export function tapPodium(vote: SeriesVote, tileId: string): SeriesVote {
	if (!vote.liked.includes(tileId) || !podiumOpen(vote)) return vote;
	if (vote.podium.includes(tileId))
		return { ...vote, podium: without(vote.podium, tileId) };
	if (vote.podium.length >= SERIES_PODIUM) return vote;
	return { ...vote, podium: [...vote.podium, tileId] };
}

/** Every ready tile has a heart or a cross. */
export const voteComplete = (vote: SeriesVote, readyIds: string[]) =>
	readyIds.length > 0 &&
	readyIds.every((id) => vote.liked.includes(id) || vote.disliked.includes(id));

/** What goes to the server: only tiles that exist and are ready (a draft read back from storage may hold others). */
export function cleanVote(vote: SeriesVote, readyIds: string[]): SeriesVote {
	const ready = new Set(readyIds);
	const liked = vote.liked.filter((id) => ready.has(id));
	const podium =
		liked.length >= 2
			? vote.podium.filter((id) => liked.includes(id)).slice(0, SERIES_PODIUM)
			: [];
	return {
		liked,
		disliked: vote.disliked.filter(
			(id) => ready.has(id) && !liked.includes(id),
		),
		podium,
	};
}

/** A draft read back from sessionStorage, checked: anything else gives an empty vote. */
export function parseVote(raw: string | null): SeriesVote {
	try {
		const v = raw ? (JSON.parse(raw) as Partial<SeriesVote>) : null;
		const ids = (x: unknown) =>
			Array.isArray(x)
				? x.filter((i): i is string => typeof i === "string")
				: [];
		return v
			? {
					liked: ids(v.liked),
					disliked: ids(v.disliked),
					podium: ids(v.podium),
				}
			: emptyVote();
	} catch {
		return emptyVote();
	}
}

const MEDALS = ["gold", "silver", "bronze"] as const;

/** How a tile came out of a vote. */
export function resultOf(
	vote: SeriesVote | null,
	tileId: string,
): SeriesResult {
	if (!vote) return "skipped";
	const place = vote.podium.indexOf(tileId);
	if (place >= 0 && place < MEDALS.length) return MEDALS[place]!;
	if (vote.liked.includes(tileId)) return "liked";
	if (vote.disliked.includes(tileId)) return "disliked";
	return "skipped";
}

/** The receipt the vote becomes (the person's message), as the server writes it: shown at once, before its answer. */
export function receiptOf(
	series: StylistSeries,
	vote: SeriesVote,
	looks: Map<string, StylistLook>,
): Extract<StylistBlock, { type: "vote" }> {
	return {
		type: "vote",
		seriesId: series.id,
		title: series.title,
		tiles: series.tiles.map((t) => ({
			tileId: t.id,
			label: t.label,
			outfitId: tileOutfitId(t, looks),
			result: resultOf(vote, t.id),
		})),
	};
}

/** The tile that won: gold, else the only heart. */
export function winnerOf(series: StylistSeries): SeriesTile | null {
	const vote = series.vote;
	if (!vote) return null;
	const id =
		vote.podium[0] ?? (vote.liked.length === 1 ? vote.liked[0] : undefined);
	return series.tiles.find((t) => t.id === id) ?? null;
}

// ---------- The thread ----------

/** Adds a series or replaces it by id. */
export function upsertSeries(
	thread: StylistThread,
	series: StylistSeries,
): StylistThread {
	const list = thread.series;
	const next = list.some((s) => s.id === series.id)
		? list.map((s) => (s.id === series.id ? series : s))
		: [...list, series];
	return { ...thread, series: next };
}

/** The board shown last in the thread: the ones before it fold into one row. */
export function newestSeriesId(thread: StylistThread): string | null {
	for (let m = thread.messages.length - 1; m >= 0; m--) {
		const blocks = thread.messages[m]?.blocks ?? [];
		for (let i = blocks.length - 1; i >= 0; i--) {
			const b = blocks[i];
			if (b?.type === "series") return b.seriesId;
		}
	}
	return null;
}
