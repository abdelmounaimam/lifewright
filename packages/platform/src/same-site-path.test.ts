// Run: pnpm test. Where sign-in sends the person: this site only, its path, query and hash.

import assert from "node:assert/strict";
import { test } from "node:test";

import { sameSitePath } from "./same-site-path.ts";

const O = "https://app.example";

test("a path on this site is kept, with its query and hash", () => {
	assert.equal(sameSitePath("/foods", O), "/foods");
	assert.equal(sameSitePath("/foods?q=oats#x", O), "/foods?q=oats#x");
	assert.equal(sameSitePath(`${O}/progress?days=30`, O), "/progress?days=30");
});

test("nothing, or anything leaving the site, goes home", () => {
	for (const r of [
		undefined,
		"",
		"//evil.example/x",
		"/\\evil.example/x",
		"https://evil.example/foods",
		"javascript:alert(1)",
		"http://app.example/foods", // another origin: the scheme differs
	])
		assert.equal(sameSitePath(r, O), "/", String(r));
});

test("a path that resolves to a leading // keeps a single slash (never another host)", () => {
	for (const r of [
		"/.//evil.example",
		"/.//evil.example/x",
		"/..//evil.example",
	]) {
		const out = sameSitePath(r, O);
		assert.ok(!out.startsWith("//"), `${r} -> ${out}`);
		assert.equal(new URL(out, O).origin, O, r);
	}
	assert.equal(
		sameSitePath("/.//evil.example/x?a=1", O),
		"/evil.example/x?a=1",
	);
});

test("the sign-in page's hash comes along when the redirect has none", () => {
	assert.equal(sameSitePath("/progress", O, "#weight"), "/progress#weight");
	assert.equal(
		sameSitePath("/progress#intake", O, "#weight"),
		"/progress#intake",
	);
	assert.equal(sameSitePath("/foods", O, "#"), "/foods");
	// leaving the site: home, without it
	assert.equal(sameSitePath("//evil.example", O, "#weight"), "/");
});
