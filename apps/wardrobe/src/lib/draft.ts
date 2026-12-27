import { storageKey } from "@lifewright/app/screen";
import { useHydrated } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import {
	type CreateOutfit,
	inColour,
	missingSlots as missingIn,
	type Piece,
	type Quality,
	type Setting,
	SLOT_IDS,
	type SlotId,
} from "#/lib/contract";
import { dressingForNow, personKey } from "#/lib/dressing";

/** The outfit being built: a piece and its colour in each place, plus how the picture is made. Kept in the browser. */
export type Draft = Partial<Record<SlotId, string>> & {
	outerOpen: boolean;
	colours: Partial<Record<SlotId, string>>;
	setting: Setting;
	quality: Quality;
	note: string;
};

const EMPTY: Draft = {
	outerOpen: true,
	colours: {},
	setting: "studio",
	quality: "medium",
	note: "",
};

/** One draft per person dressed: the outfit of someone else and one's own never mix. */
const draftKey = () => storageKey(`draft${personKey(dressingForNow())}`);

export function loadDraft(): Draft {
	try {
		const saved = JSON.parse(
			localStorage.getItem(draftKey()) ?? "{}",
		) as Partial<Draft>;
		return { ...EMPTY, ...saved, colours: saved.colours ?? {} };
	} catch {
		return EMPTY;
	}
}

/** The stylist's "Edit in the fitting room" writes a look this way. */
export function saveDraft(next: Draft) {
	try {
		localStorage.setItem(draftKey(), JSON.stringify(next));
	} catch {
		// private mode: the draft lives for this page
	}
}

/**
 * The draft shared by the fitting room and the review: every change is saved, so both see it. The server knows
 * nothing of it: `ready` is false until the browser has read it.
 */
export function useDraft() {
	const hydrated = useHydrated();
	const [state, setState] = useState(() =>
		hydrated
			? { draft: loadDraft(), ready: true }
			: { draft: EMPTY, ready: false },
	);
	useEffect(
		() => setState((s) => (s.ready ? s : { draft: loadDraft(), ready: true })),
		[],
	);
	const setDraft = (update: (d: Draft) => Draft) =>
		setState((s) => {
			const next = update(s.draft);
			saveDraft(next);
			return { draft: next, ready: true };
		});
	return [state.draft, setDraft, state.ready] as const;
}

/** The pieces of the draft in slot order, those that are still on the rack, each with the colour chosen. */
export const chosenPieces = (draft: Draft, byId: Map<string, Piece>) =>
	SLOT_IDS.map((slot) => {
		const id = draft[slot];
		const piece = id ? byId.get(id) : undefined;
		return piece
			? { slot, piece, colour: inColour(piece, draft.colours[slot]) }
			: undefined;
	});
export type Chosen = NonNullable<ReturnType<typeof chosenPieces>[number]>;

/** The places still to fill, in the order to fill them. A piece that left the rack leaves its place empty. */
export const missingSlots = (
	draft: Draft,
	byId: Map<string, Piece>,
): SlotId[] =>
	missingIn(
		Object.fromEntries(
			SLOT_IDS.map((s) => [
				s,
				draft[s] && byId.has(draft[s]) ? draft[s] : null,
			]),
		),
		(id) => byId.get(id)?.category,
	);

/** What the server gets; `forOwner` when the outfit is for someone they dress. */
export function outfitOf(
	draft: Draft,
	forOwner?: string | null,
): Omit<CreateOutfit, "agreedUsd"> {
	return {
		...(forOwner ? { forOwner } : {}),
		slots: {
			shoes: draft.shoes ?? null,
			bottom: draft.bottom ?? null,
			base: draft.base ?? null,
			knit: draft.knit ?? null,
			outer: draft.outer ?? null,
			outerOpen: draft.outerOpen,
			colours: Object.fromEntries(
				SLOT_IDS.filter((s) => draft[s] && draft.colours[s]).map((s) => [
					s,
					draft.colours[s],
				]),
			),
		},
		note: draft.note,
		setting: draft.setting,
		quality: draft.quality,
	};
}
