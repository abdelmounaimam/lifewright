// What the assistant can do in the app: everything a screen does. A description is written for the model: what the tool does,
// when to use it, what it costs, how to take it back. The first text of an answer is a sentence that can be read aloud,
// and never holds the words of a stranger.

import { data, DELETE, fail, READ, toolKit, WRITE } from "@lifewright/app/mcp";
import { UserError } from "@lifewright/app/server";
import { z } from "zod";

import type { tables } from "#/db/schema";
import { appEnv } from "#/env.server";
import { whose } from "#/friends/access.server";
import { type VoteLink, VOTE_LIMITS } from "#/friends/contract";
import { stylingOf } from "#/friends/styling.server";
import { votesOf } from "#/friends/votes.server";
import { collectionsOf } from "#/outfits/collections.server";
import { Angle, Bought, type Outfit, Setting, Slots } from "#/outfits/contract";
import { listOf } from "#/outfits/list.server";
import { outfitsOf } from "#/outfits/outfits.server";
import { agreedUsd, Quality, usd, usdLeft } from "#/pictures/contract";
import { atWidth } from "#/pictures/files.server";
import { moneyOf } from "#/pictures/money.server";
import {
	ChoicesChange,
	PHOTOS_GONE,
	type Profile,
	ProfileChange,
} from "#/profile/contract";
import { profileOf } from "#/profile/profile.server";
import {
	CategoryId,
	idSchema,
	type Piece,
	PieceChange,
	PieceFields,
	SlotIdSchema,
	Style,
	WebAddress,
} from "#/rack/contract";
import { pieceRow, pieceWhole, untrusted } from "#/rack/present";
import { PIECE_GONE, rackOf } from "#/rack/rack.server";
import { FAMILIES, rankPieces } from "#/rack/search";
import { SERIES_PODIUM } from "#/stylist/contract";
import { stylistOf } from "#/stylist/stylist.server";

import type { Me } from "../me";
import { linksData, listData, outfitData } from "./present";

const { defineTool } = toolKit<typeof tables>();

/** Where one answer of the stylist stops, in dollars. */
const ANSWER_USD = Math.min(
	appEnv.get("MAX_TURN_USD"),
	appEnv.get("DAILY_USD_CAP"),
);

const id = idSchema;
const forPerson = id
	.optional()
	.describe(
		"someone they dress, by the id of read_styling; left out: themselves",
	);
const agreed = agreedUsd.describe(
	"the price in dollars that you said and that they agreed to, for this picture",
);
const quality = Quality.describe(
	"low: quick, to compare. medium. high: to keep",
);
const slots = Slots.describe(
	"a piece id in each place: shoes and bottom always, then base or knit (a dress needs neither), outer if any. colours: the colour code chosen in each place",
);
const n = (count: number, one: string, many = `${one}s`) =>
	`${count} ${count === 1 ? one : many}`;

const sayOutfit = (o: Outfit) =>
	o.status === "queued" || o.status === "running"
		? `The picture is on its way, for about ${usd(o.expectedUsd ?? 0)}. It takes up to two minutes: get_outfit says when it is there.`
		: o.status === "failed"
			? `The picture could not be made: ${o.failure?.message ?? ""}`
			: o.picture
				? "The outfit has its picture."
				: "The outfit is kept, laid flat. It cost nothing.";
const outfitAnswer = (o: Outfit) => data(sayOutfit(o), outfitData(o));

/** The fields that are about to change, as they are: sent back to the same tool, they undo it. */
const wasOf = <T extends object>(before: T, change: object) =>
	Object.fromEntries(
		Object.keys(change).map((k) => [k, before[k as keyof T] ?? null]),
	);

const pieceIn = async (me: Me, pieceId: string, forOwner?: string) => {
	const p = await rackOf(me).piece(pieceId, forOwner);
	if (!p) throw new UserError("not_found", PIECE_GONE);
	return p;
};
/** `of`: whose piece it is, for the sizes it is read in. */
const pieceAnswer = async (of: Me, say: string, p: Piece, more = {}) =>
	data(say, {
		...pieceWhole(p, (await profileOf(of).read()).sizes),
		...more,
	});

const linkAnswer = (say: string, l: VoteLink, origin: string | null) =>
	data(say, linksData({ links: [l], origin, online: origin !== null })[0]);

const KINDS = [
	"piece",
	"outfit",
	"collection",
	"vote_link",
	"conversation",
	"note",
] as const;
const bin = (me: Me) => ({
	piece: rackOf(me),
	outfit: outfitsOf(me),
	collection: collectionsOf(me),
	vote_link: votesOf(me),
	conversation: stylistOf(me),
	note: {
		remove: (x: string) => stylistOf(me).removeNote(x),
		restore: (x: string) => stylistOf(me).restoreNote(x),
	},
});

export const TOOLS = [
	// ---------- The rack ----------
	defineTool({
		name: "search_rack",
		title: "Look on the rack",
		description:
			"The clothes they own and those they think of buying. A few words rank them (garment, colour, material, cut); without words, all of a place. Up to 30, with their ids, prices, whether they own them, and whether the page had their size.",
		inputSchema: {
			words: z.string().max(120).optional(),
			slot: SlotIdSchema.optional().describe(
				"bottom: trousers, skirts, dresses. base: T-shirts, shirts. outer: coats, jackets",
			),
			colours: z.array(z.enum(FAMILIES)).optional(),
			owned: z.enum(["all", "owned", "new"]).optional(),
			max_price: z.number().positive().optional(),
			style: Style.optional(),
			in_no_outfit: z.boolean().optional(),
			put_away: z
				.boolean()
				.optional()
				.describe("look among the pieces put away instead"),
			for_person: forPerson,
		},
		annotations: READ,
		run: async (a, me) => {
			const rack = await rackOf(me).read(a.for_person);
			const all = a.put_away ? rack.away : rack.pieces;
			const found = rankPieces(
				all,
				{
					words: a.words,
					slot: a.slot,
					style: a.style,
					filters: {
						families: a.colours ?? [],
						maxPrice: a.max_price ?? null,
						owned: a.owned ?? "all",
						unused: a.in_no_outfit ?? false,
					},
				},
				rack.sizes,
			);
			const say = all.length
				? `${found.length} of ${n(all.length, "piece")}${found.length > 30 ? ", the first 30 here" : ""}.`
				: "There is nothing here yet: a piece comes from a link, a photo or a screenshot.";
			return data(say, {
				pieces: found
					.slice(0, 30)
					.map((m) => pieceRow(m.piece, m.colour, rack.sizes)),
			});
		},
	}),
	defineTool({
		name: "get_piece",
		title: "Read a piece",
		description:
			"Everything about one piece: its colours, prices and sizes, material, fit, link, their note.",
		inputSchema: { id, for_person: forPerson },
		annotations: READ,
		run: async (a, me) =>
			pieceAnswer(
				await whose(me, a.for_person),
				"Here is the piece.",
				await pieceIn(me, a.id, a.for_person),
			),
	}),
	defineTool({
		name: "read_link",
		title: "Read the page of a piece",
		description:
			"Reads the page of one piece of clothing, once, and gives a draft: what was found, to correct. Nothing is on the rack before keep_piece. When the page refuses or says nothing, do not try again nor another way: ask for a screenshot, read it yourself, and call add_piece.",
		inputSchema: { url: WebAddress },
		annotations: { ...WRITE, openWorldHint: true },
		run: async ({ url }, me) => {
			const d = await rackOf(me).draftFromLink(url);
			const { colours, name, brand, material, fit, visual, group, ...found } =
				d.found;
			return data(
				d.problem ??
					`Read, with ${n(d.photos.length, "photo")}. Show them what was found, then keep_piece.`,
				{
					draft_id: d.id,
					problem: d.problem,
					already_on_the_rack: d.already?.id ?? null,
					category: found.category ?? null,
					price: found.price ?? null,
					currency: found.currency ?? null,
					...untrusted({
						brand,
						name,
						material,
						fit,
						group,
						looks: visual,
						colour_name: colours?.[0]?.name,
						sizes: colours?.[0]?.sizes
							.map((s) => `${s.label} ${s.stock}`)
							.join(", "),
						link: d.url,
					}),
				},
			);
		},
	}),
	defineTool({
		name: "keep_piece",
		title: "Put a draft on the rack",
		description:
			"Puts what read_link found on the rack, with their corrections. The photos and sizes of the page come with it. Only the fields you send replace what was found. drop: true throws the draft away. Undo: remove.",
		inputSchema: {
			draft_id: id,
			drop: z.boolean().optional(),
			category: CategoryId.optional(),
			name: z.string().max(160).optional(),
			brand: z.string().max(80).optional(),
			price: z.number().min(0).nullable().optional(),
			currency: z.string().length(3).optional(),
			colour_name: z.string().max(60).optional(),
			colour_hex: z
				.string()
				.regex(/^#[0-9a-f]{6}$/i)
				.optional(),
			owned: z.boolean().optional().describe("they have it already"),
			note: z.string().max(500).optional(),
			for_person: forPerson,
		},
		annotations: WRITE,
		run: async (a, me) => {
			const rack = rackOf(me);
			const d = await rack.draft(a.draft_id);
			if (!d) return fail("This draft was kept already, or is gone.");
			if (a.drop) {
				await rack.dropDraft(d.id);
				return data("The draft is thrown away.", { draft_id: d.id });
			}
			const {
				draft_id: _,
				drop: __,
				for_person,
				colour_name,
				colour_hex,
				...said
			} = a;
			const [first, ...others] = d.found.colours ?? [
				{
					code: "1",
					name: "One colour",
					hex: null,
					price: null,
					url: null,
					photos: d.photos,
					sizes: [],
				},
			];
			const piece = PieceFields.safeParse({
				...d.found,
				...said,
				colours: [
					{
						...first,
						...(colour_name ? { name: colour_name } : {}),
						...(colour_hex ? { hex: colour_hex } : {}),
					},
					...others,
				],
			});
			if (!piece.success)
				return fail(
					`Not kept yet, this is missing or does not fit: ${piece.error.issues.map((i) => i.path.join(".")).join(", ")}.`,
				);
			return pieceAnswer(
				await whose(me, for_person),
				"It is on the rack.",
				await rack.keepDraft({
					id: d.id,
					piece: piece.data,
					forOwner: for_person,
				}),
			);
		},
	}),
	defineTool({
		name: "add_piece",
		title: "Add a piece",
		description:
			"Puts a piece on the rack from what they say or from a photo or a screenshot you read: category, name, colour at least. Say in looks what a picture must show (shape, collar, closure, details). Never guess a brand, a price or a material. A photo of the piece itself is added in the app. Undo: remove.",
		inputSchema: {
			category: CategoryId,
			name: z.string().min(1).max(160),
			colour_name: z.string().min(1).max(60),
			colour_hex: z
				.string()
				.regex(/^#[0-9a-f]{6}$/i)
				.optional(),
			brand: z.string().max(80).optional(),
			group: z
				.string()
				.max(60)
				.optional()
				.describe('its family: "Sneakers", "Jeans"'),
			price: z.number().min(0).optional(),
			currency: z.string().length(3).optional(),
			url: WebAddress.optional(),
			material: z.string().max(200).optional(),
			fit: z.string().max(120).optional(),
			looks: z.string().max(1200).optional(),
			style: Style.optional(),
			owned: z.boolean().optional(),
			note: z.string().max(500).optional(),
			for_person: forPerson,
		},
		annotations: WRITE,
		run: async (a, me) => {
			const { colour_name, colour_hex, looks, for_person, ...fields } = a;
			const piece = PieceFields.parse({
				...fields,
				visual: looks ?? "",
				colours: [
					{
						code: "1",
						name: colour_name,
						hex: colour_hex ?? null,
						price: null,
						url: null,
						photos: [],
						sizes: [],
					},
				],
			});
			return pieceAnswer(
				await whose(me, for_person),
				"It is on the rack. A photo of it, added in the app, makes the pictures truer.",
				await rackOf(me).add(piece, "assistant", for_person),
			);
		},
	}),
	defineTool({
		name: "change_piece",
		title: "Correct a piece",
		description:
			"Changes the fields you send and nothing else. Undo: call it again with what the answer gives in was.",
		inputSchema: {
			id,
			change: PieceChange.omit({ colours: true }).describe("only what changes"),
			colour_name: z
				.string()
				.min(1)
				.max(60)
				.optional()
				.describe("the name of its first colour"),
			for_person: forPerson,
		},
		annotations: WRITE,
		run: async (a, me) => {
			const before = await pieceIn(me, a.id, a.for_person);
			const [first, ...others] = before.colours;
			const next = await rackOf(me).change(a.id, {
				...a.change,
				...(a.colour_name && first
					? { colours: [{ ...first, name: a.colour_name }, ...others] }
					: {}),
			});
			const of = await whose(me, a.for_person);
			return pieceAnswer(of, "Changed.", next, {
				was: {
					change: wasOf(before, a.change),
					...(a.colour_name ? { colour_name: first?.name } : {}),
				},
			});
		},
	}),
	defineTool({
		name: "read_piece_again",
		title: "Read its page again",
		description:
			"Reads the page of a piece again, when they ask: the price and the sizes only. Undo: change_piece with what was changed.",
		inputSchema: { id },
		annotations: { ...WRITE, openWorldHint: true },
		run: async (a, me) => {
			const r = await rackOf(me).readAgain(a.id);
			const { colours: _, ...was } = r.before ?? {};
			return pieceAnswer(
				me,
				r.problem ??
					(r.changed.length
						? `Changed. ${r.changed.join(". ")}.`
						: "The page says the same."),
				r.piece,
				{ was },
			);
		},
	}),
	defineTool({
		name: "put_away",
		title: "Put pieces away",
		description:
			"Takes pieces off the rack without losing them (winter coats in June), or puts them back with away: false.",
		inputSchema: { ids: z.array(id).min(1).max(200), away: z.boolean() },
		annotations: WRITE,
		run: async ({ ids, away }, me) => {
			await rackOf(me).putAway(ids, away);
			return data(
				away
					? `${n(ids.length, "piece")} put away.`
					: `${n(ids.length, "piece")} back on the rack.`,
				{ ids, away },
			);
		},
	}),
	defineTool({
		name: "give_piece",
		title: "Copy a piece to someone they dress",
		description:
			"Puts a copy of one of their pieces on the rack of someone they dress. Undo: remove, on the copy.",
		inputSchema: { id, to: id.describe("a person of read_styling, dressing") },
		annotations: WRITE,
		run: async (a, me) =>
			pieceAnswer(
				await whose(me, a.to),
				"A copy is on their rack.",
				await rackOf(me).give(a.id, a.to),
			),
	}),

	// ---------- Outfits and pictures ----------
	defineTool({
		name: "get_money",
		title: "What pictures cost",
		description:
			"The price of a picture in each quality, what was spent this month, what waits, what is left under their limit. Before any picture.",
		inputSchema: {},
		annotations: READ,
		run: async (_, me) => {
			const m = await moneyOf(me).read();
			return data(
				m.on
					? `A picture costs about ${usd(m.priceUsd.medium)} (${usd(m.priceUsd.low)} for a draft, ${usd(m.priceUsd.high)} for a fine one). ${m.limitUsd === null || m.leftUsd === null ? "They have not said yet how much pictures may cost in a month, and none is made before: ask them, with these prices, then change_settings with what they answer." : `${usdLeft(m.leftUsd)} is left of ${usd(m.limitUsd)} this month.`}`
					: "There is no key for pictures: outfits are laid flat, for nothing. Settings of the app says how to add one.",
				{
					pictures_on: m.on,
					month: m.month,
					limit_usd: m.limitUsd,
					spent_usd: m.spentUsd,
					waiting_usd: m.waitingUsd,
					left_usd: m.leftUsd,
					price_usd: m.priceUsd,
					change_one_piece_usd: m.changeUsd,
				},
			);
		},
	}),
	defineTool({
		name: "list_outfits",
		title: "Their outfits",
		description:
			"The outfits they made, the last ones first: pieces, whether there is a picture, liked, approved.",
		inputSchema: {
			only: z.enum(["all", "liked", "approved", "with_picture"]).optional(),
			from: z
				.int()
				.min(0)
				.optional()
				.describe("skip this many, for the next page"),
		},
		annotations: READ,
		run: async ({ only = "all", from = 0 }, me) => {
			const all = (await outfitsOf(me).list()).filter(
				(o) =>
					only === "all" ||
					(only === "liked" && o.liked) ||
					(only === "approved" && o.approved) ||
					(only === "with_picture" && o.picture),
			);
			const page = all.slice(from, from + 20);
			return data(
				all.length
					? `${n(all.length, "outfit")}, ${page.length} here.`
					: "No outfit yet.",
				{ outfits: page.map(outfitData) },
			);
		},
	}),
	defineTool({
		name: "get_outfit",
		title: "See an outfit",
		description:
			"One outfit, with a small copy of its picture when there is one. It also says where a picture being made is.",
		inputSchema: { id },
		annotations: READ,
		run: async (a, me) => {
			const o = await outfitsOf(me).one(a.id);
			if (!o) return fail("This outfit is not there any more.");
			const answer = outfitAnswer(o);
			const from = await whose(me, o.styledFor?.id);
			const small = o.picture && (await atWidth(from, o.picture.id, 640));
			return small
				? {
						...answer,
						content: [
							...answer.content,
							{
								type: "image" as const,
								data: small.toString("base64"),
								mimeType: "image/webp",
							},
						],
					}
				: answer;
		},
	}),
	defineTool({
		name: "keep_outfit",
		title: "Keep an outfit, laid flat",
		description:
			"Keeps an outfit without a picture. It is free. Undo: remove. make_picture makes its picture later.",
		inputSchema: {
			slots,
			note: z.string().max(400).optional(),
			setting: Setting.optional(),
			for_person: forPerson,
		},
		annotations: WRITE,
		run: async (a, me) =>
			outfitAnswer(
				await outfitsOf(me).keep({
					slots: a.slots,
					note: a.note ?? "",
					setting: a.setting ?? "studio",
					forOwner: a.for_person,
				}),
			),
	}),
	defineTool({
		name: "create_outfit",
		title: "Make a picture of an outfit",
		description:
			"Makes a picture of them wearing an outfit. IT COSTS MONEY: say the price first (get_money) and wait for their yes. It takes up to two minutes; follow it with get_outfit. The same request while one waits gives the same outfit. A waiting picture can be taken out with cancel_picture.",
		inputSchema: {
			slots,
			quality: quality.optional(),
			note: z
				.string()
				.max(400)
				.optional()
				.describe('how it is worn: "sleeves rolled up"'),
			setting: Setting.optional(),
			agreed_usd: agreed,
			for_person: forPerson,
		},
		annotations: { ...WRITE, openWorldHint: true },
		run: async (a, me) =>
			outfitAnswer(
				await outfitsOf(me).create({
					slots: a.slots,
					quality: a.quality ?? "medium",
					note: a.note ?? "",
					setting: a.setting ?? "studio",
					agreedUsd: a.agreed_usd,
					forOwner: a.for_person,
				}),
			),
	}),
	defineTool({
		name: "make_picture",
		title: "Make the picture of a kept outfit",
		description:
			"The picture of an outfit that is laid flat, or one more try for one that failed. IT COSTS MONEY: the price first, then their yes.",
		inputSchema: { id, quality: quality.optional(), agreed_usd: agreed },
		annotations: { ...WRITE, openWorldHint: true },
		run: async (a, me) =>
			outfitAnswer(
				await outfitsOf(me).makePicture({
					id: a.id,
					quality: a.quality,
					agreedUsd: a.agreed_usd,
				}),
			),
	}),
	defineTool({
		name: "new_take",
		title: "Another picture of an outfit",
		description:
			"From an outfit that has its picture. angle: the same from another side. again: made once more, with a note to follow. change: one piece replaced in the same picture. The first picture stays. IT COSTS MONEY: the price first (get_money; change_one_piece_usd for change), then their yes.",
		inputSchema: {
			id,
			kind: z.enum(["angle", "again", "change"]),
			angle: Angle.optional(),
			note: z.string().max(400).optional(),
			slot: SlotIdSchema.optional(),
			piece_id: id.optional(),
			colour: z.string().max(40).optional(),
			quality: quality.optional(),
			agreed_usd: agreed,
		},
		annotations: { ...WRITE, openWorldHint: true },
		run: async (a, me) => {
			const base = { id: a.id, agreedUsd: a.agreed_usd };
			const service = outfitsOf(me);
			if (a.kind === "again")
				return outfitAnswer(
					await service.newTake({
						...base,
						kind: "again",
						note: a.note,
						quality: a.quality,
					}),
				);
			if (a.kind === "angle")
				return a.angle
					? outfitAnswer(
							await service.newTake({
								...base,
								kind: "angle",
								angle: a.angle,
								quality: a.quality,
							}),
						)
					: fail("Say which side: front, three_quarter or back.");
			return a.slot && a.piece_id
				? outfitAnswer(
						await service.newTake({
							...base,
							kind: "change",
							slot: a.slot,
							pieceId: a.piece_id,
							colour: a.colour,
						}),
					)
				: fail("Say the slot, and the piece that goes there.");
		},
	}),
	defineTool({
		name: "cancel_picture",
		title: "Take a picture out of the queue",
		description:
			"A picture that waits is not made and costs nothing: the outfit stays, laid flat. One that has started cannot be stopped.",
		inputSchema: { id },
		annotations: WRITE,
		run: async (a, me) => outfitAnswer(await outfitsOf(me).cancel(a.id)),
	}),
	defineTool({
		name: "like_outfit",
		title: "The heart",
		description: "Puts the heart on an outfit, or takes it off.",
		inputSchema: { id, liked: z.boolean() },
		annotations: WRITE,
		run: async (a, me) => {
			const o = await outfitsOf(me).like(a.id, a.liked);
			return data(a.liked ? "Liked." : "The heart is off.", outfitData(o));
		},
	}),
	defineTool({
		name: "approve_outfit",
		title: "Approve an outfit",
		description:
			"Approved: its pieces that they do not own enter the list to buy. approved: false takes them out again.",
		inputSchema: { id, approved: z.boolean() },
		annotations: WRITE,
		run: async (a, me) => {
			const o = await outfitsOf(me).approve(a.id, a.approved);
			return data(
				a.approved
					? "Approved: what they do not own is on the list to buy."
					: "Not approved any more.",
				outfitData(o),
			);
		},
	}),

	// ---------- Collections and the list ----------
	defineTool({
		name: "list_collections",
		title: "Their collections",
		description: "The names they gave, and the outfits in each.",
		inputSchema: {},
		annotations: READ,
		run: async (_, me) => {
			const all = await collectionsOf(me).list();
			return data(n(all.length, "collection"), {
				collections: all.map((c) => ({
					id: c.id,
					outfits: c.outfitIds,
					...untrusted({ name: c.name }),
				})),
			});
		},
	}),
	defineTool({
		name: "save_collection",
		title: "Make or change a collection",
		description:
			"Without id, a new collection. With id, renames it, puts outfits in, takes some out. Undo: remove, or the opposite change.",
		inputSchema: {
			id: id.optional(),
			name: z.string().min(1).max(60).optional(),
			add: z.array(id).optional(),
			take_out: z.array(id).optional(),
		},
		annotations: WRITE,
		run: async (a, me) => {
			const service = collectionsOf(me);
			if (!a.id && !a.name) return fail("Give it a name.");
			const c = a.id
				? await service.change({
						id: a.id,
						name: a.name,
						add: a.add,
						remove: a.take_out,
					})
				: await service.create({
						name: a.name ?? "",
						outfitIds: a.add ?? [],
					});
			return data(`Saved, with ${n(c.outfitIds.length, "outfit")}.`, {
				id: c.id,
				outfits: c.outfitIds,
				...untrusted({ name: c.name }),
			});
		},
	}),
	defineTool({
		name: "read_list",
		title: "The list to buy",
		description:
			"Each piece of the outfits they approved, once, without what they own: prices with the day they were read, what was bought and when, the sum against their budget. Nothing is converted between currencies.",
		inputSchema: {},
		annotations: READ,
		run: async (_, me) => {
			const l = await listOf(me).read();
			const left = l.lines.filter((x) => !x.boughtDay).length;
			const { currency } = me.subject;
			return data(
				l.lines.length
					? `${n(left, "piece")} to buy, ${l.toBuy} ${currency}${l.budget ? `, for a budget of ${l.budget.amount} ${currency} of which ${l.bought} is spent` : ""}.${l.unpriced ? ` ${n(l.unpriced, "piece")} without a price.` : ""}`
					: "The list is empty: approving an outfit puts its pieces on it.",
				listData(l),
			);
		},
	}),
	defineTool({
		name: "set_bought",
		title: "Bought",
		description:
			"Marks a piece of the list as bought, with its day and what it really cost. day: null takes it back. It does not say that they own it for good: change_piece does, with owned.",
		inputSchema: {
			piece_id: id,
			colour: z.string().max(40),
			day: Bought.shape.day,
			price: z.number().min(0).nullable().optional(),
		},
		annotations: WRITE,
		run: async (a, me) =>
			data(
				a.day ? "Marked as bought." : "Back on the list.",
				listData(
					await listOf(me).setBought({
						pieceId: a.piece_id,
						colour: a.colour,
						day: a.day,
						price: a.price,
					}),
				),
			),
	}),

	// ---------- The person ----------
	defineTool({
		name: "get_profile",
		title: "What they said of themselves",
		description:
			"Their sizes, their taste, what they dress for and refuse, their budget and their limit, their taste notes. What is in not_said_yet is unknown: never nothing, never zero. Which photos there are, never the photos.",
		inputSchema: {},
		annotations: READ,
		run: async (_, me) => {
			const p = await profileOf(me).read();
			const c = await profileOf(me).choices();
			const notes = await stylistOf(me).notes();
			const photos = p.photos.filter((x) => x.picture).length;
			return data(
				p.adultDay
					? `${n(photos, "photo")} of them in the app.`
					: "They have not said yet that they are 18 or over: no picture before they do, in the app.",
				{
					may_make_pictures: p.adultDay !== null,
					photos: p.photos.flatMap((x) => (x.picture ? [x.slot] : [])),
					gender: p.gender,
					sizes: p.sizes,
					style: p.style,
					proportions: p.proportions,
					measurements: p.measurements,
					looks_at: c.side,
					dresses_for: c.occasions,
					refuses: c.refuses,
					budget: c.budget,
					budget_by: c.budgetBy,
					monthly_limit_usd: c.monthlyLimitUsd,
					street: c.street,
					follows: c.follows,
					not_said_yet: Object.entries({
						gender: p.gender,
						looks_at: c.side,
						dresses_for: c.occasions,
						refuses: c.refuses,
						budget: c.budget,
						monthly_limit_usd: c.monthlyLimitUsd,
						follows: c.follows,
						top_size: p.sizes.top,
						trouser_size: p.sizes.trousers,
						shoe_size: p.sizes.shoeEu,
					}).flatMap(([k, v]) => (v === null ? [k] : [])),
					taste_notes: notes,
				},
			);
		},
	}),
	defineTool({
		name: "change_profile",
		title: "Change sizes, build, taste",
		description:
			"Only the fields you send. What they state, never what you guess. Undo: call it again with was.",
		inputSchema: ProfileChange.shape,
		annotations: WRITE,
		run: async (a, me) => {
			const before = await profileOf(me).read();
			const after = await profileOf(me).change(a);
			return data("Changed.", {
				was: wasOf(before, a),
				now: wasOf(after, a),
			});
		},
	}),
	defineTool({
		name: "change_settings",
		title: "Change what they chose",
		description:
			"Which side they look at, what they dress for and refuse, the budget and its day, the monthly limit for pictures, the words for the street setting. Only what they ask: never raise or choose the limit on your own. null: not said yet. Undo: call it again with was.",
		inputSchema: ChoicesChange.shape,
		annotations: WRITE,
		run: async (a, me) => {
			const before = await profileOf(me).choices();
			const after = await profileOf(me).changeChoices(a);
			return data("Changed.", {
				was: wasOf(before, a),
				now: wasOf(after, a),
			});
		},
	}),
	defineTool({
		name: "remove_my_photos",
		title: "Remove their photos",
		description:
			"Takes their own photos out of the app, the files too, at once and for good: only when they ask, and after you said so. The backups already made still have them: the answer says how to take them out, read it to them. The pictures of outfits stay: remove takes them away.",
		inputSchema: {
			slots: z
				.array(z.int().min(1).max(4))
				.min(1)
				.optional()
				.describe("left out: all of them. 1, 2: the face. 3, 4: the body"),
		},
		annotations: DELETE,
		run: async (a, me) => {
			const mine = profileOf(me);
			const count = (p: Profile) => p.photos.filter((x) => x.picture).length;
			const before = count(await mine.read());
			const left = count(await mine.removePhotos(a.slots ?? [1, 2, 3, 4]));
			return data(
				left < before
					? `${PHOTOS_GONE.gone} ${PHOTOS_GONE.elsewhere}`
					: "There was no photo.",
				{ photos_left: left },
			);
		},
	}),
	defineTool({
		name: "add_note",
		title: "Note a taste",
		description:
			"One lasting taste that they stated (cuts, colours, occasions), 120 characters at most. The stylist of the app reads it too. Never their body nor their health. Undo: remove, kind note.",
		inputSchema: { text: z.string().min(1).max(120) },
		annotations: WRITE,
		run: async (a, me) => data("Noted.", await stylistOf(me).addNote(a.text)),
	}),

	// ---------- Friends ----------
	defineTool({
		name: "read_vote_links",
		title: "Links to vote",
		description:
			"Their links, who opened them, and how each outfit did: likes, and the podium in points.",
		inputSchema: {},
		annotations: READ,
		run: async (_, me) => {
			const l = await votesOf(me).list();
			return data(
				`${n(l.links.filter((x) => x.open).length, "open link")}.${l.online ? "" : " This copy of the app is not on the internet: a link opens on this computer only."}`,
				{ links: linksData(l) },
			);
		},
	}),
	defineTool({
		name: "save_vote_link",
		title: "Make or change a link to vote",
		description: `A private address where friends say which outfit they like, without an account. It shows pictures of them to whoever has it, so make it only on their yes, after you said what it shows and until when. Up to ${VOTE_LIMITS.outfits} outfits that have their picture. Without id, a new link; with id, a change, closed: true closes it at once, false opens it again. You never send it: they do.`,
		inputSchema: {
			id: id.optional(),
			outfits: z.array(id).max(VOTE_LIMITS.outfits).optional(),
			take_out: z.array(id).optional(),
			title: z.string().max(VOTE_LIMITS.titleChars).optional(),
			name_shown: z
				.string()
				.max(VOTE_LIMITS.nameChars)
				.optional()
				.describe("a name for their friends, only if they gave one for this"),
			days: z
				.int()
				.min(1)
				.max(VOTE_LIMITS.maxDays)
				.optional()
				.describe(
					`how long it stays open, from now; ${VOTE_LIMITS.days} at first`,
				),
			closed: z.boolean().optional(),
		},
		annotations: WRITE,
		run: async (a, me) => {
			const service = votesOf(me);
			const { origin } = await service.list();
			if (!a.id) {
				if (!a.outfits?.length) return fail("Say which outfits it shows.");
				const l = await service.create({
					outfitIds: a.outfits,
					title: a.title,
					byName: a.name_shown ?? "",
					days: a.days ?? VOTE_LIMITS.days,
				});
				return linkAnswer(
					`The link is open until ${l.endsAt.slice(0, 10)}. They send it themselves.${origin ? "" : " This copy is not on the internet: it opens on this computer only."}`,
					l,
					origin,
				);
			}
			let l = await service.change({
				id: a.id,
				title: a.title,
				byName: a.name_shown,
				days: a.days,
				add: a.outfits,
				remove: a.take_out,
			});
			if (a.closed !== undefined) l = await service.revoke(a.id, a.closed);
			return linkAnswer(
				l.open ? "Changed." : "The link is closed for everyone.",
				l,
				origin,
			);
		},
	}),
	defineTool({
		name: "read_styling",
		title: "Who dresses whom",
		description:
			"The people of this copy: who dresses them, whom they dress (with the sizes and nothing else of the body), what waits for an answer, the outfits made for others.",
		inputSchema: {},
		annotations: READ,
		run: async (_, me) => {
			const s = await stylingOf(me).read();
			const link = (p: { id: string; name: string; linkId: string }) => ({
				person: p.id,
				link_id: p.linkId,
				...untrusted({ name: p.name }),
			});
			const suggestion = (x: (typeof s.suggestions)[number]) => ({
				id: x.id,
				person: x.person.id,
				status: x.status,
				outfits: x.outfits.map((o) => o.id),
				...untrusted({ title: x.title, name: x.person.name }),
			});
			return data(
				s.people.length
					? `${n(s.people.length, "other person", "other people")} here. They dress ${s.dressing.length}, and ${s.stylists.length} dress them.`
					: "Nobody else uses this copy.",
				{
					people: s.people.map((p) => ({
						person: p.id,
						...untrusted({ name: p.name }),
					})),
					dress_them: s.stylists.map(link),
					dressing: s.dressing.map((p) => ({
						...link(p),
						looks_at: p.side,
						sizes: p.sizes,
					})),
					asked_by: s.received.map(link),
					waiting_for: s.sent.map(link),
					suggested_to_them: s.suggestions.map(suggestion),
					suggested_by_them: s.suggested.map(suggestion),
					outfits_for_others: s.outfits.map(outfitData),
				},
			);
		},
	}),
	defineTool({
		name: "answer_styling",
		title: "Ask, accept, refuse, end",
		description:
			"ask: asks a person of this copy to dress them (that person will see their rack, their sizes, and the pictures of the outfits made for them; never their photos or measurements). accept or refuse: answers someone who asks. end: stops it, at once, from either side. Only on their word.",
		inputSchema: {
			what: z.enum(["ask", "accept", "refuse", "end"]),
			person: id.optional().describe("for ask"),
			link_id: id.optional().describe("for the others, from read_styling"),
		},
		annotations: WRITE,
		run: async (a, me) => {
			const service = stylingOf(me);
			if (a.what === "ask") {
				if (!a.person) return fail("Say whom, with an id of read_styling.");
				await service.ask(a.person);
				return data("Asked. They answer in their app.", { person: a.person });
			}
			if (!a.link_id) return fail("Say which one, with its link_id.");
			if (a.what === "end") await service.end(a.link_id);
			else await service.answer(a.link_id, a.what === "accept");
			return data("Done.", { link_id: a.link_id });
		},
	}),
	defineTool({
		name: "suggest_outfits",
		title: "Suggest outfits to someone they dress",
		description:
			"Shows someone they dress a few outfits they made for them, with their pictures, to put to their friends' vote. That person decides.",
		inputSchema: {
			for_person: id,
			outfits: z.array(id).min(1).max(VOTE_LIMITS.outfits),
			title: z.string().min(1).max(VOTE_LIMITS.titleChars),
		},
		annotations: WRITE,
		run: async (a, me) => {
			await stylingOf(me).suggest({
				forOwner: a.for_person,
				outfitIds: a.outfits,
				title: a.title,
			});
			return data("They will see it in their app.", {
				for_person: a.for_person,
			});
		},
	}),
	defineTool({
		name: "answer_suggestion",
		title: "Answer a suggestion",
		description:
			"accept: true makes a link to vote with these outfits, theirs, open for 14 days: on their yes only. false: puts the suggestion aside.",
		inputSchema: { id, accept: z.boolean() },
		annotations: WRITE,
		run: async (a, me) => {
			const { link } = await stylingOf(me).answerSuggestion(a.id, a.accept);
			return link
				? linkAnswer(
						"Accepted, the link is open.",
						link,
						(await votesOf(me).list()).origin,
					)
				: data("Put aside.", { id: a.id });
		},
	}),

	// ---------- The stylist of the app ----------
	defineTool({
		name: "read_stylist",
		title: "The stylist's conversations",
		description:
			"Without id, the conversations they had with the stylist of the app. With id, one of them: what was said, the looks and the boards with their ids.",
		inputSchema: { id: id.optional() },
		annotations: READ,
		run: async (a, me) => {
			const service = stylistOf(me);
			if (!a.id) {
				const { conversations } = await service.home();
				return data(n(conversations.length, "conversation"), {
					conversations: conversations.map((c) => ({
						id: c.id,
						last: c.updatedAt,
						...untrusted({ title: c.title, preview: c.preview }),
					})),
				});
			}
			const t = await service.thread(a.id);
			if (!t) return fail("This conversation is not there any more.");
			return data(n(t.messages.length, "message"), {
				messages: t.messages.map((m) => ({
					from: m.role === "user" ? "them" : "the stylist",
					...untrusted({
						says: m.blocks
							.flatMap((b) =>
								b.type === "text"
									? b.text
									: b.type === "ask"
										? `${b.question} ${b.answer?.join(", ") ?? ""}`
										: [],
							)
							.join(" "),
					}),
				})),
				looks: t.looks.map((l) => ({
					id: l.id,
					outfit: l.outfitId,
					to_buy: l.total,
					pieces: l.items.map((c) => ({
						slot: c.slot,
						id: c.pieceId,
						colour: c.colour,
						...untrusted({ piece: `${c.brand} ${c.name}` }),
					})),
					...untrusted({ why: l.why }),
				})),
				boards: t.series.map((s) => ({
					id: s.id,
					status: s.status,
					...(s.vote ? {} : { answer_to_a_vote_costs_up_to_usd: ANSWER_USD }),
					vote: s.vote,
					tiles: s.tiles.map((x) => ({
						id: x.id,
						look: x.lookId,
						reference_outfit: x.outfitId,
						...untrusted({ label: x.label }),
					})),
					...untrusted({ title: s.title, changes: s.axis }),
				})),
			});
		},
	}),
	defineTool({
		name: "try_look",
		title: "Try a look of the stylist",
		description:
			"Makes the outfit of a look the stylist proposed. flat: true keeps it laid flat, for nothing. Else a picture, and IT COSTS MONEY: the price first, then their yes.",
		inputSchema: {
			id,
			flat: z.boolean().optional(),
			quality: quality.optional(),
			agreed_usd: agreed.optional(),
		},
		annotations: { ...WRITE, openWorldHint: true },
		run: async (a, me) => {
			if (a.flat) return outfitAnswer(await stylistOf(me).keepLook(a.id));
			if (a.agreed_usd === undefined)
				return fail("Say the price first, and pass what they agreed to.");
			return outfitAnswer(
				await stylistOf(me).tryLook({
					id: a.id,
					quality: a.quality ?? "medium",
					agreedUsd: a.agreed_usd,
				}),
			);
		},
	}),
	defineTool({
		name: "try_series",
		title: "Make the pictures of a board",
		description:
			"Makes a picture for each look of a board that has none, all or nothing. IT COSTS MONEY for each: say the sum (looks times the price), then wait for their yes. agreed_usd is for the whole board.",
		inputSchema: { id, quality: quality.optional(), agreed_usd: agreed },
		annotations: { ...WRITE, openWorldHint: true },
		run: async (a, me) => {
			const s = await stylistOf(me).trySeries({
				id: a.id,
				quality: a.quality ?? "low",
				agreedUsd: a.agreed_usd,
			});
			return data("The pictures are on their way.", {
				id: s.id,
				status: s.status,
				conversation: s.conversationId,
			});
		},
	}),
	defineTool({
		name: "vote_series",
		title: "Vote on a board",
		description: `Their vote on a board, by tile id: each picture liked or disliked, and up to three of the liked in order. The stylist of the app then answers in the conversation, and IT COSTS MONEY, on their Anthropic key: often a few cents, and it stops at ${usd(ANSWER_USD)}, which its last step may pass a little. Say so, and wait for their yes. Their choices, never yours.`,
		inputSchema: {
			id,
			liked: z.array(id),
			disliked: z.array(id),
			podium: z.array(id).max(SERIES_PODIUM),
		},
		annotations: { ...WRITE, openWorldHint: true },
		run: async (a, me) => {
			const t = await stylistOf(me).voteSeries(a);
			return data("Voted. The stylist answers in the app.", {
				conversation: t.conversation.id,
			});
		},
	}),

	// ---------- The way back ----------
	defineTool({
		name: "remove",
		title: "Remove",
		description:
			"Removes a piece, an outfit, a collection, a link to vote, a conversation or a note. restore brings it back for 30 days. Removing a link closes it at once.",
		inputSchema: { kind: z.enum(KINDS), id },
		annotations: DELETE,
		run: async (a, me) => {
			await bin(me)[a.kind].remove(a.id);
			return data("Removed. restore brings it back.", a);
		},
	}),
	defineTool({
		name: "restore",
		title: "Bring back",
		description: "Brings back what remove took away, in the last 30 days.",
		inputSchema: { kind: z.enum(KINDS), id },
		annotations: WRITE,
		run: async (a, me) => {
			await bin(me)[a.kind].restore(a.id);
			return data("It is back.", a);
		},
	}),
];
