// An end-to-end check of any app that runs, from outside, the way a browser and the assistant use it: the
// public files, the door, a page, then the connector (discovery, registration, sign in with PKCE,
// tokens, refresh, every tool that only reads).
//
//   ACCESS_CODE=<code> node packages/app/scripts/smoke.mjs http://localhost:3399
//
// On a local server with throwaway data, it also checks a write, that the open screens hear of it, and
// that a second person sees nothing of it:
//
//   ACCESS_CODE=<code> OTHER_CODE=<code> node packages/app/scripts/smoke.mjs http://localhost:3399 \
//     --write add_entry '{"body":"a line of the smoke test"}'
//
// The codes come from the environment, so they never land in the shell history.

import crypto from "node:crypto";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [address, flag, writeTool, writeArgs = "{}"] = process.argv.slice(2);
const { ACCESS_CODE, OTHER_CODE } = process.env;
if (!address || !ACCESS_CODE || (flag && (flag !== "--write" || !writeTool)))
	stop(
		"usage: ACCESS_CODE=<code> [OTHER_CODE=<code>] node smoke.mjs <url> [--write <tool> <json arguments>]",
	);
const base = address.replace(/\/+$/, "");
if (
	writeTool &&
	!["localhost", "127.0.0.1", "[::1]"].includes(new URL(base).hostname)
)
	stop("--write changes data: only on a local server with throwaway data");

let failures = 0;
function expect(ok, what) {
	if (!ok) failures++;
	console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
}
function stop(why) {
	console.error(why);
	process.exit(2);
}
/** A value the next step cannot do without. */
function need(value, what) {
	if (!value) stop(`FAIL ${what}: missing, cannot go on`);
	return value;
}
async function http(url, init) {
	const res = await fetch(new URL(url, base), { redirect: "manual", ...init });
	if (res.status === 429)
		stop(`too many tries, wait ${res.headers.get("retry-after") ?? 60} s`);
	return res;
}
const post = (json, headers = {}) => ({
	method: "POST",
	headers: { "content-type": "application/json", origin: base, ...headers },
	body: JSON.stringify(json),
});
const form = (fields) => ({
	method: "POST",
	headers: { origin: base },
	body: new URLSearchParams(fields),
});

// ---- public ----

const health = await (await http("/api/health")).json();
expect(health.ok === true && health.db === "ok", `healthy (${health.version})`);
for (const file of [
	"/sw.js",
	"/manifest.webmanifest",
	"/favicon.ico",
	"/icon-192.png",
])
	expect((await http(file)).status === 200, file);

// ---- the door ----

const shut = await http("/");
expect(
	[302, 307].includes(shut.status) &&
		shut.headers.get("location")?.startsWith("/signin"),
	"signed out: a page sends to the door",
);
for (const path of ["/api/live", "/api/push"])
	expect((await http(path)).status === 401, `signed out: ${path} refused`);
expect(
	(await http("/api/access", post({ code: "not-the-code" }))).status === 401,
	"a wrong code is refused",
);
async function signIn(code) {
	const res = await http("/api/access", post({ code }));
	return need(res.headers.get("set-cookie"), "session cookie").split(";")[0];
}
const cookie = await signIn(ACCESS_CODE);
const page = await http("/", { headers: { cookie } });
const html = await page.text();
expect(
	page.status === 200 && html.includes("</html>"),
	`signed in: the first screen, ${Math.round(html.length / 1024)} KB`,
);
expect(
	page.headers.get("content-security-policy")?.includes("nonce-"),
	"the page has its security headers",
);

// ---- the connector's sign in ----

const mcpUrl = `${base}/api/mcp`;
const refused = await http(mcpUrl, post({}));
const metadata = /resource_metadata="([^"]+)"/.exec(
	refused.headers.get("www-authenticate") ?? "",
)?.[1];
expect(
	refused.status === 401 && metadata,
	"no token: 401, and where to get one",
);
const resource = await (await http(need(metadata, "resource metadata"))).json();
expect(resource.resource === mcpUrl, "protected resource metadata");
const server = await (
	await http(
		`${need(resource.authorization_servers?.[0], "authorization server")}/.well-known/oauth-authorization-server`,
	)
).json();
expect(
	server.code_challenge_methods_supported?.includes("S256"),
	"authorization server metadata",
);

const redirect_uri = "http://localhost:8976/callback";
const register = (uri) =>
	http(
		server.registration_endpoint,
		post({
			client_name: "Smoke test",
			redirect_uris: [uri],
			token_endpoint_auth_method: "none",
		}),
	);
const { client_id } = await (await register(redirect_uri)).json();
need(client_id, "client registration");
expect(
	(await register("http://evil.example/cb")).status === 400,
	"an address to return to that is not known is refused",
);

const verifier = crypto.randomBytes(32).toString("base64url");
const request = {
	response_type: "code",
	client_id,
	redirect_uri,
	state: "xyz",
	code_challenge: crypto
		.createHash("sha256")
		.update(verifier)
		.digest("base64url"),
	code_challenge_method: "S256",
	scope: "mcp",
	resource: mcpUrl,
};
const authorize = (fields) =>
	http(`${server.authorization_endpoint}?${new URLSearchParams(fields)}`);
const consent = await authorize(request);
expect(
	consent.status === 200 && (await consent.text()).includes("Smoke test"),
	"the consent page names who is asking",
);
expect(
	(await authorize({ ...request, redirect_uri: "https://evil.example/cb" }))
		.status === 400,
	"another address to return to: an error page, no redirect",
);
const allow = (access_code) =>
	http(server.authorization_endpoint, form({ ...request, access_code }));
const token = (fields) =>
	http(server.token_endpoint, form({ client_id, ...fields }));
async function tokensFor(code) {
	const back = new URL(
		need((await allow(code)).headers.get("location"), "redirect with a code"),
	);
	const exchange = (code_verifier) =>
		token({
			grant_type: "authorization_code",
			code: back.searchParams.get("code"),
			redirect_uri,
			code_verifier,
		});
	return { back, exchange };
}
expect((await allow("not-the-code")).status === 401, "a wrong code is refused");
const stolen = await tokensFor(ACCESS_CODE);
expect(stolen.back.searchParams.get("state") === "xyz", "the state comes back");
expect(
	(await stolen.exchange("wrong")).status === 400,
	"a code without its verifier is worth nothing",
);
const seen = await tokensFor(ACCESS_CODE);
const copied = await (await seen.exchange(verifier)).json();
expect((await seen.exchange(verifier)).status === 400, "a code works once");
expect(
	(
		await http(mcpUrl, {
			...post({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
				authorization: `Bearer ${copied.access_token}`,
			},
		})
	).status === 401,
	"used again, it ends what it gave the first time",
);
const { exchange } = await tokensFor(ACCESS_CODE);
const first = await (await exchange(verifier)).json();
need(first.refresh_token, "tokens");
const refresh = () =>
	token({ grant_type: "refresh_token", refresh_token: first.refresh_token });
const fresh = await (await refresh()).json();
expect(
	fresh.access_token && fresh.refresh_token !== first.refresh_token,
	"a refresh gives new tokens",
);
expect((await refresh()).status === 400, "a refresh token works once");

// ---- the tools ----

async function connect(accessToken) {
	const client = new Client({ name: "smoke", version: "1.0.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL(mcpUrl), {
			requestInit: { headers: { authorization: `Bearer ${accessToken}` } },
		}),
	);
	return client;
}
const textOf = (answer) => answer.content.map((c) => c.text).join("\n");
const assistant = await connect(fresh.access_token);
expect(
	(assistant.getInstructions() ?? "").length > 0,
	"instructions for the model",
);
const { tools } = await assistant.listTools();
/** The tools that only read, each with the arguments its schema gives an example of
 * (`z.string().meta({ examples: ["rice"] })`): a tool that answers nothing without one says it there. One that
 * needs an argument without an example is not called. */
const reads = tools
	.filter((t) => t.annotations?.readOnlyHint)
	.map(({ name, inputSchema }) => ({
		name,
		needs: inputSchema.required ?? [],
		arguments: Object.fromEntries(
			Object.entries(inputSchema.properties ?? {})
				.filter(([, of]) => of.examples?.length)
				.map(([key, of]) => [key, of.examples[0]]),
		),
	}))
	.filter((t) => t.needs.every((key) => key in t.arguments));
console.log(`     tools: ${tools.map((t) => t.name).join(", ")}`);
for (const { name, arguments: args } of reads) {
	const answer = await assistant.callTool({ name, arguments: args });
	const said = textOf(answer);
	expect(
		!answer.isError && !/undefined|NaN|\[object Object\]/.test(said),
		`${name}: ${said.split("\n")[0]}`,
	);
}

// ---- a write, the open screens, the other person ----

/** The changes an open screen of this person hears of. */
async function listen(cookie) {
	const res = await http("/api/live", { headers: { cookie } });
	const heard = [];
	const reader = res.body.getReader();
	const text = new TextDecoder();
	void (async () => {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return;
			for (const [, data] of text.decode(value).matchAll(/data: (.*)/g))
				heard.push(JSON.parse(data));
		}
	})().catch(() => {});
	await settle();
	// the first event only says "read again"
	heard.length = 0;
	return { heard, close: () => reader.cancel() };
}
const settle = () => new Promise((r) => setTimeout(r, 700));

if (writeTool) {
	const args = JSON.parse(writeArgs);
	const mine = await listen(cookie);
	const theirs = OTHER_CODE ? await listen(await signIn(OTHER_CODE)) : null;
	const answer = await assistant.callTool({ name: writeTool, arguments: args });
	expect(!answer.isError, `${writeTool}: ${textOf(answer).split("\n")[0]}`);
	await settle();
	expect(
		mine.heard.length > 0,
		`the open screen hears of it: ${JSON.stringify(mine.heard)}`,
	);
	await mine.close();
	const written = Object.values(args).filter((v) => typeof v === "string");
	const seenBy = async (client) => {
		const all = await Promise.all(
			reads.map(({ name, arguments: args }) =>
				client.callTool({ name, arguments: args }),
			),
		);
		const said = all.map(textOf).join("\n");
		return written.some((v) => said.includes(v));
	};
	expect(await seenBy(assistant), "the tools read it back");
	const again = await (await http("/", { headers: { cookie } })).text();
	expect(
		written.some((v) => again.includes(v)),
		"the first screen shows it",
	);
	if (theirs) {
		expect(
			theirs.heard.length === 0,
			"the other person's screen hears nothing",
		);
		await theirs.close();
		const other = await tokensFor(OTHER_CODE);
		const { access_token } = await (await other.exchange(verifier)).json();
		const otherAssistant = await connect(access_token);
		expect(
			!(await seenBy(otherAssistant)),
			"the other person's tools say nothing",
		);
		await otherAssistant.close();
		const theirPage = await http("/", {
			headers: { cookie: await signIn(OTHER_CODE) },
		});
		const text = await theirPage.text();
		expect(
			!written.some((v) => text.includes(v)),
			"nor does their first screen",
		);
	}
}
await assistant.close().catch(() => {});

console.log(failures ? `\n${failures} failed` : "\nall good");
process.exit(failures ? 1 : 0);
