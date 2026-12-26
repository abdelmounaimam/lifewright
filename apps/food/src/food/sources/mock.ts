// Deterministic stand in for Open Food Facts (FOOD_SOURCE=mock: the tests, and working offline).
// Real products of shops in several countries, recorded once from the live API on 26/12/2026 into
// ./fixtures/<gtin>.json (v2 product responses, ODbL, some without the nutrients the app does not read), and read through the same normaliser as the live
// source, so the mock exercises the real mapping.
//
// Special barcodes, for the screens' edge cases:
//   5000354917462  Bird's Custard Powder: real product, only "prepared" values (made up with milk) on Open Food
//                  Facts, so the as sold macros are missing: complete = false (opens the "From the label" form)
//   8410500031015  Activia 4 x 115 g: real product without any value, incomplete too
//   3000000000007  valid EAN-13 that Open Food Facts does not know (recorded 404): not found
//   3000000000014  valid EAN-13 that makes the mock throw SourceUnavailable (Open Food Facts down)
// Search: every query word must appear in the name or brand, case and accent insensitive; fixture order.

import { type Food, type ProductSource, SourceUnavailable } from "../contract";
import { normalise } from "../text";
import p0016000487727 from "./fixtures/0016000487727.json" with { type: "json" };
import p50184385 from "./fixtures/50184385.json" with { type: "json" };
import p4001686011225 from "./fixtures/4001686011225.json" with { type: "json" };
import p4025500183714 from "./fixtures/4025500183714.json" with { type: "json" };
import p5000112673876 from "./fixtures/5000112673876.json" with { type: "json" };
import p5000157072931 from "./fixtures/5000157072931.json" with { type: "json" };
import p5000169116432 from "./fixtures/5000169116432.json" with { type: "json" };
import p5000197154802 from "./fixtures/5000197154802.json" with { type: "json" };
import p5000295141612 from "./fixtures/5000295141612.json" with { type: "json" };
import p5000354917462 from "./fixtures/5000354917462.json" with { type: "json" };
import p5010003000360 from "./fixtures/5010003000360.json" with { type: "json" };
import p5010003063518 from "./fixtures/5010003063518.json" with { type: "json" };
import p5010029000023 from "./fixtures/5010029000023.json" with { type: "json" };
import p5013665115717 from "./fixtures/5013665115717.json" with { type: "json" };
import p5201054016305 from "./fixtures/5201054016305.json" with { type: "json" };
import p7394376620690 from "./fixtures/7394376620690.json" with { type: "json" };
import p8076800195057 from "./fixtures/8076800195057.json" with { type: "json" };
import p8410076472083 from "./fixtures/8410076472083.json" with { type: "json" };
import p8410500017712 from "./fixtures/8410500017712.json" with { type: "json" };
import p8410500031015 from "./fixtures/8410500031015.json" with { type: "json" };
import { normaliseOffProduct, type OffProduct } from "./off";

/** The date the fixtures were recorded: updatedAt of every mock food. */
export const MOCK_RECORDED_AT = "2026-12-26T00:00:00.000Z";
export const MOCK_INCOMPLETE_BARCODE = "5000354917462";
export const MOCK_NOT_FOUND_BARCODE = "3000000000007";
export const MOCK_UNAVAILABLE_BARCODE = "3000000000014";

/** In the order search returns them: breakfast, lunch, dinner, the rest. */
const RESPONSES: { code: string; product: unknown }[] = [
	p5010029000023, // Weetabix, 430 g, a serving of 37.5 g
	p0016000487727, // Cheerios, United States, 12 oz; its energy does not follow from its macros
	p5201054016305, // Fage Total 0 % yogurt, 1 kg, Greece
	p8410500031015, // Activia, Spain, 4 x 115 g: incomplete, no value at all
	p8410500017712, // Activia cremoso, Spain, "480 g (120g x 4)"
	p7394376620690, // Oatly oat drink, 1 L, Sweden
	p5013665115717, // Whole Earth peanut butter, 340 g
	p50184385, // Marmite, 125 g, a portion of 8 g (EAN-8)
	p5010003000360, // Hovis wholemeal bread, 400 g, no brand given, a slice of 29 g
	p8410076472083, // Old El Paso tortillas, 326 g, each 41 g
	p5000197154802, // Sharwood's naans, 260 g, each 130 g
	p5010003063518, // Hovis burger buns, no quantity given, a roll of 75 g
	p5000157072931, // Heinz Beanz Barbecue, 390 g, half a can
	p5000295141612, // Cathedral City lighter cheddar, 350 g
	p8076800195057, // Barilla spaghetti, 500 g, Italy
	p5000169116432, // Waitrose single cream, 300 ml (100 ml)
	p5000354917462, // Bird's Custard Powder, 300 g: incomplete
	p4025500183714, // Müller Rice, 180 g pot
	p5000112673876, // Dr Pepper, 330 ml can (100 ml)
	p4001686011225, // Haribo Goldbären, 340 g, Germany
];

export const MOCK_BARCODES: readonly string[] = RESPONSES.map((r) => r.code);

function build(): Food[] {
	return RESPONSES.map((r) =>
		normaliseOffProduct(r.product as OffProduct, r.code, MOCK_RECORDED_AT),
	);
}

export function createMockSource(): ProductSource {
	const foods = build();
	const byBarcode = new Map(foods.map((f) => [f.barcode, f]));
	const haystacks = foods.map((f) => normalise(`${f.name} ${f.brand ?? ""}`));
	// callers may mutate what they get: always hand out copies
	const copy = (f: Food): Food => structuredClone(f);

	return {
		async product(gtin) {
			if (gtin === MOCK_UNAVAILABLE_BARCODE)
				throw new SourceUnavailable(
					"Open Food Facts is not answering (mock)",
					30,
				);
			const f = byBarcode.get(gtin);
			return f ? copy(f) : null;
		},
		async search(query, limit) {
			const words = normalise(query).split(" ").filter(Boolean);
			if (words.length === 0) return [];
			const out: Food[] = [];
			for (let i = 0; i < foods.length && out.length < limit; i++)
				if (words.every((w) => haystacks[i].includes(w)))
					out.push(copy(foods[i]));
			return out;
		},
	};
}
