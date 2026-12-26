// Each limit of the kit, against a small site served by this test, with a clock that the test moves.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";

import { writeLocal } from "../lw/local.ts";
import {
	clientIn,
	type Definition,
	fromCookie,
	type Session,
	sessionFile,
	type World,
	z,
} from "./kit.ts";

const HOUR = 3_600_000;
const root = mkdtempSync(join(tmpdir(), "lifewright-client-"));
let clock = Date.parse("2026-03-02T08:00:00Z");
let waits: number[] = [];
const world: World = {
	root,
	now: () => clock,
	wait: async (ms) => {
		waits.push(ms);
		clock += ms;
	},
	chance: () => 0,
};

type Page = (req: IncomingMessage, res: ServerResponse) => void;
let pages: Record<string, Page> = {};
let asked: IncomingMessage[] = [];
const server = createServer((req, res) => {
	asked.push(req);
	const page = pages[(req.url ?? "").split("?")[0]];
	if (page) page(req, res);
	else res.writeHead(404).end();
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
const at = (path: string) => `http://${host}${path}`;
after(() => {
	server.close();
	rmSync(root, { recursive: true, force: true });
});

const json =
	(body: unknown): Page =>
	(_req, res) =>
		res.setHeader("content-type", "application/json").end(JSON.stringify(body));
const status =
	(code: number, headers: Record<string, string> = {}, body = ""): Page =>
	(_req, res) =>
		res.writeHead(code, headers).end(body);

const offers = z.object({
	offers: z.array(z.object({ id: z.string(), title: z.string() })),
});
const offer = z.object({ id: z.string(), text: z.string() });

/** Each test has its own site, so its own state on disk. */
let count = 0;
let site = "";
beforeEach(() => {
	site = `site-${++count}`;
	waits = [];
	asked = [];
	pages = {
		"/search": json({ offers: [{ id: "a1", title: "Gardener" }] }),
		"/offer": json({ id: "a1", text: "Roses" }),
	};
});
const shop = (more: Partial<Definition<Record<string, never>>> = {}) =>
	clientIn(world, {
		site,
		hosts: [host],
		account: false,
		reads: {
			search: async (ask, { words = "" }) =>
				(await ask(at(`/search?q=${words}`), offers)).offers,
			offer: (ask, { id = "" }) => ask(at(`/offer?id=${id}`), offer),
		},
		doctor: {
			search: () => ({ words: "garden" }),
			offer: (fresh) => ({ id: fresh.search[0].id }),
		},
		...(more as object),
	});
/** A client whose only read asks one address. */
const asking = (url: string, post?: { post: object; because: string }) =>
	clientIn(world, {
		site,
		hosts: [host],
		account: false,
		reads: { it: (ask) => ask(url, z.unknown(), post) },
		doctor: { it: () => ({}) },
	});
const signedIn = (cookies: Session["cookies"]) =>
	writeLocal(root, sessionFile(site), { savedAt: clock, cookies });
const cookie = (name: string, value: string, domain = "127.0.0.1") => ({
	name,
	value,
	domain,
});

test("a read gives typed data, says who asks, and counts what it leaves out", async () => {
	const { data } = await shop().read("search", { words: "rose" });
	assert.deepEqual(data, [{ id: "a1", title: "Gardener" }]);
	assert.match(asked[0].headers["user-agent"] ?? "", /^Lifewright/);
	assert.equal(asked[0].headers.cookie, undefined);

	const picky = clientIn(world, {
		site,
		hosts: [host],
		account: false,
		reads: {
			none: async (ask) => {
				ask.leaveOut("an advert");
				ask.leaveOut("an advert", 2);
				return [];
			},
		},
		doctor: { none: () => ({}) },
	});
	assert.deepEqual(await picky.read("none"), {
		data: [],
		leftOut: { "an advert": 3 },
	});
});

test("only the hosts it names, only over https, whoever sends it elsewhere", async () => {
	for (const url of [
		"https://example.com/x",
		"http://localhost/x",
		"https://127.0.0.1.example.com/",
	])
		await assert.rejects(asking(url).read("it"), /not one of the hosts/);
	pages["/away"] = status(302, { location: "https://example.com/in?t=1" });
	await assert.rejects(
		asking(at("/away")).read("it"),
		/sent the request to example\.com.*Nothing was asked there/,
	);
	pages["/moved"] = status(301, { location: "/offer" });
	assert.ok((await asking(at("/moved")).read("it")).data);
	pages["/round"] = status(302, { location: "/round" });
	await assert.rejects(asking(at("/round")).read("it"), /from page to page/);
});

test("only reading: a POST says why, and never changes anything", async () => {
	pages["/find"] = (req, res) => json({ method: req.method })(req, res);
	const because = "the site searches by POST";
	const url = at("/find");
	const { data } = await asking(url, { post: { q: "x" }, because }).read("it");
	assert.deepEqual(data, { method: "POST" });
	await assert.rejects(
		asking(url, { post: {}, because: " " }).read("it"),
		/says why/,
	);
	await assert.rejects(
		asking(url, { post: { query: "mutation { like }" }, because }).read("it"),
		/only reads/,
	);
	const change = "# why\nfragment F on A { id }\nmutation Like { like }";
	for (const post of [
		{ query: change },
		[{ query: "{ me }" }, { query: change }],
		new URLSearchParams({ q: change }),
	])
		await assert.rejects(
			asking(url, { post, because }).read("it"),
			/only reads/,
		);
	await assert.rejects(
		asking(`${url}?query=${encodeURIComponent(change)}`).read("it"),
		/only reads/,
	);
	assert.equal(asked.length, 1);
});

test("one request at a time, with a pause that a second run respects too", async () => {
	const client = shop();
	await Promise.all([client.read("search"), client.read("offer")]);
	await shop().read("search");
	assert.deepEqual(waits, [0, 1500, 1500]);
	const slow = shop({ limits: { pauseSeconds: 10 } });
	await slow.read("search");
	const hasty = shop({ limits: { pauseSeconds: 0 } });
	await hasty.read("search");
	assert.deepEqual(waits.slice(3), [10_000, 1500]);
	// the clock was moved back by a day: no wait of a day
	clock -= 24 * HOUR;
	await client.read("search");
	assert.equal(waits.at(-1), 1500);
});

test("a cap for a run, and one for a day that another run does not reset", async () => {
	const limits = { perRun: 2, perDay: 3 };
	const first = shop({ limits });
	await first.read("search");
	await first.read("search");
	await assert.rejects(first.read("search"), /2 requests in one run/);
	const second = shop({ limits });
	await second.read("search");
	await assert.rejects(second.read("search"), /3 requests in one day/);
	assert.equal(asked.length, 3);
	clock += 24 * HOUR;
	await second.read("search");
});

test("the site says stop: nothing is asked by anyone until the time is over", async () => {
	for (const [code, headers, body] of [
		[403, {}, ""],
		[429, {}, ""],
		[200, { "cf-mitigated": "challenge" }, "<html>"],
		[200, {}, "<html><title>Just a moment...</title>"],
	] as const) {
		site = `stop-${code}-${Object.keys(headers).length}${body.length}`;
		asked = [];
		const good = pages["/search"];
		pages["/search"] = status(code, headers, body);
		await assert.rejects(shop().read("search"), /said stop.*mail alerts/s);
		pages["/search"] = good;
		assert.match(shop().stopped() ?? "", /said stop/);
		clock += 23 * HOUR;
		await assert.rejects(shop().read("search"), /said stop/);
		assert.equal(asked.length, 1);
		clock += HOUR;
		assert.equal(shop().stopped(), null);
		await shop().read("search");
	}
});

test("refused again after the pause: a week, not a visit every day", async () => {
	pages["/search"] = status(403);
	await assert.rejects(shop().read("search"), /said stop/);
	clock += 25 * HOUR;
	await assert.rejects(shop().read("search"), /said stop/);
	clock += 6 * 24 * HOUR;
	await assert.rejects(shop().read("search"), /said stop/);
	assert.equal(asked.length, 2);
});

test("Retry-After is obeyed, in seconds and as a date", async () => {
	pages["/search"] = status(503, { "retry-after": "7200" });
	await assert.rejects(shop().read("search"), /come back later/);
	clock += 2 * HOUR - 1000;
	assert.ok(shop().stopped());
	clock += 1000;
	assert.equal(shop().stopped(), null);
	const date = new Date(clock + 72 * HOUR).toUTCString();
	pages["/search"] = status(429, { "retry-after": date });
	await assert.rejects(shop().read("search"), /said stop/);
	clock += 71 * HOUR;
	assert.ok(shop().stopped());
});

test("a page about something else than expected, that mentions a captcha, is a stop", async () => {
	pages["/search"] = status(200, {}, "<html>Please solve the captcha");
	await assert.rejects(shop().read("search"), /asks for a human/);
	assert.ok(shop().stopped());
	// an answer that only talks about it is not
	site = `${site}-b`;
	pages["/search"] = json({ offers: [{ id: 1, title: "Captcha engineer" }] });
	await assert.rejects(shop().read("search"), /"offers\.0\.id" is not what/);
	assert.equal(shop().stopped(), null);
	pages["/page"] = status(200, {}, "<p>Prove that you are human and kind.");
	await asking(at("/page")).read("it");
	pages["/page"] = status(200, {}, "<p>Verify you are human by waiting.");
	await assert.rejects(asking(at("/page")).read("it"), /asks for a human/);
});

test("signed out: only signing in again repairs it", async () => {
	const account = () => shop({ account: true });
	await assert.rejects(account().read("search"), /signs in first/);
	assert.equal(asked.length, 0);
	for (const out of [
		status(401),
		status(302, { location: "/login?from=search" }),
	]) {
		const good = pages["/search"];
		signedIn([cookie("sid", "s3cretsession")]);
		pages["/search"] = out;
		await assert.rejects(account().read("search"), /signed in again/);
		pages["/search"] = good;
		clock += 100 * HOUR;
		await assert.rejects(account().read("search"), /signed in again/);
		signedIn([cookie("sid", "an0thersession")]);
		await account().read("search");
	}
});

test("the session goes only where a browser sends it, and shows nowhere else", async () => {
	signedIn([
		cookie("sid", "s3cretsession"),
		cookie("csrf", '"t%2Fk"'),
		cookie("other", "notforyou", ".example.com"),
		{ ...cookie("old", "expired"), expires: 1 },
	]);
	const account = shop({
		account: true,
		headers: { "x-csrf": fromCookie("csrf") },
	});
	await account.read("search");
	assert.equal(asked[0].headers.cookie, 'sid=s3cretsession; csrf="t%2Fk"');
	assert.equal(asked[0].headers["x-csrf"], "t/k");

	signedIn([cookie("csrf", "s3cret\nsession")]);
	await assert.rejects(account.read("search"), (e: Error) => {
		assert.match(e.message, /"x-csrf" cannot be sent/);
		assert.doesNotMatch(e.message, /s3cret/);
		return true;
	});
	const state = join(root, ".local", "clients", site, "state.json");
	assert.doesNotMatch(readFileSync(state, "utf8"), /s3cret/);
	assert.throws(
		() => shop({ headers: { "User-Agent": "Mozilla/5.0" } }),
		/hide who asks/,
	);
});

test("a site that changed is never an empty list", async () => {
	pages["/search"] = json({ results: [] });
	await assert.rejects(
		shop().read("search"),
		/read "search": "offers" is not what it was.*not mean that there is nothing/,
	);
	pages["/search"] = json({ offers: [{ id: "a1", name: "private words" }] });
	await assert.rejects(shop().read("search"), (e: Error) => {
		assert.match(e.message, /"offers\.0\.title"/);
		assert.doesNotMatch(e.message, /private words/);
		return true;
	});
	pages["/search"] = status(500);
	await assert.rejects(shop().read("search"), /\/search answered 500/);
	await assert.rejects(shop().read("offer", { ref: "a1" }), /not use: ref/);
	await assert.rejects(shop().read("nope" as "offer"), /search, offer/);
});

test("the doctor tries every read with fresh answers, and tells empty from broken", async () => {
	assert.deepEqual(
		(await shop().doctor()).map((c) => c.ok),
		[true, true],
	);
	assert.match(asked[1].url ?? "", /id=a1/);
	pages["/search"] = json({ offers: [] });
	const checks = await shop().doctor();
	assert.match(checks[0].fix ?? "", /answered nothing/);
	assert.match(
		checks[1].fix ?? "",
		/Not tried: it needs an answer of "search"/,
	);
	pages["/none"] = json({ results: [], total: 0, more: false });
	const [none] = await asking(at("/none")).doctor();
	assert.match(none.fix ?? "", /answered nothing/);
	assert.throws(
		() => shop({ doctor: { search: () => ({}) } } as object),
		/does not try "offer"/,
	);
});
