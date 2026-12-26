import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { numberRuns } from "./nums";

const N = " ";
const B = " ";

describe("numberRuns: the numbers of a running line", () => {
	it("cuts out French thousands with their narrow gap", () => {
		assert.deepEqual(numberRuns(`780 of 2${N}100${B}kcal eaten`), [
			{ text: "780", number: true },
			{ text: " of ", number: false },
			{ text: `2${N}100`, number: true },
			{ text: `${B}kcal eaten`, number: false },
		]);
	});
	it("keeps decimals whole and leaves words with hyphens as text", () => {
		assert.deepEqual(numberRuns("Lait demi-écrémé 2,5 g"), [
			{ text: "Lait demi-écrémé ", number: false },
			{ text: "2,5", number: true },
			{ text: " g", number: false },
		]);
	});
	it("English thousands and decimals are one number each", () => {
		assert.deepEqual(
			numberRuns(`780 of 2,100${B}kcal, 13.5${B}g`)
				.filter((p) => p.number)
				.map((p) => p.text),
			["780", "2,100", "13.5"],
		);
	});
	it("a trailing comma or a gap before a word is not part of the number", () => {
		assert.deepEqual(
			numberRuns(`(1${N}900${B}kcal). Copied 4, then`).map((p) => p.text),
			["(", `1${N}900`, `${B}kcal). Copied `, "4", ", then"],
		);
	});
	it("text without numbers is one part", () => {
		assert.deepEqual(numberRuns("Undone"), [{ text: "Undone", number: false }]);
	});
});
