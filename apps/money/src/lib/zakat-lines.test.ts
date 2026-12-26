// Run: pnpm test

import assert from "node:assert/strict";
import { test } from "node:test";

import { zakatLines } from "./zakat-lines.ts";

test("the zakat message becomes a summary and labelled lines, deducted readings grouped", () => {
	const { summary, lines } = zakatLines(
		"Two readings until you settle them. Silver nisab (£674): suggested hawl from Mon 6 Apr, about £31. Gold nisab (£7,820): below it. With the loan (Sam) deducted (£2,250): Silver nisab (£674): below it. Gold nisab (£7,820): below it. Metal prices set on Tue 17 Nov.",
	);
	assert.equal(summary, "Two readings until you settle them.");
	assert.deepEqual(
		lines.map((l) => [l.label ?? "", l.sub.length]),
		[
			["Silver nisab (£674)", 0],
			["Gold nisab (£7,820)", 0],
			["With the loan (Sam) deducted (£2,250)", 2],
			["", 0],
		],
	);
	assert.equal(lines[2].sub[1].label, "Gold nisab (£7,820)");
});

test("a one-sentence message stays one line", () => {
	const { summary, lines } = zakatLines("Below the nisab on both readings.");
	assert.equal(summary, undefined);
	assert.equal(lines.length, 1);
});
