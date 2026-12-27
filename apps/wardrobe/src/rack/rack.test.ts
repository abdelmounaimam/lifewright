// The rack on the real database: the three ways in, the page read again, and whose piece it is.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";

import { colour, people, refuseAll } from "#/server/people.test-util";

const { as, piece, rack, photo, profile, close } = await people(
	["robin", "noor"],
	{ LINKS_FROM_THIS_COMPUTER: "1" },
);
const { PieceFields } = await import("./contract");
const { purgeRack } = await import("./rack.server");
after(close);

let price = "129.00";
let status = 200;
const image = await photo();
const shop = createServer((req, res) => {
	if (req.url?.endsWith(".jpg")) {
		res.writeHead(200, { "content-type": "image/jpeg" });
		return res.end(image);
	}
	res.writeHead(status, { "content-type": "text/html" });
	res.end(
		req.url === "/empty"
			? "<p>Nothing</p>"
			: `<script type="application/ld+json">${JSON.stringify({
					"@type": "Product",
					name: "Wool overcoat",
					brand: "Plain",
					image: ["/front.jpg", "/missing"],
					size: "M",
					color: "Camel",
					offers: { price, priceCurrency: "EUR", availability: "InStock" },
				})}</script>`,
	);
});
await new Promise<void>((r) => shop.listen(0, "127.0.0.1", r));
after(() => shop.close());
const link = (path: string) =>
	`http://shop.test:${(shop.address() as AddressInfo).port}${path}`;

test("a link becomes a draft, corrected, then one piece", async () => {
	const mine = await rack("robin");
	const draft = await mine.draftFromLink(link("/coat?utm_source=x"));
	assert.equal(draft.problem, null);
	assert.equal(draft.url, link("/coat"));
	assert.equal(draft.site, "shop.test");
	assert.equal(draft.found.name, "Wool overcoat");
	assert.equal(draft.photos.length, 1);
	assert.equal(draft.photos[0]?.from, "page");
	assert.equal((await mine.read()).pieces.length, 0);

	const d = {
		id: draft.id,
		piece: PieceFields.parse({ ...draft.found, name: "The long coat" }),
	};
	const kept = await mine.keepDraft(d);
	assert.equal(kept.name, "The long coat");
	assert.equal(kept.from, "link");
	assert.equal(kept.price, 129);
	assert.equal(kept.currency, "EUR");
	assert.equal(kept.colours[0]?.photos.length, 1);
	// tapped twice, it is one piece
	await assert.rejects(mine.keepDraft(d), /kept already/);
	assert.equal((await mine.read()).pieces.length, 1);
	assert.equal((await mine.draftFromLink(link("/coat"))).already?.id, kept.id);
});

test("a page that refuses or says nothing gives a sentence, and a screenshot goes on from there", async () => {
	const mine = await rack("robin");
	status = 403;
	const refused = await mine.draftFromLink(link("/coat"));
	status = 200;
	assert.match(refused.problem ?? "", /screenshot instead/);
	assert.match(
		(await mine.draftFromLink(link("/empty"))).problem ?? "",
		/screenshot instead/,
	);

	const read = await mine.draftFromPicture(image, refused.id);
	assert.equal(read.id, refused.id);
	assert.equal(read.url, link("/coat"));
	assert.equal(read.problem, null);
	assert.equal(read.found.category, "knits");
	assert.equal(read.photos[0]?.from, "person");
	await assert.rejects(
		(await rack("noor")).draftFromPicture(image, refused.id),
		/draft is gone/,
	);
	await assert.rejects(mine.draftFromPicture(Buffer.from("not a picture")));
});

test("the page read again changes the price and the sizes, with the way back", async () => {
	const mine = await rack("robin");
	const [coat] = (await mine.read()).pieces;
	assert.ok(coat);
	assert.deepEqual((await mine.readAgain(coat.id)).changed, []);
	price = "99.00";
	const again = await mine.readAgain(coat.id);
	assert.deepEqual(again.changed, ["Price: 129 EUR to 99 EUR"]);
	assert.equal(again.piece.name, "The long coat");
	assert.ok(again.before);
	assert.equal((await mine.change(coat.id, again.before)).price, 129);
	status = 500;
	const failed = await mine.readAgain(coat.id);
	status = 200;
	assert.match(failed.problem ?? "", /./);
	assert.equal(failed.piece.price, 129);
	price = "129.00";
});

test("put away, removed, brought back", async () => {
	const mine = await rack("noor");
	const { id } = await piece("noor", "knits", "Grey cardigan");
	await mine.putAway([id], true);
	assert.deepEqual(
		(await mine.read()).away.map((p) => p.id),
		[id],
	);
	await mine.putAway([id], false);
	await mine.remove(id);
	assert.equal(await mine.piece(id), null);
	assert.equal((await mine.restore(id)).id, id);
	// after 30 days it is gone for good
	await mine.remove(id);
	const { db } = await as("noor");
	await purgeRack(db, new Date(Date.now() + 29 * 86_400_000));
	await mine.restore(id);
	await mine.remove(id);
	await purgeRack(db, new Date(Date.now() + 31 * 86_400_000));
	await assert.rejects(mine.restore(id), /not on the rack/);
});

test("nobody reads, changes or takes the piece of someone else", async () => {
	const theirs = await piece("robin", "shirts", "Robin's shirt");
	const draft = await (await rack("robin")).draftFromPicture(image);
	const mine = await rack("noor");
	assert.ok(!(await mine.read()).pieces.some((p) => p.id === theirs.id));
	assert.equal(await mine.piece(theirs.id), null);
	assert.equal(await mine.draft(draft.id), null);
	await mine.dropDraft(draft.id);
	assert.ok(await (await rack("robin")).draft(draft.id));
	await mine.putAway([theirs.id], true);
	await refuseAll([
		mine.change(theirs.id, { name: "Mine" }),
		mine.remove(theirs.id),
		mine.addPhoto(theirs.id, image),
		mine.readAgain(theirs.id),
		mine.give(theirs.id, "robin"),
		mine.keepDraft({ id: draft.id, piece: PieceFields.parse(theirs) }),
	]);
	for (const attempt of [
		() => mine.read("robin"),
		() => mine.add(PieceFields.parse(theirs), "typed", "robin"),
	])
		await assert.rejects(attempt, /do not dress/);
	// a photo of someone else, slipped into one's own piece
	const [stolen] = draft.photos;
	assert.ok(stolen);
	await assert.rejects(
		piece("noor", "tees", "Tee", {
			colours: [{ ...colour("1"), photos: [stolen] }],
		}),
		/photos was not found/,
	);
	const now = await (await rack("robin")).piece(theirs.id);
	assert.equal(now?.name, "Robin's shirt");
	assert.equal(now?.away, false);
});

test("the sizes of the rack are those of the person", async () => {
	await (await profile("noor")).change({ sizes: { top: "S", shoeEu: "38" } });
	const { sizes } = await (await rack("noor")).read();
	assert.deepEqual(sizes, { top: "S", trousers: null, shoeEu: "38" });
	assert.equal((await (await rack("robin")).read()).sizes.top, null);
});
