// The hooks a screen reads the app's data with. The data itself is read by the layout (./home.ts); a change made here
// shows at the tap, before the server has answered (`usePatch`).

import { useRead } from "@lifewright/app/screen";
import { getRouteApi } from "@tanstack/react-router";
import {
	createContext,
	type ReactNode,
	useContext,
	useMemo,
	useSyncExternalStore,
} from "react";

import type { DressedPerson, Outfit, Piece, Rack } from "#/lib/contract";
import { setDressingFor, useStoredDressingFor } from "#/lib/dressing";
import { PictureOwner } from "#/lib/images";
import { getRack } from "#/rack/rack.functions";

const layout = getRouteApi("/_app");
export const useHome = () => layout.useLoaderData();

// ---------- A change shown before the server has it ----------

type Patch = Partial<Outfit>;
const patches = new Map<string, Patch>();
const listeners = new Set<() => void>();
const NONE: ReadonlyMap<string, Patch> = new Map();
let shown: ReadonlyMap<string, Patch> = NONE;
const tell = () => {
	shown = new Map(patches);
	for (const fn of listeners) fn();
};
const subscribe = (fn: () => void) => {
	listeners.add(fn);
	return () => listeners.delete(fn);
};

/** Shows an outfit changed until `write` is over: by then the data was read again, or the change is refused. */
export async function whilePatched<T>(
	ids: string[],
	patch: Patch,
	write: () => Promise<T>,
): Promise<T> {
	for (const id of ids) patches.set(id, { ...patches.get(id), ...patch });
	tell();
	try {
		return await write();
	} finally {
		for (const id of ids) patches.delete(id);
		tell();
	}
}
const usePatches = () =>
	useSyncExternalStore(
		subscribe,
		() => shown,
		() => NONE,
	);
const patched = (o: Outfit, by: ReadonlyMap<string, Patch>): Outfit => {
	const p = by.get(o.id);
	return p ? { ...o, ...p } : o;
};

// ---------- Whose rack is on screen ----------

type Room = {
	/** the person dressed now; null: oneself */
	person: DressedPerson | null;
	/** undefined while the rack of someone else is on its way */
	rack: Rack | undefined;
	error: unknown;
	retry: () => void;
	byId: Map<string, Piece>;
};
const RoomContext = createContext<Room | null>(null);

/** Around every signed-in screen: whom the fitting room dresses, and the rack that goes with them. */
export function RoomProvider({ children }: { children: ReactNode }) {
	const { rack: mine, styling } = useHome();
	const stored = useStoredDressingFor();
	const person = styling.dressing.find((p) => p.id === stored) ?? null;
	const theirs = useRead(
		person?.id ?? null,
		(forOwner) => getRack({ data: { forOwner } }),
		mine,
	);
	const rack = person ? theirs.value : mine;
	const room = useMemo<Room>(
		() => ({
			person,
			rack,
			error: person ? theirs.error : undefined,
			retry: theirs.retry,
			byId: new Map(
				[...(rack?.pieces ?? []), ...(rack?.away ?? [])].map((p) => [p.id, p]),
			),
		}),
		[person, rack, theirs.error, theirs.retry],
	);
	return <RoomContext.Provider value={room}>{children}</RoomContext.Provider>;
}

export function useRoom(): Room {
	const room = useContext(RoomContext);
	if (!room) throw new Error("useRoom is read inside RoomProvider.");
	return room;
}
/** The person the fitting room dresses, checked with the server; null for oneself. */
export const useDressingFor = () => useRoom().person;
/** Around a screen of the rack: its pictures are asked for as the ones of the person dressed. */
export const RoomPictures = ({ children }: { children: ReactNode }) => (
	<PictureOwner value={useRoom().person?.id}>{children}</PictureOwner>
);
export const dressMyself = () => setDressingFor(null);

/** The sizes the rack on screen is read for. */
export const useMySizes = () => useRoom().rack?.sizes ?? null;

// ---------- Outfits ----------

/** Mine, newest first. */
export function useOutfits(): Outfit[] {
	const { outfits } = useHome();
	const by = usePatches();
	return useMemo(
		() => (by.size ? outfits.map((o) => patched(o, by)) : outfits),
		[outfits, by],
	);
}

/** The ones I made for the people I dress. */
export function useStyledOutfits(): Outfit[] {
	const { styling } = useHome();
	return styling.outfits;
}

/** One of the outfits already here, mine or made for someone. */
export function useOutfitById(id: string | null | undefined) {
	const mine = useOutfits();
	const styled = useStyledOutfits();
	return id
		? (mine.find((o) => o.id === id) ?? styled.find((o) => o.id === id))
		: undefined;
}

/** An outfit read by its page, with what was just tapped. */
export function usePatched(outfit: Outfit): Outfit {
	return patched(outfit, usePatches());
}

export const useCollections = () => useHome().collections;
export const useMoney = () => useHome().money;
export const useProfile = () => useHome().profile;
export const useChoices = () => useHome().choices;
export const useStyling = () => useHome().styling;
/** What waits for an answer in Friends: people who ask, outfits a stylist would show. */
export function useWaiting() {
	const { received, suggestions } = useStyling();
	return (
		received.length + suggestions.filter((s) => s.status === "waiting").length
	);
}
