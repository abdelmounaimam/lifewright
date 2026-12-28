// The photos of a person: never before they said they are an adult, theirs alone, and really gone when removed.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { eq } from "drizzle-orm";
import sharp from "sharp";

import { people } from "#/server/people.test-util";

const {
	server,
	as,
	adult,
	profile,
	outfits,
	rack,
	piece,
	slots,
	photo,
	cookie,
	assistant,
	close,
} = await people(["robin", "noor", "sam"]);
const { Route: upload } = await import("#/routes/api/upload");
const { Route: pictures } = await import("#/routes/api/pictures.$id");
after(close);

type Handler = (o: {
	request: Request;
	params: Record<string, string>;
}) => Promise<Response>;
const handler = (route: unknown, method: string) =>
	(route as { options: { server: { handlers: Record<string, Handler> } } })
		.options.server.handlers[method] as Handler;
const get = (who: string, id: string, q = "", more = {}) =>
	handler(
		pictures,
		"GET",
	)({
		request: new Request(`http://localhost/api/pictures/${id}${q}`, {
			headers: { cookie: cookie(who), ...more },
		}),
		params: { id },
	});
const bytes = await photo();
const post = (who: string, q: string, body: Uint8Array = bytes) =>
	handler(
		upload,
		"POST",
	)({
		request: new Request(`http://localhost/api/upload?${q}`, {
			method: "POST",
			headers: { cookie: cookie(who), "content-type": "image/jpeg" },
			body: new Uint8Array(body),
		}),
		params: {},
	});
const files = async (owner: string) => {
	const { storedFiles } = server.tables;
	return (await as(owner)).db
		.select()
		.from(storedFiles)
		.where(eq(storedFiles.owner, owner));
};

test("no photo and no picture before they say they are 18 or over", async () => {
	const mine = await profile("sam");
	await assert.rejects(mine.addPhoto(1, bytes), /18 or over/);
	const refused = await post("sam", "to=reference&slot=1");
	assert.equal(refused.status, 400);
	assert.match(((await refused.json()) as { error: string }).error, /18/);
	assert.equal((await files("sam")).length, 0);
	await assert.rejects(
		(await outfits("sam")).create({
			slots: await slots("sam"),
			note: "",
			setting: "studio",
			quality: "low",
			agreedUsd: 1,
		}),
		/18 or over/,
	);
	assert.deepEqual(await (await outfits("sam")).list(), []);
	const { adultDay } = await mine.confirmAdult();
	assert.equal(adultDay, (await as("sam")).today);
	await mine.changeChoices({ monthlyLimitUsd: 5 });
	assert.equal((await post("sam", "to=reference&slot=1")).status, 200);
});

test("the photos say how the person is drawn", async () => {
	await adult("robin");
	const mine = await profile("robin");
	assert.equal((await mine.read()).mode, "mannequin");
	assert.equal((await mine.addPhoto(1, bytes)).mode, "face");
	const both = await mine.addPhoto(3, bytes);
	assert.equal(both.mode, "full");
	assert.equal(both.photos[0]?.check?.status, "passed");
	await assert.rejects(mine.addPhoto(5, bytes), /four photos/);
});

test("a photo is shown to its owner and to nobody else", async () => {
	const id = (await (await profile("robin")).read()).photos[0]?.picture?.id;
	assert.ok(id);
	const own = await get("robin", id, "?w=160");
	assert.equal(own.status, 200);
	assert.equal(own.headers.get("content-type"), "image/webp");
	assert.equal((await get("noor", id, "?w=160")).status, 404);
	assert.equal((await get("noor", id, "?w=160&of=robin")).status, 404);
	assert.equal((await get("noor", id)).status, 404);
});

test("a photo that is removed leaves the database for good", async () => {
	const mine = await profile("robin");
	const id = (await mine.read()).photos[0]?.picture?.id as string;
	// the same file in two places stays until the last one goes
	const one = await mine.removePhotos([1]);
	assert.equal(one.mode, "body");
	assert.equal((await get("robin", id, "?w=160")).status, 200);
	// the same picture on a piece goes with it
	const tee = await piece("robin", "tees", "Plain tee");
	await (await rack("robin")).addPhoto(tee.id, bytes);
	const gone = await mine.removePhotos([1, 2, 3, 4]);
	const bare = await (await rack("robin")).piece(tee.id);
	assert.deepEqual(bare?.colours[0]?.photos, []);
	assert.equal(gone.mode, "mannequin");
	assert.equal((await files("robin")).length, 0);
	assert.equal((await get("robin", id, "?w=160")).status, 404);
	assert.equal((await get("robin", id)).status, 404);
});

test("what is said of a removed photo is true: the app, the backups, the history", async () => {
	const mine = await profile("sam");
	await mine.addPhoto(1, bytes);
	const { text } = await assistant("sam", "remove_my_photos");
	assert.match(text, /gone from the app/);
	assert.match(text, /backups already made still have them/);
	assert.match(text, /pnpm lw backup wardrobe/);
	assert.match(text, /history still has the photos/);
	assert.match((await assistant("sam", "remove_my_photos")).text, /no photo/);
});

const other = await sharp(bytes).flip().toBuffer();

test("a picture is asked again each time, and one that was erased is not shown", async () => {
	const mine = await profile("sam");
	const id = (await mine.addPhoto(1, other)).photos[0]?.picture?.id ?? "";
	const first = await get("sam", id, "?w=160");
	assert.equal(first.headers.get("cache-control"), "private, no-cache");
	const known = { "if-none-match": first.headers.get("etag") ?? "" };
	assert.equal((await get("sam", id, "?w=160", known)).status, 304);
	assert.equal((await get("robin", id, "?w=160", known)).status, 404);
	await mine.removePhotos([1]);
	assert.equal((await get("sam", id, "?w=160", known)).status, 404);
});

test("only what is sent changes, and nobody reads the profile of someone else", async () => {
	const mine = await profile("robin");
	await mine.change({ measurements: { heightCm: 178 }, sizes: { top: "M" } });
	const after = await mine.change({ measurements: { weightKg: 71 } });
	assert.equal(after.measurements.heightCm, 178);
	assert.equal(after.measurements.weightKg, 71);
	assert.equal(after.sizes.top, "M");
	const theirs = await (await profile("noor")).read();
	assert.equal(theirs.measurements.heightCm, null);
	assert.equal(theirs.adultDay, null);
	await mine.changeChoices({ monthlyLimitUsd: 12 });
	assert.equal((await mine.choices()).monthlyLimitUsd, 12);
	assert.equal((await (await profile("noor")).choices()).monthlyLimitUsd, null);
});
