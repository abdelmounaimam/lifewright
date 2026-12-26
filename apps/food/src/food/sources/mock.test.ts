import assert from "node:assert/strict";
import { test } from "node:test";

import { parseScan } from "../barcode";
import { SourceUnavailable } from "../contract";
import {
	createMockSource,
	MOCK_BARCODES,
	MOCK_INCOMPLETE_BARCODE,
	MOCK_NOT_FOUND_BARCODE,
	MOCK_RECORDED_AT,
	MOCK_UNAVAILABLE_BARCODE,
} from "./mock";

const NO_VALUES = "8410500031015";
/** 140 kcal a serving on the box, 165 from its macros: counted fibre and rounded figures */
const MISMATCH = "0016000487727";

test("twenty real products, all with valid consumer barcodes", async () => {
	assert.equal(MOCK_BARCODES.length, 20);
	assert.equal(new Set(MOCK_BARCODES).size, MOCK_BARCODES.length);
	const s = createMockSource();
	for (const code of MOCK_BARCODES) {
		assert.deepEqual(parseScan(code), { ok: true, gtin: code }, code);
		const f = await s.product(code);
		assert.ok(f, code);
		assert.equal(f.id, `off:${code}`);
		assert.equal(f.barcode, code);
		assert.equal(f.source, "off");
		assert.equal(f.updatedAt, MOCK_RECORDED_AT);
		assert.ok(f.name.length > 0);
		const values = code !== MOCK_INCOMPLETE_BARCODE && code !== NO_VALUES;
		assert.equal(f.complete, values, code);
		assert.equal(
			f.energyCheck,
			values ? (code === MISMATCH ? "mismatch" : "ok") : "unknown",
			code,
		);
	}
});

test("the recorded products have the values of their labels", async () => {
	const s = createMockSource();
	const yogurt = await s.product("5201054016305");
	assert.equal(yogurt?.name, "Fage total 0% Greek yogurt");
	assert.equal(yogurt?.brand, "Fage");
	assert.deepEqual(
		[Math.round(yogurt?.per100.kcal ?? 0), yogurt?.per100.protein],
		[55, 10.3],
	);
	const pasta = await s.product("8076800195057");
	assert.deepEqual(
		[pasta?.brand, pasta?.per100.kcal, pasta?.per100.protein],
		["Barilla", 359, 13],
	);
	const cream = await s.product("5000169116432");
	assert.equal(cream?.basis, "100ml");
	assert.equal(cream?.per100.fat, 19.1);
	// a fraction of a gram, a fraction of a can, a slice
	const serving = async (code: string) =>
		(await s.product(code))?.servings.find((x) => x.id === "serving");
	assert.equal((await serving("5010029000023"))?.amount, 37.5);
	assert.deepEqual(await serving("5000157072931"), {
		id: "serving",
		label: "0.5 can (195 g)",
		amount: 195,
	});
	assert.equal((await serving("5010003000360"))?.amount, 29);
});

test("edge barcodes: incomplete, not found, unavailable", async () => {
	const s = createMockSource();
	const inc = await s.product(MOCK_INCOMPLETE_BARCODE);
	assert.equal(inc?.complete, false);
	assert.equal(inc?.energyCheck, "unknown");
	assert.deepEqual(parseScan(MOCK_NOT_FOUND_BARCODE), {
		ok: true,
		gtin: MOCK_NOT_FOUND_BARCODE,
	});
	assert.equal(await s.product(MOCK_NOT_FOUND_BARCODE), null);
	assert.deepEqual(parseScan(MOCK_UNAVAILABLE_BARCODE), {
		ok: true,
		gtin: MOCK_UNAVAILABLE_BARCODE,
	});
	await assert.rejects(s.product(MOCK_UNAVAILABLE_BARCODE), SourceUnavailable);
});

test("search: case and accent insensitive, every word, fixture order, limit", async () => {
	const s = createMockSource();
	assert.deepEqual(
		(await s.search("MULLER ríce", 10)).map((f) => f.barcode),
		["4025500183714"],
	);
	assert.deepEqual(
		(await s.search("hovis", 10)).map((f) => f.barcode),
		["5010003000360", "5010003063518"],
	);
	assert.equal((await s.search("activia", 10)).length, 2);
	assert.equal((await s.search("activia", 1)).length, 1);
	assert.deepEqual(await s.search("caviar", 10), []);
	assert.deepEqual(await s.search("  ", 10), []);
});

test("deterministic, and callers get copies", async () => {
	const a = createMockSource();
	const b = createMockSource();
	const x = await a.product("50184385");
	assert.deepEqual(x, await b.product("50184385"));
	if (x) x.per100.kcal = 1;
	assert.equal((await a.product("50184385"))?.per100.kcal, 260);
});
