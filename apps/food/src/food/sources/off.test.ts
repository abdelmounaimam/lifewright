// Open Food Facts adapter against recorded responses (fixtures/*.json, recorded live on 26/12/2026).
// fetch is injected: these tests never touch the network.

import assert from "node:assert/strict";
import { test } from "node:test";

import { type Food, type Market, SourceUnavailable } from "../contract";
import { isImpossible } from "../engine/energy";
import marmite from "./fixtures/50184385.json" with { type: "json" };
import rice from "./fixtures/4025500183714.json" with { type: "json" };
import can from "./fixtures/5000112673876.json" with { type: "json" };
import custard from "./fixtures/5000354917462.json" with { type: "json" };
import pots from "./fixtures/8410500031015.json" with { type: "json" };
import notFound from "./fixtures/off-not-found-3000000000007.json" with { type: "json" };
import searchOatcakes from "./fixtures/off-search-oatcakes.json" with { type: "json" };
import { createOutboundLimiter, type OutboundLimiter } from "./limiter";
import {
	cleanQuery,
	createOffSource,
	MAX_BODY_BYTES,
	normaliseOffProduct,
	offBrand,
	countryFilter,
	offFields,
	type OffProduct,
	offImageUrl,
	offUserAgent,
	parseAmount,
	parseMultipack,
	parseRetryAfter,
	readCapped,
} from "./off";

const FRANCE: Market = { language: "fr", country: "FR" };
const NOW = new Date("2026-11-21T10:00:00.000Z");
const UA = offUserAgent("1.2.3");

type Call = { url: string; init?: RequestInit };

function fakeFetch(respond: (url: string) => Response | Promise<Response>) {
	const calls: Call[] = [];
	const fn = (async (input: string | URL | Request, init?: RequestInit) => {
		const url =
			typeof input === "string"
				? input
				: input instanceof URL
					? input.href
					: input.url;
		calls.push({ url, init });
		return respond(url);
	}) as typeof fetch;
	return { fn, calls };
}

const json = (
	body: unknown,
	status = 200,
	headers: Record<string, string> = {},
) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json; charset=utf-8", ...headers },
	});

function source(
	respond: (url: string) => Response | Promise<Response>,
	limiter: OutboundLimiter = createOutboundLimiter(),
) {
	const f = fakeFetch(respond);
	const s = createOffSource({
		fetch: f.fn,
		userAgent: UA,
		limiter,
		now: () => NOW,
		timeoutMs: 50,
	});
	return { s, calls: f.calls };
}

async function unavailable(p: Promise<unknown>): Promise<SourceUnavailable> {
	try {
		await p;
	} catch (e) {
		assert.ok(
			e instanceof SourceUnavailable,
			`expected SourceUnavailable, got ${String(e)}`,
		);
		return e;
	}
	assert.fail("expected SourceUnavailable");
}

const product = (p: OffProduct, market?: Market) =>
	normaliseOffProduct(p, "3000000000021", NOW.toISOString(), market);

// ---------------------------------------------------------------------------------------------
// product()
// ---------------------------------------------------------------------------------------------

test("product: Marmite from the recorded response", async () => {
	const { s, calls } = source(() => json(marmite));
	const f = (await s.product("50184385")) as Food;
	assert.equal(calls.length, 1);
	assert.equal(
		calls[0].url,
		`https://world.openfoodfacts.org/api/v2/product/50184385.json?fields=${offFields()}`,
	);
	const headers = new Headers(calls[0].init?.headers);
	assert.equal(headers.get("user-agent"), "Lifewright/1.2.3");
	assert.ok(calls[0].init?.signal, "a timeout signal is passed");

	assert.equal(f.id, "off:50184385");
	assert.equal(f.source, "off");
	assert.equal(f.name, "Marmite");
	assert.equal(f.brand, "Marmite");
	assert.equal(f.barcode, "50184385");
	assert.equal(f.basis, "100g");
	assert.deepEqual(f.per100, {
		kcal: 260,
		protein: 34,
		carbs: 30,
		fat: 0.5,
		fiber: 0,
		sugars: 1.2,
		satFat: 0.1,
		salt: 9.75,
	});
	assert.equal(f.complete, true);
	assert.equal(f.energyCheck, "ok");
	assert.equal(f.state, null);
	assert.equal(f.updatedAt, NOW.toISOString());
	assert.match(f.imageUrl ?? "", /^https:\/\/images\.openfoodfacts\.org\//);
	// the label's portion, and a 125 g jar, which is under the single portion bound
	assert.deepEqual(f.servings, [
		{ id: "serving", label: "1 portion (8 g)", amount: 8 },
		{ id: "pack", label: "1 pack (125 g)", amount: 125 },
	]);
	assert.equal(f.defaultServingId, "serving");
});

test("product: a drink in ml gets the 100ml basis and its can as the label serving", async () => {
	const { s } = source(() => json(can));
	const f = (await s.product("5000112673876")) as Food;
	assert.equal(f.basis, "100ml");
	assert.equal(f.per100.kcal, 18);
	// serving 330 ml equals the pack: one entry only
	assert.deepEqual(f.servings, [
		{ id: "serving", label: "1 Can (330ml)", amount: 330 },
	]);
	assert.equal(f.defaultServingId, "serving");
});

test("product: a single portion pot is not repeated as a pack", async () => {
	const { s } = source(() => json(rice));
	const f = (await s.product("4025500183714")) as Food;
	assert.deepEqual(f.servings, [
		{ id: "serving", label: "1 serving (180 g)", amount: 180 },
	]);
	assert.equal(f.brand, "Müller");
});

test("product: a multipack offers one unit", async () => {
	const { s } = source(() => json(pots));
	const f = (await s.product("8410500031015")) as Food;
	assert.deepEqual(f.servings, [
		{ id: "unit", label: "1 unit (115 g)", amount: 115 },
	]);
});

test("product: only prepared values (made up with milk) means incomplete, never those figures", async () => {
	const { s } = source(() => json(custard));
	const f = (await s.product("5000354917462")) as Food;
	assert.equal(f.name, "Bird's Custard Powder");
	assert.equal(f.complete, false);
	assert.equal(f.energyCheck, "unknown");
	assert.equal(f.per100.kcal, 0);
	assert.equal(f.per100.fiber, null, "unknown extras stay null");
	assert.equal(f.per100.salt, null);
});

test("product: not found as HTTP 404 or as status 0", async () => {
	const a = source(() => json(notFound, 404));
	assert.equal(await a.s.product("3000000000007"), null);
	const b = source(() => json(notFound, 200));
	assert.equal(await b.s.product("3000000000007"), null);
});

test("product: a gtin that is not digits is never sent", async () => {
	const { s, calls } = source(() => json(marmite));
	assert.equal(await s.product("../../admin"), null);
	assert.equal(calls.length, 0);
});

test("product: an HTML page is unavailable, not a product", async () => {
	const html =
		"<!doctype html><html><body>Temporarily unavailable</body></html>";
	const a = source(
		() =>
			new Response(html, {
				status: 200,
				headers: { "content-type": "text/html" },
			}),
	);
	await unavailable(a.s.product("50184385"));
	// HTML even when the header claims JSON
	const b = source(
		() =>
			new Response(html, {
				status: 200,
				headers: { "content-type": "application/json" },
			}),
	);
	await unavailable(b.s.product("50184385"));
});

test("product: 429 and 5xx are unavailable with Retry-After", async () => {
	const a = source(
		() =>
			new Response("slow down", {
				status: 429,
				headers: { "retry-after": "42" },
			}),
	);
	assert.equal(
		(await unavailable(a.s.product("50184385"))).retryAfterSeconds,
		42,
	);
	const b = source(
		() =>
			new Response("", {
				status: 503,
				headers: { "retry-after": "Sat, 21 Nov 2026 10:02:00 GMT" },
			}),
	);
	assert.equal(
		(await unavailable(b.s.product("50184385"))).retryAfterSeconds,
		120,
	);
	const c = source(() => new Response("", { status: 500 }));
	assert.equal(
		(await unavailable(c.s.product("50184385"))).retryAfterSeconds,
		null,
	);
});

test("product: after a 429, no call of that kind until Retry-After has passed", async () => {
	let t = 0;
	const limiter = createOutboundLimiter({}, () => t);
	let status = 429;
	const { s, calls } = source(
		(url) =>
			url.includes("/search")
				? json(searchOatcakes)
				: status === 429
					? new Response("slow down", {
							status: 429,
							headers: { "retry-after": "42" },
						})
					: json(marmite),
		limiter,
	);
	await unavailable(s.product("50184385"));
	assert.equal(calls.length, 1);
	status = 200;
	t += 10_000;
	const e = await unavailable(s.product("50184385"));
	assert.equal(e.retryAfterSeconds, 32);
	assert.equal(calls.length, 1, "blocked: Open Food Facts is not called");
	// the other kind is not blocked
	assert.equal(limiter.retryAfterSeconds("search"), 0);
	assert.ok((await s.search("oatcakes", 5)).length > 0);
	assert.equal(calls.length, 2);
	t += 32_000;
	assert.notEqual(await s.product("50184385"), null);
	assert.equal(calls.length, 3);
});

test("product: a 429 without Retry-After still waits a minute", async () => {
	const t = 0;
	const limiter = createOutboundLimiter({}, () => t);
	const { s, calls } = source(() => new Response("", { status: 429 }), limiter);
	await unavailable(s.product("50184385"));
	const e = await unavailable(s.product("50184385"));
	assert.equal(e.retryAfterSeconds, 60);
	assert.equal(calls.length, 1);
});

test("product: a body over 2 MB is not read", async () => {
	let pulled = 0;
	let cancelled = false;
	const chunk = new Uint8Array(256 * 1024).fill(32);
	const endless = () =>
		new Response(
			new ReadableStream<Uint8Array>({
				pull(c) {
					pulled += chunk.byteLength;
					c.enqueue(chunk);
				},
				cancel() {
					cancelled = true;
				},
			}),
			{ headers: { "content-type": "application/json" } },
		);
	const a = source(endless);
	const e = await unavailable(a.s.product("50184385"));
	assert.match(e.message, /too much data/);
	assert.ok(cancelled);
	assert.ok(pulled <= MAX_BODY_BYTES + 2 * chunk.byteLength, String(pulled));

	const declared = source(
		() =>
			new Response("{}", {
				headers: {
					"content-type": "application/json",
					"content-length": String(MAX_BODY_BYTES + 1),
				},
			}),
	);
	await unavailable(declared.s.product("50184385"));
});

test("readCapped: whole text under the cap, multi byte characters intact", async () => {
	const text = JSON.stringify({ name: "Crème brûlée à l'érable" });
	assert.equal(await readCapped(new Response(text)), text);
	assert.equal(await readCapped(new Response("abcdef"), 5), null);
	assert.equal(await readCapped(new Response("abcde"), 5), "abcde");
});

test("product: network error and timeout are unavailable", async () => {
	const a = source(() => Promise.reject(new TypeError("fetch failed")));
	await unavailable(a.s.product("50184385"));
	const f = fakeFetch(() => json(marmite));
	const slow = (async (_input: string | URL | Request, init?: RequestInit) =>
		new Promise<Response>((_resolve, reject) => {
			init?.signal?.addEventListener("abort", () =>
				reject(init.signal?.reason),
			);
		})) as typeof fetch;
	const s = createOffSource({
		fetch: slow,
		userAgent: UA,
		limiter: createOutboundLimiter(),
		timeoutMs: 20,
	});
	const e = await unavailable(s.product("50184385"));
	assert.match(e.message, /in time/);
	assert.equal(f.calls.length, 0);
});

test("product: unreadable JSON is unavailable", async () => {
	const { s } = source(
		() =>
			new Response("{not json", {
				headers: { "content-type": "application/json" },
			}),
	);
	await unavailable(s.product("50184385"));
});

test("product: a full limiter refuses before calling Open Food Facts", async () => {
	let t = 0;
	const limiter = createOutboundLimiter({ product: 2 }, () => t);
	const { s, calls } = source(() => json(marmite), limiter);
	await s.product("50184385");
	t += 10_000;
	await s.product("50184385");
	const e = await unavailable(s.product("50184385"));
	assert.equal(e.retryAfterSeconds, 50);
	assert.equal(calls.length, 2);
});

// ---------------------------------------------------------------------------------------------
// Normalisation details
// ---------------------------------------------------------------------------------------------

test("names: their language first, then the main one, then generic, then a fallback; brands as a list or a string", () => {
	const both = { product_name_fr: "  Yaourt  nature ", product_name: "Yogurt" };
	assert.equal(product(both, FRANCE).name, "Yaourt nature");
	assert.equal(product(both).name, "Yogurt");
	assert.equal(
		product(
			{ product_name_de: "Joghurt", product_name: "Yogurt" },
			{ language: "de", country: "AT" },
		).name,
		"Joghurt",
	);
	assert.equal(
		product({ product_name_fr: "", product_name: "Yogurt" }, FRANCE).name,
		"Yogurt",
	);
	assert.equal(
		product({ generic_name_fr: "Fromage frais" }, FRANCE).name,
		"Fromage frais",
	);
	assert.equal(product({}).name, "Unnamed product");
	assert.equal(product({ brands: "Barilla, Voiello" }).brand, "Barilla");
	assert.equal(product({ brands: ["", " Simply M&S "] }).brand, "Simply M&S");
	assert.equal(product({ brands: "" }).brand, null);
	assert.equal(
		product({ product_name: "a\u0000b​c" }).name,
		"a b c",
		"control characters removed",
	);
	assert.equal(product({ product_name: "x".repeat(500) }).name.length, 200);
});

test("energy: kJ only (energy-kj or energy, always kJ) becomes kcal", () => {
	const a = product({
		nutriments: {
			"energy-kj_100g": 1000,
			proteins_100g: 10,
			carbohydrates_100g: 30,
			fat_100g: 7,
		},
	});
	assert.equal(Math.round(a.per100.kcal * 10) / 10, 239);
	assert.equal(a.complete, true);
	const b = product({
		nutriments: {
			energy_100g: 2252,
			proteins_100g: 6.3,
			carbohydrates_100g: 57.5,
			fat_100g: 30.9,
		},
	});
	assert.equal(Math.round(b.per100.kcal), 538);
	assert.equal(b.energyCheck, "ok");
});

test("energy: kJ typed in the kcal field is divided back (engine rule)", () => {
	const f = product({
		nutriments: {
			"energy-kcal_100g": 2252,
			proteins_100g: 6.3,
			carbohydrates_100g: 57.5,
			fat_100g: 30.9,
		},
	});
	assert.equal(Math.round(f.per100.kcal), 538);
	assert.equal(f.energyCheck, "ok");
});

test("energy: a label far from the macros is a mismatch; estimated kcal is unknown", () => {
	const off = product({
		nutriments: {
			"energy-kcal_100g": 300,
			proteins_100g: 10,
			carbohydrates_100g: 10,
			fat_100g: 5,
		},
	});
	assert.equal(off.energyCheck, "mismatch");
	assert.equal(off.per100.kcal, 300, "the label value is kept");
	const est = product({
		nutriments: { proteins_100g: 10, carbohydrates_100g: 10, fat_100g: 5 },
	});
	assert.equal(est.per100.kcal, 125);
	assert.equal(est.complete, true);
	assert.equal(est.energyCheck, "unknown");
});

test("nutrients: values that cannot be typed by hand are not taken from outside either", () => {
	const of = (kcal: number, protein: number, carbs: number, fat: number) =>
		product({
			nutriments: {
				"energy-kcal_100g": kcal,
				proteins_100g: protein,
				carbohydrates_100g: carbs,
				fat_100g: fat,
			},
		});
	for (const p of [
		of(2000, 10, 20, 5),
		of(500, 40, 60, 30),
		of(480, 0, 120, 0),
	]) {
		assert.equal(p.complete, false);
		assert.equal(isImpossible(p.per100), true);
	}
	assert.equal(of(2000, 10, 20, 5).per100.kcal, 2000, "kept, to be shown");
	assert.equal(of(900, 0, 0, 100).complete, true);
});

test("nutrients: a missing macro is incomplete; extras stay null, never 0", () => {
	const f = product({
		nutriments: { "energy-kcal_100g": 50, carbohydrates_100g: 10, fat_100g: 1 },
	});
	assert.equal(f.complete, false);
	assert.equal(f.energyCheck, "unknown");
	assert.equal(f.per100.protein, 0);
	assert.deepEqual(
		[f.per100.fiber, f.per100.sugars, f.per100.satFat, f.per100.salt],
		[null, null, null, null],
	);
	const g = product({
		nutriments: {
			"energy-kcal_100g": "50",
			proteins_100g: "x",
			carbohydrates_100g: -1,
			fat_100g: 1,
		},
	});
	assert.equal(g.complete, false, "bad and negative values are unknown");
});

test("nutrients: per serving only values are brought back to 100", () => {
	const f = product({
		serving_quantity: 40,
		serving_size: "40 g",
		nutriments: {
			"energy-kcal_serving": 160,
			proteins_serving: 8,
			carbohydrates_serving: 20,
			fat_serving: 4.4,
		},
	});
	assert.deepEqual(
		[f.per100.kcal, f.per100.protein, f.per100.carbs, f.per100.fat].map(
			(v) => Math.round(v * 1000) / 1000,
		),
		[400, 20, 50, 11],
	);
	assert.equal(f.complete, true);
});

test("basis: ml from product_quantity_unit or from the quantity text", () => {
	assert.equal(
		product({ product_quantity: 200, product_quantity_unit: "ml" }).basis,
		"100ml",
	);
	assert.equal(product({ quantity: "33 cl" }).basis, "100ml");
	assert.equal(product({ quantity: "1 L" }).basis, "100ml");
	assert.equal(product({ quantity: "6 x 1l" }).basis, "100ml");
	assert.equal(product({ quantity: "1,5 kg" }).basis, "100g");
	assert.equal(product({}).basis, "100g");
});

test("servings: label serving, pack under 500, labels", () => {
	const f = product({
		serving_quantity: "61.6",
		serving_size: "61.6 g",
		product_quantity: 370,
		product_quantity_unit: "g",
	});
	assert.deepEqual(f.servings, [
		{ id: "serving", label: "1 serving (61.6 g)", amount: 61.6 },
		{ id: "pack", label: "1 pack (370 g)", amount: 370 },
	]);
	assert.equal(f.defaultServingId, "serving");
	assert.deepEqual(
		product({ serving_quantity: 25, serving_size: "2 biscuits" }).servings,
		[{ id: "serving", label: "2 biscuits (25 g)", amount: 25 }],
	);
	assert.deepEqual(
		product({ quantity: "1 kg", product_quantity: 1000 }).servings,
		[],
		"a 1 kg tub is not a portion",
	);
	assert.deepEqual(product({ quantity: "125 g" }).servings, [
		{ id: "pack", label: "1 pack (125 g)", amount: 125 },
	]);
	assert.deepEqual(
		product({ serving_quantity: 0, serving_size: "" }).servings,
		[],
	);
});

test("amount parsers", () => {
	assert.deepEqual(parseAmount("1,5 kg"), { amount: 1500, unit: "g" });
	assert.deepEqual(parseAmount("33 cl"), { amount: 330, unit: "ml" });
	assert.deepEqual(parseAmount("375 grs"), { amount: 375, unit: "g" });
	assert.equal(parseAmount("6 pièces"), null);
	assert.equal(parseAmount("12 gaufres"), null, "a unit must end the word");
	assert.deepEqual(parseMultipack("500 g (4 x 125 g)"), {
		count: 4,
		amount: 125,
		unit: "g",
	});
	assert.deepEqual(parseMultipack("2 * 140g"), {
		count: 2,
		amount: 140,
		unit: "g",
	});
	assert.equal(parseMultipack("1 x 500 g"), null);
});

test("Retry-After parser", () => {
	assert.equal(parseRetryAfter("30", NOW), 30);
	assert.equal(parseRetryAfter("Sat, 21 Nov 2026 10:00:30 GMT", NOW), 30);
	assert.equal(parseRetryAfter("soon", NOW), null);
	assert.equal(parseRetryAfter(null, NOW), null);
});

// ---------------------------------------------------------------------------------------------
// search()
// ---------------------------------------------------------------------------------------------

test("search: the shops of their country, page size, fields, and hits mapped like products", async () => {
	const { s, calls } = source(() => json(searchOatcakes));
	const foods = await s.search("oatcakes", 5, FRANCE);
	const url = new URL(calls[0].url);
	assert.equal(
		url.origin + url.pathname,
		"https://search.openfoodfacts.org/search",
	);
	assert.equal(url.searchParams.get("q"), 'oatcakes countries:"en:france"');
	assert.equal(url.searchParams.get("langs"), "fr");
	assert.equal(url.searchParams.get("page_size"), "5");
	assert.equal(url.searchParams.get("fields"), offFields(FRANCE));
	assert.equal(foods.length, 5);
	assert.deepEqual(
		foods.map((f) => [f.id, f.name, f.brand, f.complete]),
		[
			["off:00303705", "Oatcakes", "Simply M&S", true],
			["off:23220072", "Oatcakes", "nairn", false],
			["off:5010589562801", "Oatcakes", "north-staffs", true],
			["off:5054070234136", "Oatcakes", "Asda", true],
			["off:5014241001301", "Oatcakes", null, true],
		],
	);
	assert.deepEqual(
		foods.map((f) => f.servings.map((x) => x.label)),
		[
			["1 serving (12.5 g)", "1 pack (300 g)"],
			[],
			["1 serving (67 g)"],
			["1 pack (250 g)"],
			["1 pack (200 g)"],
		],
	);
});

test("a brand without the language a search hit puts before it", () => {
	assert.equal(
		offBrand({ brands: ["xx:Simply M&S", "xx:Other"] }),
		"Simply M&S",
	);
	assert.equal(offBrand({ brands: "Arla, Other" }), "Arla");
	assert.equal(offBrand({ brands: ["xx:"] }), null);
});

test("search: another country, or none", async () => {
	const { s, calls } = source(() => json({ hits: [] }));
	await s.search("oatcakes", 5, { language: "en", country: "GB" });
	await s.search("oatcakes", 5);
	const [there, anywhere] = calls.map((c) => new URL(c.url).searchParams);
	assert.equal(there?.get("q"), 'oatcakes countries:"en:united-kingdom"');
	assert.equal(there?.get("langs"), "en");
	assert.match(there?.get("fields") ?? "", /product_name_en/);
	assert.equal(anywhere?.get("q"), "oatcakes");
	assert.equal(countryFilter("CI"), 'countries:"en:cote-d-ivoire"');
	assert.equal(countryFilter('X"'), "");
});

test("search: the countries Open Food Facts spells its own way", () => {
	const spelled = {
		TR: "turkey",
		HK: "hong-kong",
		MO: "macau",
		CZ: "czech-republic",
		CD: "democratic-republic-of-the-congo",
		CG: "republic-of-the-congo",
		BA: "bosnia-and-herzegovina",
		TT: "trinidad-and-tobago",
		MM: "myanmar",
		SZ: "swaziland",
		LC: "saint-lucia",
		// the runtime's own name is the right one
		CI: "cote-d-ivoire",
		CV: "cape-verde",
		MK: "north-macedonia",
		US: "united-states",
	};
	for (const [code, name] of Object.entries(spelled))
		assert.equal(countryFilter(code), `countries:"en:${name}"`, code);
});

test("search: nothing in the shops of their country, one more try everywhere", async () => {
	const { s, calls } = source((url) =>
		json(url.includes("countries") ? { hits: [] } : searchOatcakes),
	);
	assert.equal((await s.search("oatcakes", 5, FRANCE)).length, 5);
	assert.deepEqual(
		calls.map((c) => new URL(c.url).searchParams.get("q")),
		['oatcakes countries:"en:france"', "oatcakes"],
	);
	// nothing anywhere: two calls, never a third
	const none = source(() => json({ hits: [] }));
	assert.deepEqual(await none.s.search("zzz", 5, FRANCE), []);
	assert.equal(none.calls.length, 2);
	// found at home: one call
	const home = source(() => json(searchOatcakes));
	await home.s.search("oatcakes", 5, FRANCE);
	assert.equal(home.calls.length, 1);
});

test("search: a filter the search does not know costs the country, not the answer", async () => {
	const { s, calls } = source((url: string) =>
		url.includes("countries")
			? json({ errors: [{ title: "QueryCheckError" }] }, 400)
			: json(searchOatcakes),
	);
	assert.equal((await s.search("oatcakes", 5, FRANCE)).length, 5);
	assert.deepEqual(
		calls.map((c) => new URL(c.url).searchParams.get("q")),
		['oatcakes countries:"en:france"', "oatcakes"],
	);
	const refused = source(() => json({}, 400));
	await assert.rejects(
		refused.s.search("oatcakes", 5, FRANCE),
		SourceUnavailable,
	);
});

test("search: drops hits without a name, bad or in-store codes, duplicates", async () => {
	const nut = {
		"energy-kcal_100g": 50,
		proteins_100g: 1,
		carbohydrates_100g: 10,
		fat_100g: 0.5,
	};
	const hits = [
		{ code: "50184385", product_name: "Marmite", nutriments: nut },
		{ code: "50184385", product_name: "Marmite again", nutriments: nut },
		{ code: "5000295141612", product_name: "  " },
		{ code: "5013665115718", product_name: "Bad check digit" },
		{ code: "2001234567894", product_name: "Weighed at the butcher" },
		{ code: "12345678901234567", product_name: "Too long" },
		{ code: 5000112673876, product_name: "Code as a number" },
		{ code: "5000112673876", product_name: "Dr Pepper", quantity: "33 cl" },
	];
	const { s } = source(() => json({ hits, count: hits.length }));
	const foods = await s.search("x y", 10);
	assert.deepEqual(
		foods.map((f) => f.name),
		["Marmite", "Dr Pepper"],
	);
	assert.equal(foods[1].basis, "100ml");
});

test("search: query syntax is neutralised, short queries never leave", async () => {
	assert.equal(
		cleanQuery('brands:"x" OR (marmite)* -lait'),
		"brands x marmite lait",
	);
	assert.equal(cleanQuery("crème légère 15%"), "crème légère 15%");
	assert.equal(cleanQuery("dr-pepper"), "dr pepper");
	const { s, calls } = source(() => json({ hits: [] }));
	assert.deepEqual(await s.search(" ", 10), []);
	assert.deepEqual(await s.search("*", 10), []);
	assert.equal(calls.length, 0);
	await s.search("lait", 500);
	assert.equal(new URL(calls[0].url).searchParams.get("page_size"), "50");
});

test("search: errors and the search limiter", async () => {
	const a = source(
		() =>
			new Response("<html>Temporarily unavailable</html>", {
				headers: { "content-type": "text/html" },
			}),
	);
	await unavailable(a.s.search("oatcakes", 5));
	const limiter = createOutboundLimiter({ search: 1 }, () => 0);
	const b = source(() => json(searchOatcakes), limiter);
	await b.s.search("oatcakes", 5);
	const e = await unavailable(b.s.search("oatcakes", 5));
	assert.equal(e.retryAfterSeconds, 60);
	assert.equal(b.calls.length, 1);
	const c = source(() => json({ unexpected: true }));
	assert.deepEqual(await c.s.search("oatcakes", 5), []);
});

test("image URLs: only https on an Open Food Facts image host", () => {
	const ok = [
		"https://images.openfoodfacts.org/images/products/501/84385/front_fr.200.jpg",
		"https://static.openfoodfacts.org/images/misc/x.png",
	];
	for (const u of ok) assert.equal(offImageUrl(u), u);
	for (const u of [
		"https://tracker.example.com/pixel.gif",
		"https://images.openfoodfacts.org.evil.com/a.jpg",
		"https://user@images.openfoodfacts.org/a.jpg",
		"https://images.openfoodfacts.org:8443/a.jpg",
		"http://images.openfoodfacts.org/a.jpg",
		"javascript:alert(1)",
		"not a url",
	])
		assert.equal(offImageUrl(u), null, u);
	assert.equal(offImageUrl(null), null);
	const f = normaliseOffProduct(
		{
			...(marmite.product as OffProduct),
			image_front_small_url: "https://tracker.example.com/p.jpg",
		},
		"50184385",
		NOW.toISOString(),
	);
	assert.equal(f.imageUrl, null);
});

test("nutrition_data_per wins over the pack unit (ice cream sold in ml, labelled per 100 g)", () => {
	const iceCream: OffProduct = {
		code: "3000000000021",
		product_name: "Glace vanille",
		quantity: "900 ml",
		product_quantity: 900,
		product_quantity_unit: "ml",
		nutrition_data_per: "100g",
		serving_size: "1 boule (50 g)",
		serving_quantity: 50,
		nutriments: {
			"energy-kcal_100g": 220,
			proteins_100g: 3.5,
			carbohydrates_100g: 26,
			fat_100g: 11,
		},
	};
	const f = product(iceCream);
	assert.equal(f.basis, "100g");
	assert.equal(f.per100.kcal, 220);
	// said per 100 ml: 100ml, even with a pack in g
	assert.equal(
		product({
			...iceCream,
			product_quantity_unit: "g",
			nutrition_data_per: "100 ml",
		}).basis,
		"100ml",
	);
	// per serving or absent: the pack's unit decides, as before
	assert.equal(
		product({ ...iceCream, nutrition_data_per: "serving" }).basis,
		"100ml",
	);
	assert.equal(
		product({ ...iceCream, nutrition_data_per: undefined }).basis,
		"100ml",
	);
});
