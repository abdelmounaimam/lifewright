// Someone of the same copy who dresses someone else: what they may do, what they never see, and the end of it.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { PieceFields } from "#/rack/contract";
import { colour, people, refuseAll } from "#/server/people.test-util";

const {
	as,
	adult,
	slots,
	piece,
	made,
	outfits,
	rack,
	profile,
	photo,
	assistant,
	close,
} = await people(["robin", "noor", "sam"]);
const { stylingOf } = await import("./styling.server");
const { mayPicture } = await import("./access.server");
const { moneyOf } = await import("#/pictures/money.server");
after(close);
const styling = async (owner: string) => stylingOf(await as(owner));
await adult("robin", "noor");
await (
	await profile("robin")
).change({
	sizes: { top: "M" },
	measurements: { heightCm: 178, weightKg: 71 },
});
await (await profile("robin")).addPhoto(1, await photo());
await (await profile("robin")).addPhoto(3, await photo());

const forRobin = async (note = "") => ({
	slots: await slots("robin"),
	note,
	setting: "studio" as const,
	quality: "low" as const,
	agreedUsd: 1,
	forOwner: "robin",
});

test("one asks, the other says yes, and only then may they work on the rack", async () => {
	const [robin, noor] = [await styling("robin"), await styling("noor")];
	await assert.rejects(robin.ask("nobody"), /Nobody of this name/);
	await assert.rejects(robin.ask("robin"), /Nobody of this name/);
	await assert.rejects((await rack("noor")).read("robin"), /do not dress/);
	await Promise.all([robin.ask("noor"), robin.ask("noor")]);
	const asked = await noor.read();
	assert.equal(asked.received.length, 1);
	assert.deepEqual(asked.dressing, []);
	await assert.rejects((await rack("noor")).read("robin"), /do not dress/);
	const linkId = asked.received[0]?.linkId ?? "";
	// not for the one who asked, nor for a third
	await assert.rejects(robin.answer(linkId, true), /not there any more/);
	await assert.rejects(
		(await styling("sam")).answer(linkId, true),
		/not there any more/,
	);
	await noor.answer(linkId, true);
	assert.equal((await robin.read()).stylists[0]?.id, "noor");
	assert.equal((await (await rack("noor")).read("robin")).of?.id, "robin");
	// it goes one way only
	await assert.rejects((await rack("robin")).read("noor"), /do not dress/);
});

test("they see the sizes and the side, never the body nor the photos", async () => {
	const s = await (await styling("noor")).read();
	assert.equal(s.dressing[0]?.sizes.top, "M");
	assert.ok(
		!/\b(178|71)\b|height|weight|photo/i.test(JSON.stringify(s.dressing)),
	);
	const face = (await (await profile("robin")).read()).photos[0]?.picture?.id;
	const noor = await as("noor");
	assert.ok(face);
	assert.equal(await mayPicture(noor, "robin", face), null);
	// even when the same file is said to be a photo of a piece
	const r = await rack("robin");
	const tee = await piece("robin", "tees", "Plain tee");
	const same = await r.addPhoto(tee.id, await photo());
	assert.equal(same.colours[0]?.photos[0]?.id, face);
	assert.equal(await mayPicture(noor, "robin", face), null);
});

test("they make an outfit on their own money, and see its picture and no other", async () => {
	const noor = await outfits("noor");
	const o = await noor.create(await forRobin("for the office"));
	const done = await made("noor", o.id);
	assert.equal(done.status, "done");
	assert.equal(done.styledFor?.id, "robin");
	assert.equal(done.mode, null);
	assert.ok(done.costUsd > 0);
	assert.ok((await moneyOf(await as("noor")).read()).spentUsd > 0);
	assert.equal((await moneyOf(await as("robin")).read()).spentUsd, 0);

	const theirs = (await (await outfits("robin")).list())[0];
	assert.equal(theirs?.id, o.id);
	assert.equal(theirs?.styledBy, "noor");
	assert.equal(theirs?.costUsd, 0);
	assert.equal(theirs?.mode, "full");
	assert.deepEqual(await noor.list(), []);
	await assert.rejects(noor.approve(o.id, true), /not there/);

	const me = await as("noor");
	assert.ok(await mayPicture(me, "robin", done.picture?.id ?? ""));
	// another drawing than the one they made: the same bytes would be the same file
	const own = await made(
		"robin",
		(
			await (
				await outfits("robin")
			).create({
				...(await forRobin()),
				setting: "street",
				forOwner: undefined,
			})
		).id,
	);
	assert.notEqual(own.picture?.id, done.picture?.id);
	assert.ok(!(await mayPicture(me, "robin", own.picture?.id ?? "")));
	assert.equal(await noor.one(own.id), null);
	assert.equal(
		await mayPicture(await as("sam"), "robin", done.picture?.id ?? ""),
		null,
	);
});

test("a piece given is a copy, with its photos and without the note", async () => {
	const noor = await rack("noor");
	const mine = await piece("noor", "coats", "Long coat", {
		owned: true,
		note: "my secret shop",
	});
	await noor.addPhoto(mine.id, await photo());
	const copy = await noor.give(mine.id, "robin");
	assert.equal(copy.owned, false);
	assert.equal(copy.note, "");
	assert.equal(copy.addedBy, "noor");
	const robin = await rack("robin");
	const there = await robin.piece(copy.id);
	const file = there?.colours[0]?.photos[0]?.id ?? "";
	assert.ok(await (await as("robin")).files.find(file));
	// they take back what they added, and nothing else
	const own = await piece("robin", "shirts", "Robin's shirt");
	await assert.rejects(noor.remove(own.id), /Only its owner/);
	await noor.remove(copy.id);
	assert.equal(await robin.piece(copy.id), null);
	await assert.rejects(noor.give(own.id, "sam"), /not on the rack/);
});

test("on the rack they see what helps to dress, and change only what they added", async () => {
	const [robin, noor] = [await rack("robin"), await rack("noor")];
	const secret = {
		note: "bought after a hard year",
		price: 212,
		url: "https://shop.example/mine",
	};
	const own = await piece("robin", "coats", "Long coat", {
		...secret,
		owned: true,
		colours: [
			{ ...colour("navy"), price: 213.5, url: "https://shop.example/n" },
		],
	});
	const wish = await piece("robin", "knits", "Wool knit", secret);
	const away = await piece("robin", "coats", "Winter coat");
	await robin.putAway([away.id], true);

	const seen = await noor.read("robin");
	const text = JSON.stringify([
		seen,
		await noor.piece(own.id, "robin"),
		(await assistant("noor", "get_piece", { id: own.id, for_person: "robin" }))
			.text,
	]);
	for (const word of ["hard year", "213.5", "shop.example/n", "Winter coat"])
		assert.ok(!text.includes(word), word);
	const coat = seen.pieces.find((p) => p.id === own.id);
	assert.deepEqual(
		[coat?.owned, coat?.price, coat?.url, coat?.mayChange],
		[true, null, null, false],
	);
	// a piece to buy: its price and its page are what choosing is made of
	assert.equal(seen.pieces.find((p) => p.id === wish.id)?.price, 212);
	assert.deepEqual(seen.away, []);
	assert.equal(await noor.piece(away.id, "robin"), null);

	const bytes = await photo();
	await refuseAll([
		noor.change(own.id, { name: "Mine now", owned: false }),
		noor.change(wish.id, { price: 1, url: "https://elsewhere.example/pay" }),
		noor.addPhoto(own.id, bytes),
		noor.readAgain(own.id),
		noor.remove(wish.id),
	]);
	assert.deepEqual(
		await robin.piece(own.id).then((p) => [p?.name, p?.note, p?.price]),
		["Long coat", secret.note, 212],
	);
	await robin.remove(wish.id);
	await refuseAll([noor.restore(wish.id)]);

	const added = await noor.add(
		PieceFields.parse({
			category: "shoes",
			name: "Brown boots",
			price: 90,
			colours: [colour("brown")],
		}),
		"typed",
		"robin",
	);
	assert.equal(added.mayChange, true);
	assert.equal((await noor.change(added.id, { price: 95 })).price, 95);
	// the owner writes for themselves on it: it is not shown, and a correction does not write over it
	await robin.change(added.id, { note: "too tight" });
	const corrected = await noor.change(added.id, { note: "", name: "Boots" });
	assert.equal(corrected.note, "");
	assert.equal((await robin.piece(added.id))?.note, "too tight");
	await noor.remove(added.id);
	assert.equal((await noor.restore(added.id)).name, "Boots");
	await robin.remove(added.id);
	await refuseAll([noor.restore(added.id)]);
	assert.equal(await robin.piece(added.id), null);
});

test("they take back the outfits they made, and not one that was approved", async () => {
	const [robin, noor] = [await outfits("robin"), await outfits("noor")];
	const coat = await piece("robin", "coats", "Short coat", {
		owned: true,
		price: 310.5,
	});
	const ask = await forRobin("to take back");
	const o = await made(
		"noor",
		(await noor.create({ ...ask, slots: { ...ask.slots, outer: coat.id } })).id,
	);
	assert.equal(o.mayRemove, true);
	assert.ok(!JSON.stringify(o).includes("310.5"));
	assert.ok(JSON.stringify(await robin.one(o.id)).includes("310.5"));
	await noor.remove(o.id);
	assert.equal((await noor.restore(o.id)).id, o.id);
	await robin.approve(o.id, true);
	assert.equal((await noor.one(o.id))?.mayRemove, false);
	await assert.rejects(noor.remove(o.id), /robin approved this outfit/);
	assert.ok(await robin.one(o.id));
	await robin.remove(o.id);
	await refuseAll([noor.restore(o.id)]);
	// one that the person made is not theirs to touch
	const own = (await robin.list()).find((x) => !x.styledBy);
	assert.equal(own?.mayRemove, true);
	await refuseAll([noor.remove(own?.id ?? ""), noor.cancel(own?.id ?? "")]);
});

test("a suggestion becomes a link of the one who is dressed, only if they accept", async () => {
	const [robin, noor] = [await styling("robin"), await styling("noor")];
	const made_ = (await noor.read()).outfits.filter((o) => o.picture);
	const suggest = (ids: string[], forOwner = "robin") =>
		noor.suggest({ forOwner, outfitIds: ids, title: "For the office" });
	await assert.rejects(
		suggest(
			made_.map((o) => o.id),
			"sam",
		),
		/do not dress/,
	);
	const own = (await (await outfits("robin")).list()).find((o) => !o.styledBy);
	await assert.rejects(suggest([own?.id ?? ""]), /you made for them/);
	await suggest(made_.map((o) => o.id));
	const [s] = (await robin.read()).suggestions;
	assert.equal(s?.title, "For the office");
	await assert.rejects(
		noor.answerSuggestion(s?.id ?? "", true),
		/not there any more/,
	);
	const { link } = await robin.answerSuggestion(s?.id ?? "", true);
	assert.equal(link?.title, "For the office");
	assert.equal(link?.byName, "");
	await assert.rejects(
		robin.answerSuggestion(s?.id ?? "", true),
		/not there any more/,
	);
	assert.equal((await noor.read()).suggested[0]?.status, "accepted");
});

test("someone who has not said they are an adult is not drawn by someone else either", async () => {
	const [sam, noor] = [await styling("sam"), await styling("noor")];
	await sam.ask("noor");
	const [asked] = (await noor.read()).received;
	await noor.answer(asked?.linkId ?? "", true);
	await assert.rejects(
		(await outfits("noor")).create({
			...(await forRobin()),
			slots: await slots("sam"),
			forOwner: "sam",
		}),
		/sam has not said yet that they are 18 or over/,
	);
});

test("either of the two ends it, at once", async () => {
	const [robin, noor] = [await styling("robin"), await styling("noor")];
	const linkId = (await robin.read()).stylists[0]?.linkId ?? "";
	const o = (await noor.read()).outfits[0];
	await (await styling("sam")).end(linkId);
	assert.equal((await robin.read()).stylists.length, 1);
	await robin.end(linkId);
	assert.deepEqual(
		(await noor.read()).dressing.map((p) => p.id),
		["sam"],
	);
	await assert.rejects((await rack("noor")).read("robin"), /do not dress/);
	assert.equal(await (await outfits("noor")).one(o?.id ?? ""), null);
	assert.equal(
		await mayPicture(await as("noor"), "robin", o?.picture?.id ?? ""),
		null,
	);
	// what was made stays with the one who wears it
	assert.ok(await (await outfits("robin")).one(o?.id ?? ""));
});
