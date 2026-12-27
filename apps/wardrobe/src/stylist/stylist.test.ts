// The stylist on its written answers (FAKE_LLM=1): the real tools, cards, limits and rows run on them.

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { costOf } from "@lifewright/chat";
import type { KnowledgePack } from "@lifewright/core/knowledge";
import { eq } from "drizzle-orm";

import { stylistMessages, stylistRuns } from "#/db/schema";
import { people, refuseAll } from "#/server/people.test-util";

import type { StylistBlock, StylistEvent, StylistThread } from "./contract";

const TOKEN = "t".repeat(40);
const { server, as, adult, piece, made, outfits, rack, cookie, close } =
	await people(["robin", "noor", "sam"], { BACKUP_TOKEN: TOKEN });
const { stylistOf } = await import("./stylist.server");
const { spentToday } = await import("./run.server");
const { toolsOf } = await import("./tools.server");
const { person } = await import("./rules");
const { moneyOf, priceOf } = await import("#/pictures/money.server");
const { profileOf } = await import("#/profile/profile.server");
const { Route } = await import("#/routes/api/stylist-run");
after(close);
const set = (name: string, value: string) => {
	// oxlint-disable-next-line eslint/no-restricted-properties -- a test sets what the app will read
	process.env[name] = value;
};
const db = await server.getDb();
const mine = async (owner = "robin") => stylistOf(await as(owner));
await adult("robin", "noor");
for (const owner of ["robin", "noor"]) {
	await piece(owner, "shoes", "Plain sneakers", { price: 80 });
	for (const n of ["Straight", "Wide", "Pleated"])
		await piece(owner, "trousers", `${n} trousers`, { price: 60 });
	await piece(owner, "tees", "Plain tee", { price: 20, owned: true });
}

const settled = async (t: StylistThread, owner = "robin") => {
	for (let i = 0; i < 400; i++) {
		const now = await (await mine(owner)).thread(t.conversation.id);
		if (now && !now.run) return now;
		await new Promise((r) => setTimeout(r, 20));
	}
	throw new Error("the answer never ended");
};
const say = async (text: string, conversationId?: string, owner = "robin") =>
	settled(await (await mine(owner)).send({ text, conversationId }), owner);
const last = (t: StylistThread) => t.messages.at(-1)?.blocks ?? [];
const block = <T extends StylistBlock["type"]>(t: StylistThread, type: T) =>
	last(t).find((b) => b.type === type) as
		| Extract<StylistBlock, { type: T }>
		| undefined;

test("one question first, then a look from the rack; the question is answered", async () => {
	const first = await say("Something for the office");
	const ask = block(first, "ask");
	assert.equal(ask?.choices.length, 4);
	assert.equal(ask?.answer, null);
	assert.equal(last(first).at(-1)?.type, "ask");
	const service = await mine();
	const next = await settled(
		await service.send({
			text: "Work",
			conversationId: first.conversation.id,
			answers: ["Work"],
		}),
	);
	const answered = next.messages[1]?.blocks.find((b) => b.type === "ask");
	assert.deepEqual(answered?.type === "ask" && answered.answer, ["Work"]);
	const [look] = next.looks;
	assert.equal(look?.items.length, 3);
	// what they own is not to buy
	assert.deepEqual(look?.total, {
		amount: 140,
		currency: look?.items[0]?.currency,
	});
	assert.ok(block(next, "look"));
	assert.ok(
		last(next)
			.filter((b) => b.type === "step")
			.every((b) => b.type === "step" && b.status === "done"),
	);
	assert.equal(next.conversation.title, "Something for the office");
	assert.equal(
		(await service.home()).conversations[0]?.id,
		next.conversation.id,
	);
	// it proposed, and made nothing
	assert.deepEqual(await (await outfits("robin")).list(), []);
});

test("a look is kept flat for nothing, then tried, once however many taps", async () => {
	const service = await mine();
	const [c] = (await service.home()).conversations;
	const thread = await service.thread(c?.id ?? "");
	const id = thread?.looks[0]?.id ?? "";
	const flat = await service.keepLook(id);
	assert.equal(flat.status, "flat");
	assert.equal((await service.keepLook(id)).id, flat.id);
	const taps = await Promise.all(
		Array.from({ length: 5 }, () =>
			service.tryLook({ id, quality: "low", agreedUsd: 1 }),
		),
	);
	assert.deepEqual(new Set(taps.map((o) => o.id)), new Set([flat.id]));
	await made("robin", flat.id);
	assert.equal((await (await outfits("robin")).list()).length, 1);
	assert.equal(
		(await service.thread(c?.id ?? ""))?.looks[0]?.outfitId,
		flat.id,
	);
});

test("a board is made whole or not at all, then voted, and the stylist answers the vote", async () => {
	const service = await mine();
	const t = await say("Give me several options");
	const board = t.series[0];
	assert.ok(board);
	assert.equal(board.tiles.length, 3);
	const price = priceOf("low");
	const marks = {
		id: board.id,
		liked: [board.tiles[0]?.id ?? "", board.tiles[2]?.id ?? ""],
		disliked: [board.tiles[1]?.id ?? ""],
		podium: [board.tiles[2]?.id ?? ""],
	};
	await assert.rejects(service.voteSeries(marks), /heart or a cross/);
	await assert.rejects(
		service.trySeries({ id: board.id, quality: "low", agreedUsd: price }),
		/This board costs about/,
	);
	// room for two of the three: none is made
	const me = await as("robin");
	const { spentUsd } = await moneyOf(me).read();
	const profile = profileOf(me);
	await profile.changeChoices({ monthlyLimitUsd: spentUsd + price * 2.5 });
	const before = (await (await outfits("robin")).list()).length;
	await assert.rejects(
		service.trySeries({ id: board.id, quality: "low", agreedUsd: 1 }),
		/Your limit for this month/,
	);
	assert.equal((await (await outfits("robin")).list()).length, before);
	await profile.changeChoices({ monthlyLimitUsd: 5 });

	set("IMAGE_MOCK_DELAY_MS", "150");
	// one at a time in this database: the second finds everything on its way
	const [now] = await Promise.all([
		service.trySeries({ id: board.id, quality: "low", agreedUsd: 1 }),
		service.trySeries({ id: board.id, quality: "low", agreedUsd: 1 }),
	]);
	assert.equal(now.status, "generating");
	const all = await (await outfits("robin")).list();
	assert.equal(all.length, before + 3);
	await assert.rejects(service.voteSeries(marks), /Wait until every picture/);
	for (const o of all) await made("robin", o.id);
	set("IMAGE_MOCK_DELAY_MS", "0");

	await assert.rejects(
		service.voteSeries({ ...marks, podium: marks.disliked }),
		/podium is made of what you liked/,
	);
	const voted = await settled(await service.voteSeries(marks));
	assert.equal(voted.series[0]?.status, "voted");
	const receipt = voted.messages.at(-2)?.blocks[0];
	assert.deepEqual(
		receipt?.type === "vote" && receipt.tiles.map((x) => x.result),
		["liked", "disliked", "gold"],
	);
	assert.equal(
		block(voted, "pick")?.outfitId,
		voted.looks.find((l) => l.id === board.tiles[2]?.lookId)?.outfitId,
	);
	await assert.rejects(service.voteSeries(marks), /have voted/);
	await assert.rejects(
		service.trySeries({ id: board.id, quality: "low", agreedUsd: 1 }),
		/have voted/,
	);
});

test("a taste is noted once, with its way back, and never a body", async () => {
	const service = await mine();
	const t = await say("Never skinny trousers");
	const note = block(t, "note");
	assert.equal(note?.text, "Never skinny trousers");
	assert.equal((await service.notes()).length, 1);
	await assert.rejects(
		service.addNote("never SKINNY trousers"),
		/noted already/,
	);
	await assert.rejects(service.addNote("I am 178 cm"), /never about a body/);
	await assert.rejects(service.addNote("x".repeat(121)), /120 characters/);
	await service.removeNote(note?.noteId ?? "");
	assert.deepEqual(await service.notes(), []);
	await service.restoreNote(note?.noteId ?? "");
	assert.equal((await service.notes()).length, 1);
});

test("off the subject: one line, no tool", async () => {
	const t = await say("Write my cv");
	assert.deepEqual(
		last(t).map((b) => b.type),
		["text"],
	);
});

test("one answer at a time, stopped by the person, and followed from anywhere", async () => {
	set("FAKE_LLM_DELAY_MS", "60");
	const service = await mine();
	const t = await service.send({ text: "Give me several options" });
	assert.ok(t.run);
	assert.equal(t.conversation.running, true);
	await assert.rejects(
		service.send({ text: "And?", conversationId: t.conversation.id }),
		/still answering/,
	);
	const follow = async (who: string, after = 0) =>
		(
			Route as unknown as {
				options: {
					server: {
						handlers: { GET: (o: { request: Request }) => Promise<Response> };
					};
				};
			}
		).options.server.handlers.GET({
			request: new Request(
				`http://localhost/api/stylist-run?run=${t.run?.id}&after=${after}`,
				{ headers: { cookie: cookie(who) } },
			),
		});
	assert.equal((await follow("noor")).status, 404);
	const stream = follow("robin");
	await new Promise((r) => setTimeout(r, 200));
	await service.stop(t.run.id);
	const events = (await (await stream).text())
		.split("\n")
		.flatMap((l) => (l.trim() ? [JSON.parse(l) as StylistEvent] : []));
	assert.deepEqual(
		events.map((e) => e.seq),
		events.map((_, i) => i + 1),
	);
	const end = events.at(-1);
	assert.equal(end?.type === "run" && end.run.status, "stopped");
	const now = await settled(t);
	assert.equal(block(now, "notice")?.kind, "stopped");
	// after the end, one event says how it ended
	const late = JSON.parse(
		(await (await follow("robin", 99)).text()).trim(),
	) as StylistEvent;
	assert.equal(late.type === "run" && late.run.status, "stopped");
	set("FAKE_LLM_DELAY_MS", "0");
	// and the conversation goes on
	assert.ok(last(await say("Another one", t.conversation.id)).length);
});

test("an answer that a restart cut is said to be cut, and holds nothing", async () => {
	const t = await say("Something for a dinner");
	const [run] = await db
		.select()
		.from(stylistRuns)
		.where(eq(stylistRuns.conversationId, t.conversation.id));
	assert.ok(run);
	await db
		.update(stylistRuns)
		.set({ status: "running", finishedAt: null })
		.where(eq(stylistRuns.id, run.id));
	await db
		.update(stylistMessages)
		.set({
			blocks: [
				{
					type: "step",
					tool: "search_rack",
					label: "Looking",
					status: "running",
				},
			],
		})
		.where(eq(stylistMessages.id, run.messageId));
	const cut = await (await mine()).thread(t.conversation.id);
	assert.equal(cut?.run, null);
	assert.deepEqual(
		cut?.messages.at(-1)?.blocks.map((b) => b.type),
		["step", "notice"],
	);
	assert.equal(block(cut as StylistThread, "notice")?.kind, "interrupted");
	assert.ok(last(await say("Again", t.conversation.id)).length);
});

test("the tools refuse what is not on the rack, and show only links that came from somewhere", async () => {
	const blocks: StylistBlock[] = [];
	const { conversation } = await say("Hello");
	const tools = toolsOf(
		{
			me: await as("robin"),
			conversationId: conversation.id,
			block: (b) => blocks.push(b),
			emit: () => {},
			links: new Map([["https://shop.test/coat", "A coat"]]),
			asked: false,
		},
		[],
	);
	const run = async (name: string, args: object) => {
		const t = tools.find((x) => x.name === name);
		assert.ok(t, name);
		return t.run(args as never);
	};
	assert.ok(!tools.some((t) => t.name.startsWith("knowledge")));
	const { pieces } = await (await rack("robin")).read();
	const id = (name: string) => ({
		piece_id: pieces.find((p) => p.name === name)?.id ?? "",
	});
	const theirs = (await (await rack("noor")).read()).pieces[0];
	const propose = (slots: object) =>
		run("propose_outfit", { slots, outer_open: true, why: "Because." });
	const shoes = id("Plain sneakers");
	const bottom = id("Wide trousers");
	const base = id("Plain tee");
	for (const [slots, why] of [
		[{ shoes, bottom }, /needs a base layer or a knit/],
		[{ shoes, bottom, base: bottom }, /goes under bottom, not under base/],
		[{ shoes, bottom, base: { piece_id: theirs?.id } }, /is not on the rack/],
		[{ shoes, bottom, base: { ...base, colour: "pink" } }, /no colour pink/],
	] as const) {
		const { text, error } = await propose(slots);
		assert.ok(error);
		assert.match(text, why);
	}
	assert.equal(blocks.length, 0);
	assert.ok(!(await propose({ shoes, bottom, base })).error);

	assert.ok(
		(await run("show_links", { links: [{ url: "https://made.up/", why: "" }] }))
			.error,
	);
	await run("show_links", {
		links: [
			{ url: "https://shop.test/coat", why: "Warm" },
			{ url: "https://made.up/", why: "" },
		],
	});
	const links = blocks.at(-1);
	assert.deepEqual(links?.type === "links" && links.links.map((l) => l.url), [
		"https://shop.test/coat",
	]);
	assert.ok(
		(
			await run("present_pick", {
				outfit_id: "nothing",
				why: "x",
				collection_name: "x",
			})
		).error,
	);
	// what a shop wrote is inside its box
	const { text } = await run("search_rack", { words: "wide" });
	const row = JSON.parse(text.split("\n")[1] ?? "{}") as {
		untrusted_text: { name: string };
		name?: string;
	};
	assert.equal(row.untrusted_text.name, "Wide trousers");
	assert.equal(row.name, undefined);
});

test("the words of someone they trust come with their source, once they were given", async () => {
	const pack: KnowledgePack = {
		version: 1,
		subject: {
			version: 1,
			name: "Tailoring",
			why: "someone they follow",
			language: "en",
			topics: { fit: "how clothes sit" },
			voices: [{ name: "Ana Verde", who: "tailor" }],
			notCovered: [],
		},
		texts: [
			{
				id: "v1",
				title: "How trousers fall",
				author: "Ana Verde",
				date: "2025-03",
				link: "https://www.youtube.com/watch?v=abcdefghijk",
				kind: "video",
				obtained: "a test",
				summary: "about trousers",
			},
		],
		statements: [
			{
				id: "v1#1",
				topic: "fit",
				says: "Wide trousers want a short jacket.",
				place: "1:30",
				quote: "with wide trousers keep the jacket short",
				kind: "advice",
				question: "What goes with wide trousers?",
				words: ["proportion"],
			},
		],
		synthesis: "Short over wide (v1#1).",
	};
	const res = await server.knowledge.take(
		new Request("http://localhost/api/knowledge?subject=tailoring", {
			method: "PUT",
			headers: { authorization: `Bearer ${TOKEN}` },
			body: JSON.stringify(pack),
		}),
	);
	assert.equal(res.status, 200, await res.clone().text());
	assert.deepEqual((await (await mine()).home()).voices, ["Ana Verde"]);
	const t = await say("Why wide trousers?");
	const shown = block(t, "source");
	assert.equal(shown?.source.voice, "Ana Verde");
	assert.equal(shown?.source.quote, "with wide trousers keep the jacket short");
	assert.match(shown?.source.link ?? "", /t=90s/);
});

test("the model is told no figure of the body", async () => {
	const me = await as("robin");
	const profile = profileOf(me);
	await profile.change({
		measurements: { heightCm: 178, weightKg: 71, words: "178 cm, long legs" },
		sizes: { top: "M" },
	});
	const words = person({
		name: "Robin",
		language: "en",
		currency: "EUR",
		today: "2026-01-02",
		principles: [],
		profile: await profile.read(),
		choices: await profile.choices(),
		notes: [],
	});
	assert.match(words, /top M/);
	assert.doesNotMatch(words, /178|71/);
});

test("conversations, looks and notes are theirs alone", async () => {
	const t = await say("Give me several options");
	const [note] = await (await mine()).notes();
	const noor = await mine("noor");
	assert.deepEqual((await noor.home()).conversations, []);
	assert.deepEqual(await noor.notes(), []);
	assert.equal(await noor.thread(t.conversation.id), null);
	await refuseAll([
		noor.remove(t.conversation.id),
		noor.restore(t.conversation.id),
		noor.removeNote(note?.id ?? ""),
		noor.send({ text: "Hello", conversationId: t.conversation.id }),
		noor.tryLook({ id: t.looks[0]?.id ?? "", quality: "low", agreedUsd: 1 }),
		noor.keepLook(t.looks[0]?.id ?? ""),
		noor.trySeries({ id: t.series[0]?.id ?? "", quality: "low", agreedUsd: 1 }),
		noor.rate(t.messages[1]?.id ?? "", "up"),
	]);
	assert.ok(await (await mine()).thread(t.conversation.id));
	assert.equal((await (await mine()).notes()).length, 1);
	const service = await mine();
	await service.remove(t.conversation.id);
	assert.equal(await service.thread(t.conversation.id), null);
	await service.restore(t.conversation.id);
	assert.ok(await service.thread(t.conversation.id));
});

test("an answer stopped in the middle is counted, on the day and in its row", async () => {
	set("FAKE_LLM", "0");
	set("ANTHROPIC_API_KEY", "a-key-made-for-this-test");
	const network = globalThis.fetch;
	const words = "some words of an answer. ";
	const usage = { input_tokens: 100_000, output_tokens: 1 };
	globalThis.fetch = async (_, init) => {
		const asked = JSON.parse(init?.body as string) as {
			model: string;
			stream?: boolean;
		};
		const message = {
			id: "msg",
			type: "message",
			role: "assistant",
			model: asked.model,
			stop_reason: null,
		};
		if (!asked.stream)
			return Response.json({
				...message,
				content: [{ type: "text", text: "A title" }],
				usage: { input_tokens: 1000, output_tokens: 10 },
			});
		const events = [
			{ type: "message_start", message: { ...message, content: [], usage } },
			{
				type: "content_block_start",
				index: 0,
				content_block: { type: "text", text: "" },
			},
			...Array.from({ length: 10 }, () => ({
				type: "content_block_delta",
				index: 0,
				delta: { type: "text_delta", text: words },
			})),
		];
		return new Response(
			new ReadableStream({
				start(c) {
					for (const e of events)
						c.enqueue(
							new TextEncoder().encode(
								`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`,
							),
						);
					init?.signal?.addEventListener("abort", () =>
						c.error(new DOMException("stopped", "AbortError")),
					);
				},
			}),
			{ headers: { "content-type": "text/event-stream" } },
		);
	};
	try {
		const service = await mine();
		const before = await spentToday(db);
		const t = await service.send({ text: "Something warm" });
		const written = async () => {
			const now = await service.thread(t.conversation.id);
			return now ? (block(now, "text")?.text ?? "") : "";
		};
		for (let i = 0; i < 200 && !(await written()); i++)
			await new Promise((r) => setTimeout(r, 20));
		await service.stop(t.run?.id ?? "");
		const now = await settled(t);
		assert.equal(block(now, "notice")?.kind, "stopped");
		assert.equal(block(now, "text")?.text, words.repeat(10));
		const [run] = await db
			.select()
			.from(stylistRuns)
			.where(eq(stylistRuns.conversationId, t.conversation.id));
		const expected =
			costOf("claude-sonnet-5-6", {
				input_tokens: 100_000,
				output_tokens: Math.ceil((words.length * 10) / 3),
			}) +
			costOf("claude-haiku-5-5", { input_tokens: 1000, output_tokens: 10 });
		assert.ok(expected > 0.2);
		assert.equal(run?.costUsd.toFixed(6), expected.toFixed(6));
		assert.equal(
			(await spentToday(db)).toFixed(6),
			(before + expected).toFixed(6),
		);
	} finally {
		globalThis.fetch = network;
		set("FAKE_LLM", "1");
		set("ANTHROPIC_API_KEY", "");
	}
});

test("an empty rack says so, and without a key the screen sends elsewhere", async () => {
	const first = await say("Hello", undefined, "sam");
	const t = await say("Work", first.conversation.id, "sam");
	assert.match(block(t, "text")?.text ?? "", /not enough/);
	set("FAKE_LLM", "0");
	const sam = await mine("sam");
	assert.equal((await sam.home()).on, false);
	await assert.rejects(sam.send({ text: "Hello" }), /needs an Anthropic key/);
	set("FAKE_LLM", "1");
});

test("what was spent today is read from the rows: a restart forgets nothing", async () => {
	const [run] = await db.select().from(stylistRuns).limit(1);
	assert.ok(run);
	const cost = (costUsd: number, startedAt = run.startedAt) =>
		db
			.update(stylistRuns)
			.set({ costUsd, startedAt })
			.where(eq(stylistRuns.id, run.id));
	const noor = await mine("noor");
	// yesterday's money is not today's
	await cost(50, new Date(Date.now() - 86_400_000));
	assert.ok((await spentToday(db)) < 1);
	await say("Hello", undefined, "noor");
	// written by a server that stopped since: this one never counted it
	await cost(2.9);
	await assert.rejects(
		noor.send({ text: "Hello" }),
		/spending limit for today/,
	);
	await cost(0);
});
