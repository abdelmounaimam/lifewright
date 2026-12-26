import assert from "node:assert/strict";
import { test } from "node:test";

import { ATTRIBUTION, createProductSource, productSourceKind } from "./index";
import { createOutboundLimiter } from "./limiter";

test("FOOD_SOURCE picks Open Food Facts by default, the mock on request", () => {
	assert.equal(productSourceKind({}), "off");
	assert.equal(productSourceKind({ FOOD_SOURCE: "" }), "off");
	assert.equal(productSourceKind({ FOOD_SOURCE: " Mock " }), "mock");
	assert.equal(productSourceKind({ FOOD_SOURCE: "off" }), "off");
	assert.throws(
		() => productSourceKind({ FOOD_SOURCE: "usda" }),
		/FOOD_SOURCE/,
	);
});

test("the mock answers without the network", async () => {
	const s = createProductSource({ FOOD_SOURCE: "mock" });
	assert.equal((await s.product("50184385"))?.name, "Marmite");
});

test("off sends the generic User-Agent with the app version", async () => {
	let ua: string | null = null;
	const fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
		ua = new Headers(init?.headers).get("user-agent");
		return new Response(JSON.stringify({ status: 0 }), {
			headers: { "content-type": "application/json" },
		});
	}) as typeof globalThis.fetch;
	const s = createProductSource(
		{ FOOD_SOURCE: "off" },
		{ fetch, version: "2.0.1", limiter: createOutboundLimiter() },
	);
	assert.equal(await s.product("3000000000007"), null);
	assert.equal(ua, "Lifewright/2.0.1");
});

test("attribution lines", () => {
	assert.equal(ATTRIBUTION.off.text, "Food data: Open Food Facts (ODbL)");
	assert.match(ATTRIBUTION.off.url, /^https:\/\/world\.openfoodfacts\.org/);
	assert.equal(ATTRIBUTION.ciqual.version, "ciqual-2025");
	assert.equal(ATTRIBUTION.ciqual.license, "CC BY 4.0");
	assert.equal(ATTRIBUTION.ciqual.url, "https://zenodo.org/records/17550133");
});
