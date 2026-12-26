// Run: pnpm test. The security headers of an app's policy: frames from nowhere unless the app names
// the players it embeds.

import assert from "node:assert/strict";
import { test } from "node:test";

import { contentSecurityPolicy, securityHeaders } from "./security-headers";

const directive = (csp: string, name: string) =>
	csp
		.split("; ")
		.find((d) => d.startsWith(`${name} `))
		?.slice(name.length + 1);

test("frame-src is 'none' unless the policy names hosts", () => {
	assert.equal(
		directive(contentSecurityPolicy({ dev: false }), "frame-src"),
		"'none'",
	);
	const youtube = "https://www.youtube-nocookie.com https://www.youtube.com";
	assert.equal(
		directive(
			contentSecurityPolicy({ dev: false, frameSrc: youtube }, "abc"),
			"frame-src",
		),
		youtube,
	);
});

test("images, scripts and the camera follow the policy", () => {
	const csp = contentSecurityPolicy(
		{ dev: false, imgSrc: "https://i.ytimg.com" },
		"n0nce",
	);
	assert.equal(
		directive(csp, "img-src"),
		"'self' data: blob: https://i.ytimg.com",
	);
	assert.equal(directive(csp, "script-src"), "'self' 'nonce-n0nce'");
	const headers = securityHeaders({ dev: false, camera: true });
	assert.equal(
		headers["permissions-policy"],
		"camera=(self), microphone=(), geolocation=()",
	);
	assert.ok(headers["strict-transport-security"]);
	assert.equal(
		securityHeaders({ dev: true })["strict-transport-security"],
		undefined,
	);
});
