// Outfits kept flat, what is approved and bought, the collections: and whose they are.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { people, refuseAll } from "#/server/people.test-util";

const { as, adult, slots, piece, pictured, outfits, rack, profile, close } =
	await people(["robin", "noor"]);
const { collectionsOf } = await import("./collections.server");
const { listOf } = await import("./list.server");
const { rackOf } = await import("#/rack/rack.server");
after(close);
await adult("robin", "noor");

const keep = async (
	owner: string,
	s?: Awaited<ReturnType<typeof slots>>,
	note = "",
) =>
	(await outfits(owner)).keep({
		slots: s ?? (await slots(owner)),
		note,
		setting: "studio",
	});

test("an outfit needs shoes, a bottom and a top, and a dress needs no top", async () => {
	const mine = await outfits("robin");
	const s = await slots("robin");
	const with_ = (more: object) =>
		mine.keep({ slots: { ...s, ...more }, note: "", setting: "studio" });
	await assert.rejects(
		with_({ shoes: null, base: null }),
		/also needs shoes and a base layer or a knit/,
	);
	const dress = await piece("robin", "dresses", "Shirt dress");
	assert.equal(
		(await with_({ bottom: dress.id, base: null })).pieces.length,
		2,
	);
	await assert.rejects(with_({ outer: dress.id }), /does not go under/);
	await assert.rejects(with_({ knit: "nothing" }), /not on the rack any more/);
});

test("an outfit keeps what it was made of, whatever becomes of the piece", async () => {
	const s = await slots("robin");
	const o = await keep("robin", s);
	const mine = await rack("robin");
	await mine.change(s.base ?? "", { name: "Another name", price: 45 });
	await mine.remove(s.base ?? "");
	const now = await (await outfits("robin")).one(o.id);
	const top = now?.pieces.find((p) => p.slot === "base");
	assert.equal(top?.name, "Plain tee");
	assert.equal(top?.here, false);
	assert.equal(now?.pieces.find((p) => p.slot === "shoes")?.here, true);
});

test("the list holds each piece once, without what they own, against the budget", async () => {
	const mine = listOf(await as("robin"));
	const s = await slots("robin");
	const r = await rack("robin");
	await r.change(s.shoes ?? "", { price: 90 });
	await r.change(s.bottom ?? "", { price: 60.5 });
	await r.change(s.base ?? "", { owned: true, price: 20 });
	const coat = await piece("robin", "coats", "Long coat", {
		price: 200,
		currency: "USD",
	});
	const scarfless = await piece("robin", "knits", "Grey cardigan");
	const one = await keep("robin", s);
	const two = await keep("robin", {
		...s,
		outer: coat.id,
		knit: scarfless.id,
	});
	assert.deepEqual((await mine.read()).lines, []);
	const o = await outfits("robin");
	await o.approve(one.id, true);
	await o.approve(two.id, true);
	await (
		await profile("robin")
	).changeChoices({ budget: 300, budgetBy: "2027-03-01" });
	const list = await mine.read();
	assert.equal(list.approvedOutfits, 2);
	assert.equal(list.lines.length, 4);
	assert.deepEqual(list.lines.find((l) => l.pieceId === s.shoes)?.outfitIds, [
		one.id,
		two.id,
	]);
	assert.equal(list.toBuy, 150.5);
	assert.deepEqual(list.others, [{ currency: "USD", toBuy: 200, bought: 0 }]);
	assert.equal(list.unpriced, 1);
	assert.equal(list.budget?.amount, 300);

	const { today } = await as("robin");
	const buy = { pieceId: s.shoes ?? "", colour: "navy" };
	const bought = await mine.setBought({ ...buy, day: today, price: 72 });
	assert.equal(bought.toBuy, 60.5);
	assert.equal(bought.bought, 72);
	assert.equal(bought.lines.at(-1)?.boughtDay, today);
	await assert.rejects(
		mine.setBought({ ...buy, day: "2099-01-01" }),
		/not come yet/,
	);
	// bought stays bought when the outfit is not approved any more
	await o.approve(one.id, false);
	await o.approve(two.id, false);
	assert.equal((await mine.read()).lines.length, 1);
	assert.equal((await mine.setBought({ ...buy, day: null })).lines.length, 0);
});

test("a collection is changed, removed and brought back", async () => {
	const mine = collectionsOf(await as("robin"));
	const [a, b] = [await keep("robin"), await keep("robin")];
	const c = await mine.create({ name: "Spring", outfitIds: [a.id, a.id] });
	assert.deepEqual(c.outfitIds, [a.id]);
	const next = await mine.change({
		id: c.id,
		name: "Late spring",
		add: [b.id],
		remove: [a.id],
	});
	assert.equal(next.name, "Late spring");
	assert.deepEqual(next.outfitIds, [b.id]);
	// an outfit that is removed leaves it, and comes back with its undo
	const o = await outfits("robin");
	await o.remove(b.id);
	assert.deepEqual((await mine.list())[0]?.outfitIds, []);
	await o.restore(b.id);
	assert.deepEqual((await mine.list())[0]?.outfitIds, [b.id]);
	await mine.remove(c.id);
	assert.deepEqual(await mine.list(), []);
	await assert.rejects(mine.change({ id: c.id, name: "Gone" }), /gone/);
	assert.equal((await mine.restore(c.id)).name, "Late spring");
});

test("two people never see or change what is of the other", async () => {
	const theirs = await pictured("robin");
	const flat = await keep("robin");
	const shared = collectionsOf(await as("robin"));
	const c = await shared.create({ name: "Mine", outfitIds: [theirs.id] });
	const mine = await outfits("noor");
	assert.deepEqual(await mine.list(), []);
	assert.equal(await mine.one(theirs.id), null);
	const noor = collectionsOf(await as("noor"));
	assert.deepEqual(await noor.list(), []);
	await refuseAll([
		mine.like(theirs.id, true),
		mine.approve(theirs.id, true),
		mine.setHotspots(theirs.id, []),
		mine.remove(theirs.id),
		mine.cancel(flat.id),
		mine.makePicture({ id: flat.id, agreedUsd: 1 }),
		mine.newTake({ kind: "again", id: theirs.id, agreedUsd: 1 }),
		noor.create({ name: "Taken", outfitIds: [theirs.id] }),
		noor.change({ id: c.id, name: "Taken" }),
		noor.remove(c.id),
		noor.restore(c.id),
		listOf(await as("noor")).setBought({
			pieceId: theirs.pieces[0]?.pieceId ?? "",
			colour: "navy",
			day: "2026-01-01",
		}),
		// an outfit made of their pieces
		keep("noor", theirs.slots),
	]);
	const still = await (await outfits("robin")).one(theirs.id);
	assert.equal(still?.liked, false);
	assert.equal(still?.hotspots.length, 3);
	assert.equal((await shared.list())[0]?.name, "Mine");
	assert.deepEqual((await rackOf(await as("noor")).read()).pieces, []);
});
