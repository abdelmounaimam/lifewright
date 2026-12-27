// A link to vote, from the outside: what a visitor without an account sees, votes, and stops seeing.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { eq } from "drizzle-orm";

import { voteLinks, voteVisits } from "#/db/schema";
import { people, refuseAll } from "#/server/people.test-util";

import { NewVoteLink, type PublicVote, VOTE_LIMITS } from "./contract";

const {
	server,
	as,
	adult,
	pictured,
	slots,
	outfits,
	rack,
	photo,
	made,
	cookie,
	close,
} = await people(["robin", "noor"], { PUBLIC_URL: "https://dress.test" });
const { onlineAt, purgeVotes, votesOf } = await import("./votes.server");
const { networkOf } = await import("@lifewright/platform/http");
const { castVote, openVote, votePicture } = await import("./visitor.server");
after(close);
await adult("robin", "noor");
const votes = async (owner: string) => votesOf(await as(owner));
const db = await server.getDb();

/** Someone with a browser of their own, on a network. */
function visitor(ip = "203.0.113.7") {
	let jar = "";
	const request = (path: string, init: RequestInit = {}, more = {}) =>
		new Request(`https://dress.test${path}`, {
			...init,
			headers: {
				"x-forwarded-for": ip,
				...(jar ? { cookie: jar } : {}),
				...more,
			},
		});
	const keep = (res: Response) => {
		const set = res.headers.get("set-cookie");
		if (set) jar = set.split(";")[0] ?? "";
		return res;
	};
	return {
		open: async (token: string, more = {}) =>
			keep(await openVote(request(`/api/s/${token}`, {}, more), token)),
		vote: async (token: string, body: object, more = {}) =>
			keep(
				await castVote(
					request(
						`/api/s/${token}`,
						{ method: "POST", body: JSON.stringify(body) },
						{
							"content-type": "application/json",
							origin: "https://dress.test",
							"sec-fetch-site": "same-origin",
							...more,
						},
					),
					token,
				),
			),
		picture: (token: string, outfit: string) =>
			votePicture(
				request(`/api/s/${token}/picture?outfit=${outfit}&w=320`),
				token,
			),
	};
}
const seen = async (res: Response) => (await res.json()) as PublicVote;

const one = await pictured("robin");
const two = await pictured("robin");
const three = await pictured("robin");
const link = async (more: object = {}) =>
	(await votes("robin")).create(
		NewVoteLink.parse({ outfitIds: [one.id, two.id], ...more }),
	);

test("a visitor sees the pictures that were chosen, their pieces, and nothing else", async () => {
	const s = await slots("robin");
	const shoes = await (
		await rack("robin")
	).addPhoto(s.shoes ?? "", await photo());
	await (
		await rack("robin")
	).change(shoes.id, { price: 89, url: "https://shop.example/shoes" });
	const photographed = await made(
		"robin",
		(
			await (
				await outfits("robin")
			).create({
				slots: s,
				note: "a private note",
				setting: "studio",
				quality: "low",
				agreedUsd: 1,
			})
		).id,
	);
	const l = await link({ outfitIds: [one.id, photographed.id] });
	assert.equal(l.title, null);
	assert.equal(l.byName, "");
	assert.equal(l.path, `/s/${l.token}`);
	assert.equal(l.token.length, 22);
	const v = visitor();
	const res = await v.open(l.token);
	assert.equal(res.status, 200);
	assert.match(res.headers.get("x-robots-tag") ?? "", /noindex/);
	const text = await res.clone().text();
	const page = await seen(res);
	assert.deepEqual(
		page.outfits.map((o) => o.id),
		[one.id, photographed.id],
	);
	assert.equal(page.results, null);
	// a piece has its names and its colour, never its price nor its shop
	assert.deepEqual(Object.keys(page.outfits[1]?.pieces[0] ?? {}).sort(), [
		"brand",
		"colour",
		"hex",
		"label",
		"name",
	]);
	assert.ok(!text.includes("shop.example"));
	// no name, no note, no address of a picture of a shop or of the person
	for (const secret of [
		"robin",
		"private note",
		shoes.colours[0]?.photos[0]?.id ?? "?",
		photographed.picture?.id ?? "?",
	])
		assert.ok(!text.includes(secret), secret);

	const picture = await v.picture(l.token, one.id);
	assert.equal(picture.status, 200);
	assert.match(picture.headers.get("cache-control") ?? "", /no-store/);
	assert.match(picture.headers.get("x-robots-tag") ?? "", /noindex/);
	assert.equal((await v.picture(l.token, three.id)).status, 410);
});

test("hearts, then the podium, once each, and then the results", async () => {
	const l = await link({ title: "For Saturday", byName: "R." });
	const v = visitor();
	const page = await seen(await v.open(l.token));
	assert.equal(page.title, "For Saturday");
	assert.equal(page.byName, "R.");
	assert.equal(
		(await v.vote(l.token, { podium: [one.id] })).status,
		409,
		"hearts come first",
	);
	const swipes = { liked: [one.id, two.id], disliked: [] };
	const voted = await seen(await v.vote(l.token, swipes));
	assert.equal(voted.results?.[0]?.likes, 1);
	assert.equal((await v.vote(l.token, swipes)).status, 409);
	assert.equal((await v.vote(l.token, { podium: [three.id] })).status, 400);
	const podium = await seen(
		await v.vote(l.token, { podium: [two.id, one.id] }),
	);
	assert.deepEqual(podium.vote?.podium, [two.id, one.id]);
	assert.equal((await v.vote(l.token, { podium: [one.id] })).status, 409);

	const [mine] = (await (await votes("robin")).list()).links.filter(
		(x) => x.id === l.id,
	);
	assert.equal(mine?.voters, 1);
	assert.equal(mine?.views, 1);
	assert.equal(mine?.scores.find((s) => s.outfitId === two.id)?.points, 3);
});

test("a vote that is not one is refused", async () => {
	const l = await link();
	const v = visitor();
	await v.open(l.token);
	for (const body of [
		{},
		{ liked: [], disliked: [] },
		{ liked: [three.id], disliked: [] },
		{ liked: [one.id], disliked: [one.id] },
		{ liked: [one.id], disliked: [], name: "x" },
	])
		assert.equal(
			(await v.vote(l.token, body)).status,
			400,
			JSON.stringify(body),
		);
	// from the page of someone else
	const elsewhere = await v.vote(
		l.token,
		{ liked: [one.id], disliked: [] },
		{ origin: "https://elsewhere.test", "sec-fetch-site": "cross-site" },
	);
	assert.equal(elsewhere.status, 403);
});

test("a link that is closed, ended, removed or invented shows nothing", async () => {
	const l = await link();
	const v = visitor();
	assert.equal((await v.open(l.token)).status, 200);
	const mine = await votes("robin");
	const shut = async (status: number) => {
		const res = await v.open(l.token);
		assert.equal(res.status, status);
		assert.deepEqual(await res.json(), { error: "This link is closed." });
		assert.equal((await v.picture(l.token, one.id)).status, status);
		const vote = { liked: [one.id], disliked: [] };
		assert.equal((await v.vote(l.token, vote)).status, status);
	};
	assert.equal((await mine.revoke(l.id, true)).open, false);
	await shut(410);
	assert.equal((await mine.revoke(l.id, false)).open, true);
	assert.equal((await v.open(l.token)).status, 200);

	await db
		.update(voteLinks)
		.set({ endsAt: new Date(Date.now() - 1000) })
		.where(eq(voteLinks.id, l.id));
	await shut(410);
	await mine.change({ id: l.id, days: 3 });
	assert.equal((await v.open(l.token)).status, 200);

	await mine.remove(l.id);
	await shut(404);
	await mine.restore(l.id);
	assert.equal((await v.open(l.token)).status, 200);
	assert.equal((await v.open("AAAAAAAAAAAAAAAAAAAAAA")).status, 404);
	assert.equal((await v.picture("AAAAAAAAAAAAAAAAAAAAAA", one.id)).status, 404);
});

test("a removed outfit leaves the page at once", async () => {
	const l = await link({ outfitIds: [two.id, three.id] });
	const v = visitor();
	const o = await outfits("robin");
	await o.remove(three.id);
	const page = await seen(await v.open(l.token));
	assert.deepEqual(
		page.outfits.map((x) => x.id),
		[two.id],
	);
	assert.equal((await v.picture(l.token, three.id)).status, 410);
	await o.restore(three.id);
});

test("the owner is not counted, and does not vote", async () => {
	const l = await link();
	const me = { cookie: cookie("robin") };
	const v = visitor();
	assert.equal((await v.open(l.token, me)).status, 200);
	const vote = await v.vote(l.token, { liked: [one.id], disliked: [] }, me);
	assert.equal(vote.status, 409);
	const { links } = await (await votes("robin")).list();
	const mine = links.find((x) => x.id === l.id);
	assert.deepEqual([mine?.views, mine?.voters], [0, 0]);
});

test("one network votes twenty times a day, and another still can", async () => {
	const l = await link();
	const vote = { liked: [one.id], disliked: [two.id] };
	const all = await Promise.all(
		Array.from(
			{ length: VOTE_LIMITS.votesPerNetwork + 5 },
			async () => (await visitor("198.51.100.4").vote(l.token, vote)).status,
		),
	);
	assert.equal(
		all.filter((s) => s === 200).length,
		VOTE_LIMITS.votesPerNetwork,
	);
	assert.equal(all.filter((s) => s === 429).length, 5);
	assert.equal((await visitor("198.51.100.5").vote(l.token, vote)).status, 200);
	// an address is never written, and its trace goes after a day
	const rows = await db
		.select()
		.from(voteVisits)
		.where(eq(voteVisits.linkId, l.id));
	assert.ok(rows.every((r) => r.network && !r.network.includes("198")));
	await purgeVotes(db, new Date(Date.now() + 25 * 3_600_000));
	const later = await db
		.select()
		.from(voteVisits)
		.where(eq(voteVisits.linkId, l.id));
	assert.ok(later.every((r) => r.network === null));
});

test("a home in IPv6 is one network, however many addresses it takes", async () => {
	for (const [ip, network] of [
		["203.0.113.7", "203.0.113.7"],
		["::ffff:203.0.113.7", "203.0.113.7"],
		["::FFFF:cb00:7107", "203.0.113.7"],
		["2001:db8:1:2::1", "2001:db8:1:2::/64"],
		["2001:DB8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::/64"],
		["2001:0db8:0001:0002:0:0:0:9", "2001:db8:1:2::/64"],
		["2001:db8::9", "2001:db8:0:0::/64"],
		["2001:db8:0:1::9", "2001:db8:0:1::/64"],
		["fe80::1%eth0", "fe80:0:0:0::/64"],
		["::1", "0:0:0:0::/64"],
		["unknown", "unknown"],
	] as const)
		assert.equal(networkOf(ip), network, ip);
	const l = await link();
	const vote = { liked: [one.id], disliked: [two.id] };
	const from = async (ip: string) =>
		(await visitor(ip).vote(l.token, vote)).status;
	const home = await Promise.all(
		Array.from({ length: VOTE_LIMITS.votesPerNetwork + 5 }, (_, i) =>
			from(`2001:db8:1:2::${(i + 1).toString(16)}`),
		),
	);
	assert.equal(
		home.filter((s) => s === 200).length,
		VOTE_LIMITS.votesPerNetwork,
	);
	assert.equal(await from("2001:db8:1:2:ffff::1"), 429);
	assert.equal(await from("2001:db8:1:3::1"), 200);
});

test("a cookie someone wrote themselves is nobody's", async () => {
	const l = await link();
	const res = await visitor().open(l.token, {
		cookie: `vote_visitor=${"A".repeat(22)}.${"B".repeat(32)}`,
	});
	assert.match(res.headers.get("set-cookie") ?? "", /vote_visitor=/);
	assert.match(
		res.headers.get("set-cookie") ?? "",
		/Path=\/api\/s\/; HttpOnly; SameSite=Lax/,
	);
});

test("only one's own outfits, with their picture, go on one's own link", async () => {
	const flat = await (
		await outfits("robin")
	).keep({ slots: await slots("robin"), note: "", setting: "studio" });
	await assert.rejects(link({ outfitIds: [flat.id] }), /have their picture/);
	const noor = await votes("noor");
	const l = await link();
	assert.deepEqual((await noor.list()).links, []);
	await refuseAll([
		noor.create(NewVoteLink.parse({ outfitIds: [one.id] })),
		noor.change({ id: l.id, title: "Mine" }),
		noor.revoke(l.id, true),
		noor.remove(l.id),
		noor.restore(l.id),
	]);
	const mine = await votes("robin");
	await assert.rejects(
		mine.change({ id: l.id, remove: [one.id, two.id] }),
		/one outfit at least/,
	);
	assert.deepEqual(
		(await mine.change({ id: l.id, add: [three.id], remove: [one.id] }))
			.outfitIds,
		[two.id, three.id],
	);
});

test("the app says whether a link works away from this computer", () => {
	assert.equal(onlineAt(), "https://dress.test");
	const set = (value: string) => {
		// oxlint-disable-next-line eslint/no-restricted-properties -- a test sets what the app will read
		process.env.PUBLIC_URL = value;
	};
	set("http://localhost:3306");
	assert.equal(onlineAt(), null);
	set("https://dress.test");
});
