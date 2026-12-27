// The views of one outfit, and what its card shows.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Outfit } from "#/lib/contract";

import { cardViews, groupViews, viewsOf } from "./outfits";

const outfit = (
	id: string,
	at: number,
	parentId: string | null = null,
	over: Partial<Outfit> = {},
) =>
	({
		id,
		parentId,
		angle: "front",
		status: "done",
		createdAt: `2020-01-0${at}T10:00:00.000Z`,
		...over,
	}) as Outfit;

test("the views made from an outfit stay with it, front first, the last touched group on top", () => {
	const list = [
		outfit("old", 1),
		outfit("other", 2),
		outfit("back", 3, "old", { angle: "back" }),
		outfit("side", 4, "back", { angle: "three_quarter" }),
	];
	assert.deepEqual(
		groupViews(list).map((g) => g.map((o) => o.id)),
		[["old", "side", "back"], ["other"]],
	);
	assert.equal(viewsOf(list, list[3]!).length, 3);
	const elsewhere = outfit("elsewhere", 5);
	assert.deepEqual(viewsOf(list, elsewhere), [elsewhere]);
});

test("a view that failed leaves the card, unless there is nothing else to show", () => {
	const failed = { status: "failed" } as const;
	assert.deepEqual(
		cardViews([outfit("a", 1), outfit("b", 2, "a", failed)]).map((o) => o.id),
		["a"],
	);
	assert.deepEqual(
		cardViews([outfit("a", 1, null, failed), outfit("b", 2, "a", failed)]).map(
			(o) => o.id,
		),
		["b"],
	);
});
