// The usual portions table (portions.ts): every code is in the Ciqual file under the
// name the table expects, and the lookups.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { USUAL_PORTIONS, usualPortion } from "./portions";

const ciqual = JSON.parse(
	readFileSync(new URL("../data/ciqual.json", import.meta.url), "utf8"),
) as { foods: { code: number; name: string }[] };
const names = new Map(ciqual.foods.map((f) => [f.code, f.name]));

describe("usual portions", () => {
	it("every code is a Ciqual food with the expected name, listed once", () => {
		const seen = new Set<number>();
		for (const row of USUAL_PORTIONS)
			for (const code of row.codes) {
				const name = names.get(code);
				assert.ok(name, `Ciqual ${code} is missing`);
				assert.match(name, row.name, `Ciqual ${code}: ${name}`);
				assert.ok(!seen.has(code), `Ciqual ${code} listed twice`);
				seen.add(code);
			}
		assert.ok(seen.size >= 20);
	});

	it("the usual weights", () => {
		assert.deepEqual(usualPortion("ciqual:13039", "piece"), {
			grams: 150,
			word: "apple",
		});
		assert.equal(usualPortion("ciqual:13005", "piece")?.grams, 120);
		assert.deepEqual(usualPortion("ciqual:19593", "pot"), {
			grams: 125,
			word: "pot",
		});
		assert.equal(usualPortion("ciqual:19593", "piece")?.grams, 125);
		assert.deepEqual(usualPortion("ciqual:7007", "piece"), {
			grams: 250,
			word: "baguette",
		});
		assert.equal(usualPortion("ciqual:7007", "slice")?.grams, 30);
		assert.equal(usualPortion("ciqual:7110", "slice")?.grams, 30);
		assert.equal(usualPortion("ciqual:22000", "piece")?.grams, 50);
	});

	it("nothing for another kind, another food or another source", () => {
		assert.equal(usualPortion("ciqual:13039", "pot"), null);
		assert.equal(usualPortion("ciqual:7110", "piece"), null);
		assert.equal(usualPortion("ciqual:1000", "piece"), null);
		assert.equal(usualPortion("off:5013665115717", "piece"), null);
		assert.equal(usualPortion("custom:x", "piece"), null);
		assert.equal(usualPortion(null, "piece"), null);
	});
});
