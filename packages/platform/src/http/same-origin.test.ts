// Run: pnpm test. sign in and sign out from this site only.

import assert from "node:assert/strict";
import { test } from "node:test";

import { crossSiteRefusal, isSameOrigin } from "./same-origin.ts";

const BASE = "https://app.up.railway.app";
const req = (headers: Record<string, string>, method = "POST") =>
	new Request(`${BASE}/api/access`, {
		method,
		headers,
		body: method === "POST" ? '{"code":"x"}' : undefined,
	});
const JSON_TYPE = { "content-type": "application/json" };

test("a page of this site may sign in; another site may not, even with text/plain", () => {
	// a browser page of this site: fetch metadata, or the Origin
	assert.equal(
		crossSiteRefusal(req({ ...JSON_TYPE, "sec-fetch-site": "same-origin" }), {
			json: true,
		}),
		null,
	);
	assert.equal(
		crossSiteRefusal(req({ ...JSON_TYPE, origin: BASE }), { json: true }),
		null,
	);
	// another site: by its fetch metadata, or its Origin when the browser sends no metadata
	const others: Record<string, string>[] = [
		{ "sec-fetch-site": "cross-site", origin: "https://evil.example" },
		{ "sec-fetch-site": "same-site", origin: "https://other.up.railway.app" },
		{ origin: "https://evil.example" },
		{ origin: "null" },
	];
	for (const h of others) {
		const res = crossSiteRefusal(req({ ...JSON_TYPE, ...h }), { json: true });
		assert.equal(res?.status, 403, JSON.stringify(h));
		assert.equal(isSameOrigin(req(h)), false);
	}
	// the classic form attack: text/plain from another site, refused on both counts
	assert.equal(
		crossSiteRefusal(
			req({ "content-type": "text/plain", origin: "https://evil.example" }),
			{ json: true },
		)?.status,
		403,
	);
	// same site but not JSON: 415
	for (const type of ["text/plain", "application/x-www-form-urlencoded", ""])
		assert.equal(
			crossSiteRefusal(
				req({ "content-type": type, "sec-fetch-site": "same-origin" }),
				{ json: true },
			)?.status,
			415,
			type,
		);
	assert.equal(
		crossSiteRefusal(
			req({
				"content-type": "application/json; charset=utf-8",
				origin: BASE,
			}),
			{ json: true },
		),
		null,
	);
	// no page at all (curl, a test): no cross site request to fear
	assert.equal(crossSiteRefusal(req(JSON_TYPE), { json: true }), null);
	// sign out: same site only, no body
	assert.equal(
		crossSiteRefusal(req({ origin: "https://evil.example" }, "DELETE"), {
			json: false,
		})?.status,
		403,
	);
	assert.equal(
		crossSiteRefusal(req({ "sec-fetch-site": "same-origin" }, "DELETE"), {
			json: false,
		}),
		null,
	);
});

test("behind the proxy, an https page reaches Node as http: the host decides, not the scheme", () => {
	const behind = (origin: string) =>
		new Request("http://app.up.railway.app/api/access", {
			method: "POST",
			headers: { ...JSON_TYPE, origin },
			body: "{}",
		});
	assert.equal(isSameOrigin(behind(BASE)), true);
	assert.equal(isSameOrigin(behind("https://evil.example")), false);
	assert.equal(
		isSameOrigin(behind("https://app.up.railway.app.evil.example")),
		false,
	);
	assert.equal(isSameOrigin(behind("https://app.up.railway.app:8443")), false);
	assert.equal(isSameOrigin(behind("null")), false);
	assert.equal(isSameOrigin(behind("not a url")), false);
	// the shared plain refusal: text, never cached
	const res = crossSiteRefusal(behind("https://evil.example"), { json: true });
	assert.equal(res?.headers.get("content-type"), "text/plain; charset=utf-8");
	assert.equal(res?.headers.get("cache-control"), "private, no-store");
});
