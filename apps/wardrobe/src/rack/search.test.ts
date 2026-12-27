// The words and the filters of the rack, and the sizes as shops write them.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
	type Piece,
	type PieceColour,
	PieceFields,
	stockInSize,
} from "./contract";
import { NO_FILTERS, rankPieces, viewMatches } from "./search";

const colour = (
	name: string,
	more: Partial<PieceColour> = {},
): PieceColour => ({
	code: name.toLowerCase(),
	name,
	hex: null,
	price: null,
	url: null,
	photos: [],
	sizes: [],
	...more,
});
const piece = (
	o: Partial<Piece> & Pick<Piece, "category" | "name">,
): Piece => ({
	...PieceFields.parse({ colours: [colour("Grey")], ...o }),
	id: o.name,
	currency: "EUR",
	readDay: "2026-01-02",
	from: "typed",
	away: false,
	outfits: o.outfits ?? 0,
	addedBy: null,
	mayChange: true,
	createdAt: "2026-01-02T10:00:00.000Z",
});
const rack = [
	piece({
		category: "jackets",
		name: "Short jacket",
		material: "wool",
		colours: [colour("Navy"), colour("Black", { price: 120 })],
		price: 90,
	}),
	piece({ category: "coats", name: "Long coat", visual: "Black buttons" }),
	piece({
		category: "trousers",
		name: "Pleated chinos",
		price: 50,
		outfits: 2,
	}),
	piece({
		category: "trousers",
		name: "Running shorts",
		style: "gym",
		owned: true,
		colours: [
			colour("Black", { sizes: [{ label: "M", stock: "out" }] }),
			colour("Blue", { sizes: [{ label: "M", stock: "in_stock" }] }),
		],
	}),
];
const names = (o: Parameters<typeof rankPieces>[1]) =>
	rankPieces(rack, o, null).map((m) => m.piece.name);

test("words rank, in the name before the details, and the colour they name is the one given", () => {
	const [first, second] = rankPieces(
		rack,
		{ words: "a black jacket for the office" },
		null,
	);
	assert.equal(first?.piece.name, "Short jacket");
	assert.equal(first?.colour, "black");
	assert.equal(first?.price, 120);
	assert.ok(second);
	assert.deepEqual(names({ words: "chin" }), ["Pleated chinos"]);
	assert.deepEqual(names({ words: "umbrella" }), []);
	assert.equal(names({}).length, rack.length);
});

test("the place, the style and the filters hold", () => {
	assert.deepEqual(names({ slot: "bottom" }), [
		"Pleated chinos",
		"Running shorts",
	]);
	assert.deepEqual(names({ style: "gym" }), ["Running shorts"]);
	assert.deepEqual(names({ filters: { owned: "owned" } }), ["Running shorts"]);
	assert.deepEqual(names({ filters: { maxPrice: 60 } }), ["Pleated chinos"]);
	assert.ok(!names({ filters: { unused: true } }).includes("Pleated chinos"));
	const inSize = rankPieces(
		rack,
		{ slot: "bottom", filters: { inSize: true } },
		{ top: "M", trousers: "M", shoeEu: null },
	);
	const shorts = inSize.find((m) => m.piece.name === "Running shorts");
	assert.notEqual(shorts?.colour, "black");
	const view = viewMatches(
		rack,
		{
			slot: "outer",
			style: "all",
			group: "all",
			filters: { ...NO_FILTERS, sort: "price-asc" },
		},
		null,
	);
	assert.deepEqual(
		view.shown.map((m) => m.piece.name),
		["Short jacket", "Long coat"],
	);
});

test("a size is read for theirs, and one that cannot be read is not invented", () => {
	const size = (label: string, stock: "in_stock" | "out" = "in_stock") => [
		{ label, stock },
	];
	const mine = { top: "M", trousers: "W32", shoeEu: "41-42" };
	assert.equal(stockInSize("tees", size("M"), mine), "in_stock");
	assert.equal(stockInSize("tees", size("M", "out"), mine), "out");
	assert.equal(stockInSize("shoes", size("42"), mine), "in_stock");
	assert.equal(stockInSize("tees", [], mine), "unknown");
	assert.equal(
		stockInSize("tees", size("48", "out"), { ...mine, top: null }),
		"unknown",
	);
});
