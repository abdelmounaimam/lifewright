// What is asked of the picture services, and what is counted from their answers, against answers written here: the
// network is taken away, so nothing is ever asked of a real one.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { eq } from "drizzle-orm";

import { outfits as table, spending, stylings } from "#/db/schema";
import { people } from "#/server/people.test-util";

type Asked = { url: string; key: string | null; body: string | FormData };
let asked: Asked[] = [];
let answer: (a: Asked) => Response | Promise<Response> = () => {
	throw new Error("nothing was expected");
};
globalThis.fetch = async (input, init) => {
	const headers = new Headers(init?.headers);
	const a = {
		url: input as string,
		key: headers.get("x-goog-api-key") ?? headers.get("authorization"),
		body: init?.body as string | FormData,
	};
	asked.push(a);
	return answer(a);
};

const {
	as,
	server,
	adult,
	slots,
	piece,
	photo,
	profile,
	outfits,
	made,
	rack,
	close,
} = await people(["robin", "noor"], {
	IMAGE_MOCK: "0",
	GEMINI_API_KEY: "a-test-key",
});
const { LOOK_USD, moneyOf } = await import("./money.server");
const { stylingOf } = await import("#/friends/styling.server");
after(close);

const set = (name: string, value: string) => {
	// oxlint-disable-next-line eslint/no-restricted-properties -- a test sets what the app will read
	process.env[name] = value;
};
const { drawOutfit } = await import("#/demo/drawings.server");
const drawn = await drawOutfit([{ category: "coats", hex: "#554433" }], {
	outerOpen: false,
	angle: "front",
	street: false,
});
const db = await server.getDb();

type Part = {
	text?: string;
	inlineData?: { data: string };
	imageMetadata?: { referenceType: string };
};
type Body = {
	contents: { parts: Part[] }[];
	generationConfig: {
		imageConfig?: { imageSize: string; aspectRatio?: string };
	};
};
const bodyOf = (a: Asked | undefined) => JSON.parse(a?.body as string) as Body;
const isDrawing = (a: Asked) =>
	a.url.includes("gemini-nano-banana-3:generateContent");
const reading = (value: unknown) =>
	Response.json({
		candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }],
		usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200 },
	});
const BOXES = {
	boxes: ["1", "2", "3"].map((id, i) => ({
		id,
		box_2d: [100 + 300 * i, 300, 300 + 300 * i, 700],
	})),
};
const picture = () =>
	Response.json({
		candidates: [
			{
				content: {
					parts: [
						{
							thought: true,
							inlineData: { mimeType: "image/png", data: "sketch" },
						},
						{
							inlineData: {
								mimeType: "image/jpeg",
								data: drawn.toString("base64"),
							},
						},
					],
				},
			},
		],
		usageMetadata: {
			promptTokenCount: 6000,
			candidatesTokenCount: 1200,
			thoughtsTokenCount: 300,
			candidatesTokensDetails: [{ modality: "IMAGE", tokenCount: 1135 }],
		},
	});
const near = (a: number, b: number) =>
	assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
const spent = async () => (await moneyOf(await as("robin")).read()).spentUsd;
const ask = async (quality: "low" | "medium" = "low") => ({
	slots: await slots("robin"),
	note: "",
	setting: "studio" as const,
	quality,
	agreedUsd: 1,
});

test("a photo is checked once, small, and counted", async () => {
	await adult("robin");
	const mine = await profile("robin");
	answer = () =>
		reading({ ok: false, reason: "Step back a little.", adult: true });
	const p = await mine.addPhoto(1, await photo());
	assert.equal(p.photos[0]?.check?.status, "refused");
	assert.equal(p.photos[0]?.check?.reason, "Step back a little.");
	// a refused photo is not sent, until the person keeps it
	assert.equal(p.mode, "mannequin");
	assert.equal((await mine.keepPhoto(1)).mode, "face");
	assert.equal(asked.length, 1);
	assert.equal(asked[0]?.key, "a-test-key");
	assert.ok((await spent()) > 0);
});

test("a photo of someone who does not look like an adult is not kept, whatever is tapped", async () => {
	const mine = await profile("robin");
	const before = (await mine.read()).photos;
	const { spentUsd } = await moneyOf(await as("robin")).read();
	for (const ok of [true, false]) {
		answer = () => reading({ ok, reason: "Blurry.", adult: false });
		for (const slot of [1, 3])
			await assert.rejects(
				mine.addPhoto(slot, await photo()),
				/does not look like an adult/,
			);
	}
	await mine.keepPhoto(3);
	assert.deepEqual((await mine.read()).photos, before);
	// it was looked at, so it was paid
	assert.ok((await spent()) > spentUsd);
});

test("a photo that is being looked at does not come back after a removal", async () => {
	await adult("noor");
	const mine = await profile("noor");
	/** Adds one, and removes `slots` once the service was asked about it. */
	const during = async (...removed: number[]) => {
		answer = async () => {
			await mine.removePhotos(removed);
			return reading({ ok: true, reason: "", adult: true });
		};
		return mine.addPhoto(1, await photo());
	};
	await assert.rejects(during(1, 2, 3, 4), /it was not kept/);
	assert.equal((await mine.read()).mode, "mannequin");
	assert.deepEqual(await (await as("noor")).files.list(), []);
	// another place was not asked to go
	assert.equal((await during(3)).mode, "face");
	await mine.removePhotos([1]);
});

test("a picture sends the photos in the order of the prompt, and counts what was used", async () => {
	const o = await ask();
	const coat = await (
		await rack("robin")
	).addPhoto((await piece("robin", "coats", "Long coat")).id, await photo());
	asked = [];
	answer = (a) => (isDrawing(a) ? picture() : reading(BOXES));
	const before = await spent();
	const done = await made(
		"robin",
		(
			await (
				await outfits("robin")
			).create({ ...o, slots: { ...o.slots, outer: coat.id } })
		).id,
	);
	assert.equal(done.status, "done", done.failure?.message);
	assert.equal(done.mode, "face");
	const [drawing, markers] = asked;
	assert.equal(asked.length, 2);
	const { contents, generationConfig } = bodyOf(drawing);
	const parts = contents[0]?.parts ?? [];
	assert.deepEqual(
		parts.map((p) => (p.inlineData ? "picture" : p.text?.slice(0, 8))),
		["Image 1:", "picture", "Image 2:", "picture", "Create a"],
	);
	assert.match(parts.at(-1)?.text ?? "", /- Image 2 \(coat/);
	assert.deepEqual(generationConfig.imageConfig, {
		aspectRatio: "2:3",
		imageSize: "1K",
	});
	assert.match(bodyOf(markers).contents[0]?.parts[1]?.text ?? "", /Long coat/);
	// 1135 tokens of picture, the rest of what came out as text, and the reading of the markers
	const expected = 6000 * 1.5e-6 + 1135 * 30e-6 + 365 * 7.5e-6;
	const [rowOf] = await db
		.select()
		.from(spending)
		.where(eq(spending.about, done.id));
	near(rowOf?.usd ?? 0, expected);
	near(await spent(), before + done.costUsd);
	assert.ok(done.costUsd > expected);
	assert.equal(done.hotspots.filter((h) => h.x === 0.5).length > 0, true);
});

test("one piece is changed under a mask, in the picture as it is", async () => {
	const mine = await outfits("robin");
	const from = (await mine.list()).find((o) => o.picture);
	assert.ok(from);
	const boots = await piece("robin", "shoes", "Brown boots");
	asked = [];
	answer = (a) => (isDrawing(a) ? picture() : reading(BOXES));
	const { id } = await mine.newTake({
		kind: "change",
		id: from.id,
		slot: "shoes",
		pieceId: boots.id,
		agreedUsd: 1,
	});
	assert.equal((await made("robin", id)).status, "done");
	// where the shoes are now, the picture, then the markers of the new one
	assert.equal(asked.length, 3);
	assert.match(
		bodyOf(asked[0]).contents[0]?.parts[1]?.text ?? "",
		/whole shoes.*/,
	);
	const { contents, generationConfig } = bodyOf(asked[1]);
	assert.deepEqual(
		contents[0]?.parts.flatMap((p) => p.imageMetadata?.referenceType ?? []),
		["BASE_IMAGE", "MASK"],
	);
	assert.deepEqual(generationConfig.imageConfig, { imageSize: "2K" });
	// nothing found where the piece should be: no picture is paid
	asked = [];
	answer = () => reading({ boxes: [] });
	const lost = await mine.newTake({
		kind: "change",
		id: from.id,
		slot: "shoes",
		pieceId: boots.id,
		agreedUsd: 1,
	});
	assert.equal((await made("robin", lost.id)).status, "failed");
	assert.equal(asked.filter(isDrawing).length, 0);
});

test("a refusal costs what was billed, a cut line its whole price, and neither is asked twice", async () => {
	const mine = await outfits("robin");
	const run = async () => {
		asked = [];
		return made("robin", (await mine.create(await ask())).id);
	};
	answer = () =>
		Response.json({
			candidates: [{ finishReason: "IMAGE_SAFETY" }],
			usageMetadata: { promptTokenCount: 2000 },
		});
	const refused = await run();
	assert.equal(refused.failure?.kind, "refused");
	near(refused.costUsd, 2000 * 1.5e-6);
	assert.match(
		refused.failure?.message ?? "",
		/billed less than \$0\.01 for this/,
	);
	assert.equal(asked.length, 1);

	answer = () => {
		throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
	};
	const before = await spent();
	const cut = await run();
	assert.equal(cut.failure?.kind, "uncertain");
	assert.match(cut.failure?.message ?? "", /may have billed.*is counted/);
	assert.equal(asked.length, 1);
	const [r] = await db.select().from(table).where(eq(table.id, cut.id));
	near(cut.costUsd, r?.expectedUsd ?? -1);
	near(await spent(), before + cut.costUsd);

	answer = () => {
		throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
	};
	assert.equal((await run()).costUsd, 0);
	answer = () =>
		Response.json({ error: { message: "API key not valid" } }, { status: 400 });
	const key = await run();
	assert.equal(key.failure?.kind, "key");
	assert.equal(key.costUsd, 0);
	// what the service wrote never reaches a screen
	assert.ok(!JSON.stringify(key).includes("API key not valid"));
});

/** An answer that starts and never ends. */
const cutShort = () =>
	new Response(
		new ReadableStream({
			start(to) {
				to.enqueue(new TextEncoder().encode('{"candidates":['));
				setTimeout(() => to.error(new TypeError("terminated")), 5);
			},
		}),
	);
const noUsage = async (res: Response) =>
	Response.json({
		...((await res.json()) as object),
		usageMetadata: undefined,
		usage: undefined,
	});
/** What was counted for one more picture, and whether it is known to be right. */
async function counted() {
	const before = await spent();
	const o = await made(
		"robin",
		(await (await outfits("robin")).create(await ask())).id,
	);
	const bills = await db
		.select()
		.from(spending)
		.where(eq(spending.about, o.id));
	near((await spent()) - before, o.costUsd);
	const bill = bills.find((b) => b.what === "picture");
	return { o, bill, markers: bills.find((b) => b.what === "markers") };
}

test("an answer that is cut, or says no price, is counted at the price that was expected", async () => {
	const { priceUsd } = await moneyOf(await as("robin")).read();
	answer = cutShort;
	const cut = await counted();
	assert.equal(cut.o.failure?.kind, "uncertain");
	near(cut.bill?.usd ?? 0, priceUsd.low);
	assert.equal(cut.bill?.uncertain, true);

	// the picture is there: it is given, and it was billed
	answer = (a) => noUsage(isDrawing(a) ? picture() : reading(BOXES));
	const quiet = await counted();
	assert.equal(quiet.o.status, "done");
	near(quiet.bill?.usd ?? 0, priceUsd.low);
	assert.equal(quiet.bill?.uncertain, true);
	near(quiet.markers?.usd ?? 0, LOOK_USD);
	assert.equal(quiet.markers?.uncertain, true);

	// turned down without a price: it says why, and counts it too
	answer = () => Response.json({ promptFeedback: { blockReason: "SAFETY" } });
	const refused = await counted();
	assert.equal(refused.o.failure?.kind, "refused");
	near(refused.o.costUsd, priceUsd.low);
});

test("a reading that does not end is counted, and says that it may be paid", async () => {
	for (const late of [
		() => {
			throw Object.assign(new Error("late"), { name: "TimeoutError" });
		},
		cutShort,
		() => noUsage(reading("not what was asked")),
	]) {
		answer = late;
		const before = await spent();
		const draft = await (await rack("robin")).draftFromPicture(await photo());
		near(draft.costUsd, LOOK_USD);
		near(await spent(), before + LOOK_USD);
		assert.match(draft.problem ?? "", /may have billed.*\$0\.01 is counted/);
	}
	const month = await moneyOf(await as("robin")).read();
	assert.equal(month.waitingUsd, 0);
});

/** Pictures of noor hold both places until the end is called: from then on, what is asked is what waited behind. */
async function held() {
	await adult("noor");
	let free = () => {};
	const gate = new Promise<void>((r) => {
		free = r;
	});
	answer = async (a) => {
		if (!isDrawing(a)) return reading(BOXES);
		await gate;
		return picture();
	};
	const theirs = await outfits("noor");
	const s = await slots("noor");
	const first = await Promise.all(
		["one", "two"].map((note) =>
			theirs.create({
				slots: s,
				note,
				setting: "studio",
				quality: "low",
				agreedUsd: 1,
			}),
		),
	);
	return async () => {
		asked = [];
		free();
		for (const o of first) await made("noor", o.id);
	};
}
test("the words are read again on what is sent, just before it is", async () => {
	const mine = await profile("robin");
	const go = await held();
	const o = await (
		await outfits("robin")
	).create({
		...(await ask()),
		setting: "street",
	});
	await mine.changeChoices({ street: "with a nude woman behind" });
	await go();
	const refused = await made("robin", o.id);
	assert.equal(refused.failure?.kind, "not_drawn");
	assert.equal(refused.costUsd, 0);
	assert.equal(asked.filter(isDrawing).length, 0);
	await mine.changeChoices({ street: "" });

	// the outfit keeps the name the piece had: it is that name which would be sent
	asked = [];
	const kept = await piece("robin", "tees", "Lace lingerie");
	const flat = await (
		await outfits("robin")
	).keep({
		slots: { ...(await slots("robin")), base: kept.id },
		note: "",
		setting: "studio",
	});
	await (await rack("robin")).change(kept.id, { name: "Plain top" });
	await assert.rejects(
		(await outfits("robin")).makePicture({ id: flat.id, agreedUsd: 1 }),
		/“Lace lingerie”/,
	);
	assert.equal(asked.length, 0);
});

test("whoever is not dressed any more is not drawn: what waited is flat again, for nothing", async () => {
	const robin = stylingOf(await as("robin"));
	const noor = stylingOf(await as("noor"));
	const accept = async () => {
		await robin.ask("noor");
		const link = (await noor.read()).received[0]?.linkId ?? "";
		await noor.answer(link, true);
		return link;
	};
	const forRobin = async (note: string) =>
		(await outfits("noor")).create({
			...(await ask()),
			note,
			forOwner: "robin",
		});
	const waiting = async () =>
		(await moneyOf(await as("noor")).read()).waitingUsd;
	const link = await accept();
	const go = await held();
	const before = await waiting();
	const o = await forRobin("one");
	assert.ok((await waiting()) > before);
	await robin.end(link);
	near(await waiting(), before);
	assert.equal((await (await outfits("robin")).one(o.id))?.status, "flat");
	await go();

	// ended at the very moment it starts: the permission is asked again before a photo is read
	const again = await accept();
	const goOn = await held();
	const late = await forRobin("two");
	await db
		.update(stylings)
		.set({ status: "ended" })
		.where(eq(stylings.id, again));
	await goOn();
	const now = await made("robin", late.id);
	assert.equal(now.status, "flat");
	assert.equal(now.expectedUsd, null);
	const [row] = await db.select().from(table).where(eq(table.id, late.id));
	assert.equal(row?.expectedUsd, null);
	assert.equal(asked.filter(isDrawing).length, 0);
});

test("with OpenAI: its own key and sizes, and no piece changed alone", async () => {
	set("AI_PROVIDER", "openai");
	set("OPENAI_API_KEY", "another-test-key");
	asked = [];
	answer = (a) =>
		a.url.endsWith("/images/edits")
			? Response.json({
					data: [{ b64_json: drawn.toString("base64") }],
					usage: {
						input_tokens_details: { text_tokens: 900, image_tokens: 2000 },
						output_tokens: 1600,
					},
				})
			: Response.json({
					output: [
						{
							type: "message",
							content: [{ type: "output_text", text: JSON.stringify(BOXES) }],
						},
					],
					usage: { input_tokens: 1000, output_tokens: 200 },
				});
	const mine = await outfits("robin");
	const done = await made("robin", (await mine.create(await ask("medium"))).id);
	assert.equal(done.status, "done", done.failure?.message);
	const [first] = asked;
	assert.equal(first?.key, "Bearer another-test-key");
	const form = first?.body as FormData;
	assert.equal(form.get("size"), "1024x1536");
	assert.equal(form.getAll("image[]").length, 1);
	near(
		done.costUsd,
		900 * 5e-6 + 2000 * 8e-6 + 1600 * 30e-6 + 1000 * 1e-6 + 200 * 5e-6,
	);
	const boots = await piece("robin", "shoes", "Black boots");
	await assert.rejects(
		mine.newTake({
			kind: "change",
			id: done.id,
			slot: "shoes",
			pieceId: boots.id,
			agreedUsd: 1,
		}),
		/needs a Google key/,
	);
});

test("with OpenAI too, what says no price is counted at the price that was expected", async () => {
	const { priceUsd } = await moneyOf(await as("robin")).read();
	answer = (a) =>
		Response.json(
			a.url.endsWith("/images/edits")
				? { data: [{ b64_json: drawn.toString("base64") }] }
				: { output: [] },
		);
	const { o, bill, markers } = await counted();
	assert.equal(o.status, "done");
	near(bill?.usd ?? 0, priceUsd.low);
	assert.equal(bill?.uncertain, true);
	near(markers?.usd ?? 0, LOOK_USD);
	assert.equal(
		(JSON.parse(asked.at(-1)?.body as string) as { model: string }).model,
		"gpt-6.1-terra",
	);
});
