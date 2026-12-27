// Pictures and what they cost: the price agreed, the limit of the month under many taps at once, the queue, a restart
// in the middle.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { eq } from "drizzle-orm";

import { outfits as table, spending } from "#/db/schema";
import type { CreateOutfit, Slots } from "#/outfits/contract";
import { isMore, usd, usdLeft } from "#/pictures/contract";
import { people } from "#/server/people.test-util";

const { server, as, adult, slots, piece, made, outfits, profile, close } =
	await people(["robin", "noor", "sam", "kim"], { PICTURES_AT_ONCE: "2" });
const { moneyOf, priceOf } = await import("./money.server");
const { claim, sayCut, startWaiting } = await import("./queue.server");
after(close);

const set = (name: string, value: string) => {
	// oxlint-disable-next-line eslint/no-restricted-properties -- a test sets what the app will read
	process.env[name] = value;
};
const money = async (owner: string) => moneyOf(await as(owner)).read();
const ask = (
	s: Slots,
	more: Partial<CreateOutfit> = {},
): Parameters<Awaited<ReturnType<typeof outfits>>["create"]>[0] => ({
	slots: s,
	note: "",
	setting: "studio",
	quality: "low",
	agreedUsd: 1,
	...(more as object),
});
const db = await server.getDb();
const near = (a: number, b: number) =>
	assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);

test("a picture is queued, made and billed at what it cost", async () => {
	await adult("robin");
	const mine = await outfits("robin");
	const before = await money("robin");
	assert.equal(before.spentUsd, 0);
	assert.equal(before.leftUsd, 5);
	const o = await mine.create(ask(await slots("robin")));
	assert.equal(o.status, "queued");
	assert.equal(o.expectedUsd, before.priceUsd.low);
	const done = await made("robin", o.id);
	assert.equal(done.status, "done");
	assert.equal(done.mode, "mannequin");
	assert.deepEqual([done.picture?.w, done.picture?.h], [1024, 1536]);
	assert.equal(done.hotspots.length, 3);
	assert.ok(done.costUsd > 0 && done.costUsd < before.priceUsd.low);
	const now = await money("robin");
	near(now.spentUsd, done.costUsd);
	assert.equal(now.waitingUsd, 0);
	near(now.leftUsd ?? 0, 5 - done.costUsd);
	// the one who shares the copy pays nothing of it
	assert.equal((await money("noor")).spentUsd, 0);
});

test("a price higher than the one agreed is refused, and says itself", async () => {
	await assert.rejects(
		(await outfits("robin")).create(
			ask(await slots("robin"), { quality: "high", agreedUsd: 0.05 }),
		),
		/costs about \$0\.\d\d, more than the \$0\.05/,
	);
});

test("ten taps on one button make one picture", async () => {
	const mine = await outfits("robin");
	const s = await slots("robin");
	set("IMAGE_MOCK_DELAY_MS", "300");
	const all = await Promise.all(
		Array.from({ length: 10 }, () => mine.create(ask(s))),
	);
	assert.equal(new Set(all.map((o) => o.id)).size, 1);
	const [first] = all;
	assert.ok(first);
	const { spentUsd } = await money("robin");
	const done = await made("robin", first.id);
	near((await money("robin")).spentUsd, spentUsd + done.costUsd);
	// once it is there, asking again is another picture
	set("IMAGE_MOCK_DELAY_MS", "0");
	const again = await mine.create(ask(s));
	assert.notEqual(again.id, first.id);
	await made("robin", again.id);
});

test("many different outfits at once never go past the limit of the month", async () => {
	await adult("noor");
	const price = priceOf("low");
	// room for three, and not quite for a fourth
	await (await profile("noor")).changeChoices({ monthlyLimitUsd: price * 3.9 });
	const mine = await outfits("noor");
	const s = await slots("noor");
	const tops = await Promise.all(
		Array.from({ length: 9 }, (_, i) => piece("noor", "tees", `Tee ${i}`)),
	);
	set("IMAGE_MOCK_DELAY_MS", "400");
	const all = await Promise.allSettled(
		tops.map((t) => mine.create(ask({ ...s, base: t.id }))),
	);
	const kept = all.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
	assert.equal(kept.length, 3);
	for (const r of all)
		if (r.status === "rejected")
			assert.match(String(r.reason), /Your limit for this month is/);
	assert.equal((await mine.list()).length, 3);
	const held = await money("noor");
	near(held.waitingUsd + held.spentUsd, price * 3);
	for (const o of kept) await made("noor", o.id);
	set("IMAGE_MOCK_DELAY_MS", "0");
	assert.ok((await money("noor")).spentUsd <= price * 3.9);

	await (await profile("noor")).changeChoices({ monthlyLimitUsd: 0 });
	await assert.rejects(mine.create(ask(s)), /limit for pictures is 0/);
});

test("one that waits can be taken out for nothing, one that started cannot", async () => {
	const mine = await outfits("robin");
	const s = await slots("robin");
	set("PICTURES_AT_ONCE", "1");
	set("IMAGE_MOCK_DELAY_MS", "500");
	const before = (await money("robin")).spentUsd;
	const first = await mine.create(ask(s));
	const second = await mine.create(ask(s, { note: "sleeves rolled up" }));
	await startWaiting();
	assert.equal((await mine.one(first.id))?.status, "running");
	assert.equal((await mine.one(second.id))?.place, 1);
	const flat = await mine.cancel(second.id);
	assert.equal(flat.status, "flat");
	assert.equal(flat.expectedUsd, null);
	await assert.rejects(mine.cancel(first.id), /cannot be stopped/);
	const done = await made("robin", first.id);
	near((await money("robin")).spentUsd, before + done.costUsd);
	set("PICTURES_AT_ONCE", "2");
	set("IMAGE_MOCK_DELAY_MS", "0");
	// and asked for again later
	const o = await mine.makePicture({ id: second.id, agreedUsd: 1 });
	assert.equal(o.id, second.id);
	assert.equal((await made("robin", o.id)).status, "done");
});

test("taken out at the moment it starts: it is one or the other, never both", async () => {
	const mine = await outfits("robin");
	const s = await slots("robin");
	const flat = await Promise.all(
		Array.from({ length: 60 }, (_, i) =>
			mine.keep({ slots: s, note: `take ${i}`, setting: "studio" }),
		),
	);
	const seen = { out: 0, started: 0 };
	for (const [i, { id }] of flat.entries()) {
		await db
			.update(table)
			.set({ status: "queued", queuedAt: new Date(i), expectedUsd: 0.03 })
			.where(eq(table.id, id));
		const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
		// each of the two goes first in turn, by a little more or less
		const [out, taken] = await Promise.allSettled([
			wait(i % 2 ? (i % 7) * 0.4 : 0).then(() => mine.cancel(id)),
			wait(i % 2 ? 0 : (i % 5) * 0.4).then(() => claim(100)),
		]);
		assert.equal(taken.status, "fulfilled");
		const started =
			taken.status === "fulfilled" && taken.value.some((j) => j.id === id);
		assert.notEqual(started, out.status === "fulfilled", `take ${i}`);
		const [row] = await db.select().from(table).where(eq(table.id, id));
		assert.equal(row?.status, started ? "running" : "flat");
		assert.equal(row?.expectedUsd, started ? 0.03 : null);
		seen[started ? "started" : "out"]++;
		await db
			.update(table)
			.set({ status: "flat", expectedUsd: null })
			.where(eq(table.id, id));
	}
	assert.ok(seen.out && seen.started, JSON.stringify(seen));
});

test("a failure says why, costs what was billed, and can be tried again", async () => {
	const mine = await outfits("robin");
	const before = (await money("robin")).spentUsd;
	set("IMAGE_MOCK_FAIL_RATE", "1");
	const o = await mine.create(ask(await slots("robin")));
	const failed = await made("robin", o.id);
	set("IMAGE_MOCK_FAIL_RATE", "0");
	assert.equal(failed.status, "failed");
	assert.equal(failed.failure?.kind, "temporary");
	assert.equal(failed.costUsd, 0);
	near((await money("robin")).spentUsd, before);
	await mine.makePicture({ id: o.id, agreedUsd: 1 });
	assert.equal((await made("robin", o.id)).status, "done");
});

test("two servers on one database share the room there is", async () => {
	await adult("sam");
	const mine = await outfits("sam");
	const s = await slots("sam");
	const [a, b, c] = await Promise.all(
		["one", "two", "three"].map((note) => mine.keep({ ...ask(s), note })),
	);
	assert.ok(a && b && c);
	const queue = (ids: string[]) =>
		Promise.all(
			ids.map((id, i) =>
				db
					.update(table)
					.set({ status: "queued", queuedAt: new Date(i), expectedUsd: 0.03 })
					.where(eq(table.id, id)),
			),
		);
	await queue([a.id, b.id, c.id]);
	const taken = await Promise.all([claim(2), claim(2)]);
	const ids = taken.flat().map((j) => j.id);
	assert.deepEqual(new Set(ids), new Set([a.id, b.id]));
	assert.equal(ids.length, 2);

	// both servers are killed: nothing says that they live any more
	assert.equal(await sayCut(), 0);
	await db
		.update(table)
		.set({ beatAt: new Date(Date.now() - 61_000) })
		.where(eq(table.status, "running"));
	const { spentUsd } = await money("sam");
	assert.equal(await sayCut(), 2);
	const cut = await mine.one(a.id);
	assert.equal(cut?.status, "failed");
	assert.equal(cut?.failure?.kind, "cut");
	near(cut?.costUsd ?? 0, 0.03);
	near((await money("sam")).spentUsd, spentUsd + 0.06);
	// it is not made again by itself, and what waited goes on
	await startWaiting();
	assert.equal((await made("sam", c.id)).status, "done");
	assert.equal((await mine.one(a.id))?.status, "failed");
	assert.equal(await sayCut(), 0);
	await mine.makePicture({ id: a.id, agreedUsd: 1 });
	assert.equal((await made("sam", a.id)).status, "done");
});

test("a picture that was billed before the cut is not counted twice", async () => {
	const mine = await outfits("sam");
	const o = await mine.keep(ask(await slots("sam")));
	await db
		.update(table)
		.set({
			status: "running",
			expectedUsd: 0.03,
			startedAt: new Date(Date.now() - 90_000),
			beatAt: new Date(Date.now() - 70_000),
		})
		.where(eq(table.id, o.id));
	await moneyOf(await as("sam")).spent({
		what: "picture",
		about: o.id,
		model: "drawn",
		usd: 0.021,
	});
	const { spentUsd } = await money("sam");
	assert.equal(await sayCut(), 1);
	near((await money("sam")).spentUsd, spentUsd);
	near((await mine.one(o.id))?.costUsd ?? 0, 0.021);
	const rows = await db.select().from(spending).where(eq(spending.about, o.id));
	assert.equal(rows.length, 1);
});

test("another side, once more, another piece", async () => {
	const mine = await outfits("sam");
	const o = await made(
		"sam",
		(await mine.create(ask(await slots("sam"), { note: "untucked" }))).id,
	);
	const take = async (t: Parameters<typeof mine.newTake>[0]) =>
		made("sam", (await mine.newTake(t)).id);
	const back = await take({
		kind: "angle",
		id: o.id,
		angle: "back",
		agreedUsd: 1,
	});
	assert.equal(back.angle, "back");
	assert.equal(back.parentId, o.id);
	assert.equal(back.note, "untucked");
	await assert.rejects(
		mine.newTake({ kind: "angle", id: o.id, angle: "front", agreedUsd: 1 }),
		/already that view/,
	);
	const knit = await piece("sam", "knits", "Grey cardigan");
	await assert.rejects(
		mine.newTake({
			kind: "change",
			id: o.id,
			slot: "bottom",
			pieceId: knit.id,
			agreedUsd: 1,
		}),
		/does not go under bottom/,
	);
	const boots = await piece("sam", "shoes", "Brown boots");
	const changed = await take({
		kind: "change",
		id: o.id,
		slot: "shoes",
		pieceId: boots.id,
		agreedUsd: 1,
	});
	assert.equal(changed.changedSlot, "shoes");
	assert.equal(
		changed.pieces.find((p) => p.slot === "shoes")?.name,
		"Brown boots",
	);
	assert.equal(changed.pieces.length, o.pieces.length);
	const flat = await mine.keep(ask(await slots("sam")));
	await assert.rejects(
		mine.newTake({ kind: "again", id: flat.id, agreedUsd: 1 }),
		/no picture yet/,
	);
});

test("what the app does not draw is refused before anything is asked", async () => {
	const mine = await outfits("sam");
	const s = await slots("sam");
	const { spentUsd } = await money("sam");
	await assert.rejects(
		mine.create(ask(s, { note: "without clothes" })),
		/the note says “without clothes”/,
	);
	const slip = await piece("sam", "dresses", "Lingerie dress");
	await assert.rejects(
		mine.create(ask({ ...s, bottom: slip.id, base: null })),
		/Lingerie dress/,
	);
	// laid flat, nobody wears it
	assert.equal(
		(await mine.keep(ask({ ...s, bottom: slip.id, base: null }))).status,
		"flat",
	);
	assert.equal((await money("sam")).spentUsd, spentUsd);
});

test("without a key an outfit is kept flat, and no picture is pretended", async () => {
	await adult("kim");
	set("IMAGE_MOCK", "0");
	const mine = await outfits("kim");
	const s = await slots("kim");
	try {
		const m = await money("kim");
		assert.equal(m.on, false);
		await assert.rejects(mine.create(ask(s)), /no key for pictures/);
		const flat = await mine.keep(ask(s));
		assert.equal(flat.status, "flat");
		assert.equal(flat.picture, null);
		await assert.rejects(
			mine.makePicture({ id: flat.id, agreedUsd: 1 }),
			/no key for pictures/,
		);
	} finally {
		set("IMAGE_MOCK", "1");
	}
});

test("a dollar is written one way, to the cent, and agreed to the cent", () => {
	assert.equal(usd(0.079), "$0.08");
	assert.equal(usd(3), "$3.00");
	assert.equal(usd(0.0004), "less than $0.01");
	assert.equal(usdLeft(2.921), "$2.92");
	assert.equal(usdLeft(0.079), "$0.07");
	// "about $0.06" was read, and 0.06 agreed
	assert.equal(isMore(0.063, 0.06), false);
	assert.equal(isMore(0.079, 0.06), true);
});
