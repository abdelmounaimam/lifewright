import { setDressingFor } from "#/lib/dressing";
import { useTabNavigate } from "#/lib/navigation";

/*
 * "Share outfits" outside Outfits (the Votes list on Friends, its empty state) opens Outfits straight in its select
 * mode. The button leaves a request here just before navigating; Outfits reads it as its select mode's starting value
 * (a pure read, safe in StrictMode's double render) and clears it once mounted, so it never outlives the visit it was
 * made for: a reload or a later visit opens the plain grid.
 */

let askedAt = 0;

/** True if this visit to Outfits was asked to open in select mode (within the navigation's few hundred ms). */
export const selectRequested = () => askedAt > 0 && Date.now() - askedAt < 3000;

/** Outfits, once mounted: the request is spent. */
export function clearSelectRequest() {
	askedAt = 0;
}

/**
 * The "Share outfits" buttons of Friends: Outfits in select mode, on one's own outfits (only the person dressed
 * publishes theirs, so a stylist dressing someone comes back to themselves first).
 */
export function useOpenSelectMode() {
	const go = useTabNavigate();
	return () => {
		setDressingFor(null);
		askedAt = Date.now();
		void go({ to: "/outfits" });
	};
}
