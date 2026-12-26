#!/usr/bin/env node
// End to end check of Google sign-in on the production build of one app, against the fake OpenID
// provider of the package (src/google/fake-provider.ts): real browser (Playwright), real server, real
// HTTP. Never against Google: no real credential is used or needed.
//
//   pnpm --filter food build
//   node packages/platform/scripts/google-e2e.mjs --app apps/food --tmp ~/.cache/google-e2e \
//     [--port 3141] [--shots <folder>] [--signin /signin] [--page /settings] [--env NAME=value]...
//
// --app is the app's folder. --page is a page that needs a session, --signin the page that asks for it
// (the app's signInPath; "/" for an app whose gate is on every page). --env sets a variable the app
// needs to start (repeat it for several). --tmp holds the app's throwaway database: a folder on disk,
// since /tmp is often in memory. The connector is checked when the app's module.json says it has one.
//
// The fake provider listens on a local port, the app's built server on --port, with throwaway values and
// GOOGLE_ISSUER pointing at the fake. Then:
//   1. the sign-in page shows "Continue with Google"; an invited account lands back on --page, signed in
//      as its label;
//   2. an account that is not invited comes back to the sign-in page with the "not on the guest list"
//      message, and no session;
//   3. (an app with a connector) the connector's authorization page: Google, back to the same authorize
//      request, "Allow, as me", a code that the token endpoint exchanges;
//   4. the server log holds no code and no token.
// --shots saves the sign-in page (phone and desktop, light and dark), the refusal and the connector page.
// Exit code 1 when a check fails.

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { parseArgs } from "node:util";

import { chromium } from "playwright";

import { startFakeProvider } from "../src/google/fake-provider.ts";

const { values: args } = parseArgs({
	options: {
		app: { type: "string" },
		port: { type: "string", default: "3141" },
		tmp: { type: "string" },
		shots: { type: "string" },
		signin: { type: "string", default: "/signin" },
		page: { type: "string", default: "/settings" },
		env: { type: "string", multiple: true, default: [] },
	},
});
function stop(message) {
	console.error(message);
	process.exit(2);
}
if (!args.app || !args.tmp)
	stop(
		"usage: google-e2e.mjs --app <folder of the app> --tmp <folder> [--port 3141] [--shots <folder>] [--signin /signin] [--page /settings] [--env NAME=value]...",
	);

const APP_DIR = path.resolve(args.app);
const app = path.basename(APP_DIR);
if (!existsSync(path.join(APP_DIR, ".output/server/index.mjs")))
	stop(`${args.app} has no production build (.output/server/index.mjs)`);
/** An app with an MCP connector has an OAuth authorization page. */
const moduleFile = path.join(APP_DIR, "module.json");
const hasConnector =
	existsSync(moduleFile) &&
	JSON.parse(readFileSync(moduleFile, "utf8")).app?.connector === true;
/** --env NAME=value, as an object. */
const extraEnv = Object.fromEntries(
	args.env.map((pair) => {
		const i = pair.indexOf("=");
		if (i < 1) stop(`--env ${pair}: expected NAME=value`);
		return [pair.slice(0, i), pair.slice(i + 1)];
	}),
);
const PORT = Number(args.port);
const BASE = `http://127.0.0.1:${PORT}`;
const CLIENT = {
	clientId: "e2e-client.apps.example",
	clientSecret: "e2e-throwaway-secret",
};
const CODES = {
	me: "e2e-me-code-0123456789",
	other: "e2e-other-code-0123456789",
};
const INVITED = "Me@Example.com";
const VIEWPORTS = {
	phone: { width: 390, height: 844 },
	desktop: { width: 1280, height: 800 },
};
const CONNECTOR_BACK = `http://127.0.0.1:${PORT + 2}`;

let failures = 0;
function check(ok, what) {
	console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
	if (!ok) failures++;
	return ok;
}

async function waitHealthy(child) {
	for (let i = 0; i < 120; i++) {
		if (child.exitCode !== null) return false;
		try {
			const res = await fetch(`${BASE}/api/health`);
			if (res.ok) return true;
		} catch {}
		await new Promise((r) => setTimeout(r, 250));
	}
	return false;
}

function startServer(fake, data) {
	const env = { ...process.env };
	// nothing of the person's own setup: neither their database, nor their address, nor a paid key
	delete env.DATABASE_URL;
	delete env.PUBLIC_URL;
	delete env.RAILWAY_PUBLIC_DOMAIN;
	delete env.ANTHROPIC_API_KEY;
	delete env.ANTHROPIC_API_KEY_FILE;
	Object.assign(env, {
		PORT: String(PORT),
		HOST: "127.0.0.1",
		DATA_DIR: data,
		ACCESS_CODES: `me:${CODES.me},other:${CODES.other}`,
		SESSION_SECRET: "e2e-throwaway-session-secret-0123456789",
		GOOGLE_CLIENT_ID: CLIENT.clientId,
		GOOGLE_CLIENT_SECRET: CLIENT.clientSecret,
		GOOGLE_ACCOUNTS: `me:${INVITED},sam:sam@example.com`,
		GOOGLE_ISSUER: fake.issuer,
		APP_TZ: "UTC",
		TZ: "UTC",
		...extraEnv,
	});
	const child = spawn("node", [".output/server/index.mjs"], {
		cwd: APP_DIR,
		env,
		stdio: ["ignore", "pipe", "pipe"],
	});
	const log = [];
	child.stdout.on("data", (d) => log.push(String(d)));
	child.stderr.on("data", (d) => log.push(String(d)));
	return { child, log };
}

/** Whether the element shows within 10 s (isVisible alone does not wait). */
const visible = (locator) =>
	locator
		.waitFor({ state: "visible", timeout: 10_000 })
		.then(() => true)
		.catch(() => false);

/** What the browser's session says: GET /api/access from the page. */
const whoAmI = (page) =>
	page.evaluate(async () => (await fetch("/api/access")).json());

async function shot(page, name) {
	if (!args.shots) return;
	await page.screenshot({
		path: path.join(args.shots, `${name}.png`),
		fullPage: true,
		animations: "disabled",
	});
}

async function connectorFlow(browser, fake) {
	// the connector's return address: a listener of this script (127.0.0.1, any port, is on the allow list)
	let landed = null;
	const listener = http.createServer((req, res) => {
		landed = new URL(req.url ?? "/", CONNECTOR_BACK).href;
		res.end("connector");
	});
	await new Promise((r) => listener.listen(PORT + 2, "127.0.0.1", r));
	try {
		await authorizeWithGoogle(browser, fake, () => landed);
	} finally {
		listener.closeAllConnections();
		await new Promise((r) => listener.close(r));
	}
}

async function authorizeWithGoogle(browser, fake, landedAt) {
	const redirect = `${CONNECTOR_BACK}/cb`;
	const reg = await (
		await fetch(`${BASE}/oauth/register`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				client_name: "e2e",
				redirect_uris: [redirect],
				token_endpoint_auth_method: "none",
			}),
		})
	).json();
	const verifier = crypto.randomBytes(32).toString("base64url");
	const authorize = `${BASE}/oauth/authorize?${new URLSearchParams({
		response_type: "code",
		client_id: reg.client_id,
		redirect_uri: redirect,
		state: "e2e",
		code_challenge: crypto
			.createHash("sha256")
			.update(verifier)
			.digest("base64url"),
		code_challenge_method: "S256",
		scope: "mcp",
		resource: `${BASE}/api/mcp`,
	})}`;
	for (const scheme of ["light", "dark"]) {
		const context = await browser.newContext({
			viewport: VIEWPORTS.phone,
			colorScheme: scheme,
		});
		const page = await context.newPage();
		await page.goto(authorize);
		await shot(page, `${app}.connector.phone.${scheme}`);
		await context.close();
	}
	const context = await browser.newContext({ viewport: VIEWPORTS.desktop });
	const page = await context.newPage();
	await page.goto(authorize);
	await shot(page, `${app}.connector.desktop.light`);
	const link = page.getByRole("link", { name: "Continue with Google" });
	if (!check(await visible(link), `${app}: connector page offers Google`))
		return context.close();
	fake.signInAs({ email: INVITED.toLowerCase() });
	await link.click();
	const allow = page.getByRole("button", { name: "Allow, as me" });
	check(
		await visible(allow),
		`${app}: back on the authorize request, "Allow, as me"`,
	);
	check(
		new URL(page.url()).pathname === "/oauth/authorize" &&
			new URL(page.url()).searchParams.get("client_id") === reg.client_id,
		`${app}: the same authorize request`,
	);
	await shot(page, `${app}.connector-signed-in.desktop.light`);
	await allow.click();
	await page.waitForURL(`${CONNECTOR_BACK}/**`).catch(() => {});
	const landed = landedAt();
	const code = landed ? new URL(landed).searchParams.get("code") : null;
	check(Boolean(code), `${app}: the connector got a code`);
	if (code) {
		const tok = await fetch(`${BASE}/oauth/token`, {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "authorization_code",
				code,
				client_id: reg.client_id,
				redirect_uri: redirect,
				code_verifier: verifier,
			}),
		});
		check(tok.ok, `${app}: the code is exchanged for tokens`);
	}
	await context.close();
}

async function run(browser) {
	const data = path.resolve(args.tmp, `data-${app}`);
	rmSync(data, { recursive: true, force: true });
	mkdirSync(data, { recursive: true });
	const fake = await startFakeProvider(CLIENT);
	const { child, log } = startServer(fake, data);
	try {
		if (!check(await waitHealthy(child), `${app}: server up on ${BASE}`)) {
			console.log(log.join(""));
			return;
		}

		// screens of the sign-in page with Google on
		for (const [vp, size] of Object.entries(VIEWPORTS))
			for (const scheme of ["light", "dark"]) {
				const context = await browser.newContext({
					viewport: size,
					colorScheme: scheme,
				});
				const page = await context.newPage();
				await page.goto(`${BASE}${args.signin}`);
				await page
					.getByRole("link", { name: "Continue with Google" })
					.waitFor();
				await shot(page, `${app}.signin.${vp}.${scheme}`);
				await context.close();
			}

		// 1. an invited account
		{
			const context = await browser.newContext({ viewport: VIEWPORTS.phone });
			const page = await context.newPage();
			await page.goto(`${BASE}${args.page}`);
			if (args.signin !== "/")
				await page
					.waitForURL((u) => u.pathname === args.signin, { timeout: 15_000 })
					.catch(() => {});
			const button = page.getByRole("link", { name: "Continue with Google" });
			check(
				await visible(button),
				`${app}: sign-in page shows "Continue with Google"`,
			);
			fake.signInAs({ email: "me@EXAMPLE.com" });
			await button.click();
			await page
				.waitForURL(
					(u) =>
						u.host === new URL(BASE).host &&
						(args.signin === "/" || u.pathname !== args.signin) &&
						!u.pathname.startsWith("/api/"),
					{
						timeout: 15_000,
					},
				)
				.catch(() => {});
			await page.waitForLoadState("networkidle");
			check(
				new URL(page.url()).pathname === args.page,
				`${app}: back on ${args.page} after Google (${new URL(page.url()).pathname})`,
			);
			const who = await whoAmI(page);
			check(who.ok === true && who.label === "me", `${app}: signed in as me`);
			const cookies = await context.cookies();
			check(
				!cookies.some((c) => c.name.endsWith("_google")),
				`${app}: the flow's cookie is gone`,
			);
			await context.close();
		}

		// 2. an account that is not invited
		{
			const context = await browser.newContext({ viewport: VIEWPORTS.phone });
			const page = await context.newPage();
			await page.goto(`${BASE}${args.signin}`);
			fake.signInAs({ email: "stranger@example.com" });
			await page.getByRole("link", { name: "Continue with Google" }).click();
			await page
				.waitForURL(/google_error=not_invited/, { timeout: 15_000 })
				.catch(() => {});
			const alert = page
				.getByRole("alert")
				.filter({ hasText: "not on the guest list" });
			check(await visible(alert), `${app}: "not on the guest list" shown`);
			check(
				!page.url().includes("stranger"),
				`${app}: the address does not name the account`,
			);
			const who = await whoAmI(page);
			check(who.ok === false, `${app}: no session for the stranger`);
			await shot(page, `${app}.signin-not-invited.phone.light`);
			await context.close();
		}

		// 3. the connector's authorization page
		if (hasConnector) await connectorFlow(browser, fake);

		const leaked = log.join("").match(/code=|id_token|eyJ[\w-]{10,}/);
		check(!leaked, `${app}: the server log holds no code or token`);
	} finally {
		child.kill("SIGTERM");
		await new Promise((r) =>
			child.exitCode === null ? child.once("exit", r) : r(),
		);
		await fake.close();
	}
}

if (args.shots) mkdirSync(args.shots, { recursive: true });
const browser = await chromium.launch({
	headless: true,
	args: [
		"--font-render-hinting=none",
		"--disable-lcd-text",
		"--force-color-profile=srgb",
		"--hide-scrollbars",
	],
});
try {
	await run(browser);
} finally {
	await browser.close();
}
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
