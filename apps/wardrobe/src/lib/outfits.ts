import type { Outfit } from "#/lib/contract";

const ANGLE_ORDER: Record<Outfit["angle"], number> = {
	front: 0,
	three_quarter: 1,
	back: 2,
};

/** Groups each outfit with the angle variants generated from it (following parentId up to the original). */
export function groupViews(list: Outfit[]) {
	const byId = new Map(list.map((o) => [o.id, o]));
	const rootOf = (o: Outfit): Outfit => {
		let cur = o;
		for (
			let hops = 0;
			cur.parentId && byId.has(cur.parentId) && hops < 20;
			hops++
		)
			cur = byId.get(cur.parentId)!;
		return cur;
	};
	const groups = new Map<string, Outfit[]>();
	for (const o of list) {
		const root = rootOf(o);
		groups.set(root.id, [...(groups.get(root.id) ?? []), o]);
	}
	return [...groups.values()]
		.map((views) =>
			views.sort(
				(a, b) =>
					Number(Boolean(a.parentId)) - Number(Boolean(b.parentId)) ||
					ANGLE_ORDER[a.angle] - ANGLE_ORDER[b.angle] ||
					a.createdAt.localeCompare(b.createdAt),
			),
		)
		.sort((a, b) => {
			const latest = (g: Outfit[]) =>
				g.reduce((m, o) => (o.createdAt > m ? o.createdAt : m), "");
			return latest(b).localeCompare(latest(a));
		});
}

/** Every view of the same outfit (original, angles, regenerations), this one included, in display order. */
export function viewsOf(list: Outfit[], outfit: Outfit) {
	return (
		groupViews(list).find((views) => views.some((o) => o.id === outfit.id)) ?? [
			outfit,
		]
	);
}

/**
 * A group as a card shows it: failed views leave it when another view exists (they say nothing a card can use); a
 * group where everything failed keeps its latest attempt, so the card says what happened once.
 */
export function cardViews(views: Outfit[]) {
	const kept = views.filter((o) => o.status !== "failed");
	if (kept.length) return kept;
	return views
		.slice()
		.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
		.slice(0, 1);
}
