// The tools of the stylist inside the app. Those that look answer in text; those that show write a block on its message,
// the only way it puts something on the screen. None of them makes a picture, a link or a piece: the person's tap does.

import { randomUUID } from "node:crypto";

import type { LoopTool, ToolAnswer } from "@lifewright/chat";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";

import { outfits, stylistLooks, stylistSeries, tasteNotes } from "#/db/schema";
import { missingLabel, missingSlots, type Slots } from "#/outfits/contract";
import {
	inColour,
	type Piece,
	type Rack,
	SLOT_IDS,
	SlotIdSchema,
	slotOf,
	stockInSize,
	WebAddress,
} from "#/rack/contract";
import { oneLine, pieceRow, pieceWhole, untrusted } from "#/rack/present";
import { rackOf } from "#/rack/rack.server";
import { FAMILIES, rankPieces } from "#/rack/search";
import type { Me } from "#/server/me";

import {
	type FoundLink,
	type PieceCard,
	SERIES_LOOKS_MAX,
	SERIES_LOOKS_MIN,
	type SeriesTile,
	STYLIST_LIMITS,
	type StylistBlock,
	type StylistEvent,
} from "./contract";
import { noteRefusal } from "./rules";
import { lookView, notesOf, seriesView } from "./store.server";

export type Turn = {
	me: Me;
	conversationId: string;
	/** a block at the end of the message, kept and streamed */
	block: (block: StylistBlock) => void;
	emit: (event: Unnumbered) => void;
	/** pages that a search gave or that the person pasted, by address, with their title: nothing else can be shown */
	links: Map<string, string>;
	/** set by ask: the answer ends there */
	asked: boolean;
};
/** An event before it has its number. */
export type Unnumbered = StylistEvent extends infer E
	? E extends { seq: number }
		? Omit<E, "seq">
		: never
	: never;

type Tool = LoopTool<ToolAnswer> & {
	/** what the thread shows while it runs; none for a tool that shows a block */
	step?: string;
};
const tool = <S extends z.ZodRawShape>(t: {
	name: string;
	description: string;
	inputSchema: S;
	step?: string;
	run: (args: z.output<z.ZodObject<S>>) => Promise<ToolAnswer> | ToolAnswer;
}) => t as unknown as Tool;

const no = (text: string): ToolAnswer => ({ text, error: true });
const json = (x: unknown) => JSON.stringify(x);

const PieceRef = z.object({
	piece_id: z.string(),
	colour: z
		.string()
		.optional()
		.describe("the colour code; left out: the first colour of the piece"),
});
const LookSlots = z.object({
	shoes: PieceRef,
	bottom: PieceRef,
	base: PieceRef.optional(),
	knit: PieceRef.optional(),
	outer: PieceRef.optional(),
});
type LookSlots = z.output<typeof LookSlots>;

/** The slots of an outfit, from the pieces of a look. */
export const slotsOf = (l: {
	items: readonly PieceCard[];
	outerOpen: boolean;
}): Slots => ({
	...Object.fromEntries(l.items.map((c) => [c.slot, c.pieceId])),
	outerOpen: l.outerOpen,
	colours: Object.fromEntries(l.items.map((c) => [c.slot, c.colour])),
});

export function toolsOf(turn: Turn, voices: readonly string[]): Tool[] {
	const { me, block, emit } = turn;
	const { db } = me;
	let known: Promise<Rack> | null = null;
	/** read once for an answer: what is on it does not change under the stylist's feet */
	const rack = () => (known ??= rackOf(me).read());

	function card(
		p: Piece,
		code: string | undefined,
		reason: string | null,
	): PieceCard {
		const c = inColour(p, code);
		return {
			pieceId: p.id,
			colour: c.code,
			colourName: c.name,
			hex: c.hex,
			slot: slotOf(p.category),
			brand: p.brand,
			name: p.name,
			url: c.url,
			price: c.price,
			currency: p.currency,
			owned: p.owned,
			photo: c.photos[c.ref] ?? null,
			reason,
		};
	}

	/** The pieces of a look, checked as an outfit is, or what is wrong in words. */
	async function build(slots: LookSlots) {
		const { pieces } = await rack();
		const problems: string[] = [];
		const ids: Partial<Slots> = {};
		const cards: PieceCard[] = [];
		for (const slot of SLOT_IDS) {
			const ref = slots[slot];
			if (!ref) continue;
			const p = pieces.find((x) => x.id === ref.piece_id);
			if (!p) problems.push(`${ref.piece_id} is not on the rack`);
			else if (slotOf(p.category) !== slot)
				problems.push(
					`${p.id} goes under ${slotOf(p.category)}, not under ${slot}`,
				);
			else if (ref.colour && !p.colours.some((c) => c.code === ref.colour))
				problems.push(`${p.id} has no colour ${ref.colour}`);
			else {
				ids[slot] = p.id;
				cards.push(card(p, ref.colour, null));
			}
		}
		if (!problems.length)
			for (const slot of missingSlots(
				ids,
				(id) => pieces.find((p) => p.id === id)?.category,
			))
				problems.push(`it needs ${missingLabel(slot)}`);
		return { cards, problems };
	}

	/** What the card shows, piece by piece, so that the words that follow name the same colours. */
	async function shown(cards: readonly PieceCard[]) {
		const { pieces, sizes } = await rack();
		return cards.map((c) => {
			const p = pieces.find((x) => x.id === c.pieceId);
			const stock = p
				? stockInSize(p.category, inColour(p, c.colour).sizes, sizes)
				: "unknown";
			return {
				slot: c.slot,
				price: c.price,
				currency: c.currency,
				owned: c.owned,
				...(stock === "out" && !c.owned
					? { warning: `out of stock in their size on ${p?.readDay}` }
					: {}),
				...untrusted({ piece: `${c.brand} ${c.name}`, colour: c.colourName }),
			};
		});
	}

	async function keepLook(cards: PieceCard[], outerOpen: boolean, why: string) {
		const [row] = await db
			.insert(stylistLooks)
			.values({
				id: randomUUID(),
				owner: me.owner,
				conversationId: turn.conversationId,
				items: cards,
				outerOpen,
				why,
			})
			.returning();
		const look = lookView(row as typeof stylistLooks.$inferSelect);
		emit({ type: "look", look });
		return look;
	}

	/** Why an outfit cannot be shown as made; null when it can. */
	async function notMade(id: string) {
		const [o] = await db
			.select({ picture: outfits.picture })
			.from(outfits)
			.where(
				and(
					eq(outfits.id, id),
					eq(outfits.owner, me.owner),
					isNull(outfits.removedAt),
				),
			);
		if (!o) return `there is no outfit ${id}: take an id from my_outfits`;
		return o.picture ? null : `outfit ${id} has no picture`;
	}

	const tools: Tool[] = [
		tool({
			name: "search_rack",
			description:
				"Looks on the rack: what they own and what they are thinking of buying. The words rank, they do not all have to be there (garment, colour, material, cut, brand). Up to 12 pieces with their id, colour, price, whether they own it, and whether the page had their size.",
			inputSchema: {
				slot: SlotIdSchema.optional(),
				words: z.string().max(120).optional(),
				colours: z.array(z.enum(FAMILIES)).max(4).optional(),
				owned: z
					.enum(["all", "owned", "new"])
					.optional()
					.describe("owned: theirs. new: not bought yet"),
				max_price: z.number().positive().optional(),
				style: z.enum(["casual", "gym"]).optional(),
			},
			step: "Looking on the rack",
			async run(a) {
				const { pieces, sizes } = await rack();
				const found = rankPieces(
					pieces,
					{
						words: a.words,
						slot: a.slot,
						style: a.style,
						filters: {
							families: a.colours ?? [],
							maxPrice: a.max_price ?? null,
							owned: a.owned ?? "all",
						},
					},
					sizes,
				);
				if (!pieces.length)
					return {
						text: "The rack is empty. They add a piece with a link, a photo or a screenshot, on the Rack tab.",
					};
				if (!found.length)
					return {
						text: "Nothing on the rack answers. Try fewer or other words, another colour, or no filter.",
					};
				return {
					text: `${found.length} on the rack${found.length > 12 ? ", the best 12" : ""}:\n${found
						.slice(0, 12)
						.map((m) => json(pieceRow(m.piece, m.colour, sizes)))
						.join("\n")}`,
				};
			},
		}),
		tool({
			name: "get_pieces",
			description:
				"Everything about up to 12 pieces of the rack: each colour with its price and sizes, the material, the fit, what it looks like, their note.",
			inputSchema: { ids: z.array(z.string()).min(1).max(12) },
			step: "Reading the details",
			async run({ ids }) {
				const { pieces, away, sizes } = await rack();
				const found = [...pieces, ...away].filter((p) => ids.includes(p.id));
				if (!found.length) return no("None of these ids is on the rack.");
				return {
					text: found.map((p) => json(pieceWhole(p, sizes))).join("\n"),
				};
			},
		}),
		tool({
			name: "my_outfits",
			description:
				"The outfits they made, the last 20, with their ids: which they liked or approved, which have a picture.",
			inputSchema: {},
			step: "Looking at your outfits",
			async run() {
				const rows = await db
					.select()
					.from(outfits)
					.where(and(eq(outfits.owner, me.owner), isNull(outfits.removedAt)))
					.orderBy(desc(outfits.createdAt))
					.limit(20);
				if (!rows.length) return { text: "They have made no outfit yet." };
				return {
					text: rows
						.map((o) =>
							json({
								outfit_id: o.id,
								day: o.createdAt.toISOString().slice(0, 10),
								liked: o.liked,
								approved: o.approved,
								picture: o.status,
								pieces: o.pieces.map((p) => ({
									slot: p.slot,
									id: p.pieceId,
									colour: p.colour.code,
									...untrusted({
										piece: `${p.brand} ${p.name}`,
										colour_name: p.colour.name,
									}),
								})),
							}),
						)
						.join("\n"),
				};
			},
		}),
		tool({
			name: "show_pieces",
			description:
				"Shows up to 8 pieces of the rack as tiles, each with one short reason.",
			inputSchema: {
				pieces: z
					.array(PieceRef.extend({ reason: z.string().max(140) }))
					.min(1)
					.max(8),
			},
			async run({ pieces: refs }) {
				const { pieces } = await rack();
				const cards = refs.flatMap((r) => {
					const p = pieces.find((x) => x.id === r.piece_id);
					return p ? [card(p, r.colour, r.reason.trim() || null)] : [];
				});
				if (!cards.length)
					return no("Nothing was shown: these ids are not on the rack.");
				block({ type: "items", items: cards });
				return { text: `Shown:\n${json(await shown(cards))}` };
			},
		}),
		tool({
			name: "show_links",
			description:
				"Shows pages found by a web search, or that they pasted, as links they can open or add to their rack. Only addresses that came from there. No price is shown: the app does not know it before the page is read.",
			inputSchema: {
				links: z
					.array(z.object({ url: WebAddress, why: z.string().max(140) }))
					.min(1)
					.max(6),
			},
			run({ links }) {
				const shownLinks = links.flatMap(({ url, why }): FoundLink[] => {
					const title = turn.links.get(url);
					return title === undefined
						? []
						: [
								{
									url,
									title: oneLine(title, 120),
									site: new URL(url).hostname.replace(/^www\./, ""),
									why: why.trim() || null,
								},
							];
				});
				if (!shownLinks.length)
					return no(
						"Nothing was shown: these addresses came neither from a search nor from the person.",
					);
				block({ type: "links", links: shownLinks });
				return {
					text: `${shownLinks.length} shown. None is on the rack: they add one with a tap if they want it.`,
				};
			},
		}),
		tool({
			name: "ask",
			description:
				"Asks one question with 2 to 8 short answers to tap. They can write their own instead. Then stop.",
			inputSchema: {
				question: z.string().min(1).max(200),
				choices: z.array(z.string().min(1).max(40)).min(2).max(8),
				multiple: z
					.boolean()
					.default(false)
					.describe("several answers can be chosen together"),
			},
			run(q) {
				block({ type: "ask", ...q, answer: null });
				turn.asked = true;
				return { text: "The question is shown. Wait for the answer." };
			},
		}),
		tool({
			name: "propose_outfit",
			description:
				"Proposes a whole look on a card: shoes and a bottom, a base layer or a knit (a dress needs neither), a coat or jacket if it helps. They try it on or keep it flat with a tap; you do neither. When a problem comes back, repair the look and call again.",
			inputSchema: {
				slots: LookSlots,
				outer_open: z.boolean().default(true),
				why: z.string().min(1).max(320).describe("one or two sentences"),
			},
			async run(a) {
				const { cards, problems } = await build(a.slots);
				if (problems.length)
					return no(`The look was not shown: ${problems.join("; ")}.`);
				const look = await keepLook(cards, a.outer_open, a.why.trim());
				block({ type: "look", lookId: look.id });
				return {
					text: `The look is shown, name each piece with these colours:\n${json({ to_buy: look.total, pieces: await shown(cards) })}`,
				};
			},
		}),
		tool({
			name: "propose_series",
			description: `Proposes ${SERIES_LOOKS_MIN} to ${SERIES_LOOKS_MAX} looks on one board, to compare. One thing changes from look to look, and the label names it. They make all the pictures with one tap, at the price written there, then vote; the vote comes back as their message.`,
			inputSchema: {
				title: z.string().min(1).max(40).describe('"Trousers"'),
				axis: z
					.string()
					.min(1)
					.max(160)
					.describe("one sentence: what changes and what stays"),
				reference_outfit_id: z
					.string()
					.optional()
					.describe(
						"an outfit of theirs that has its picture, shown beside at no cost",
					),
				looks: z
					.array(
						z.object({
							label: z.string().min(1).max(30).describe('"Navy trousers"'),
							slots: LookSlots,
							outer_open: z.boolean().default(true),
						}),
					)
					.min(SERIES_LOOKS_MIN)
					.max(SERIES_LOOKS_MAX),
			},
			async run(a) {
				const problems: string[] = [];
				const reference = a.reference_outfit_id;
				if (reference) {
					const why = await notMade(reference);
					if (why) problems.push(`the reference: ${why}`);
				}
				const built = [];
				for (const l of a.looks) {
					const b = await build(l.slots);
					if (b.problems.length)
						problems.push(`"${l.label}": ${b.problems.join(", ")}`);
					built.push({ ...l, ...b });
				}
				if (problems.length)
					return no(`The board was not shown: ${problems.join("; ")}.`);
				const tiles: SeriesTile[] = reference
					? [
							{
								id: randomUUID(),
								lookId: null,
								outfitId: reference,
								label: "Reference",
								reference: true,
							},
						]
					: [];
				for (const l of built) {
					const look = await keepLook(l.cards, l.outer_open, l.label.trim());
					tiles.push({
						id: randomUUID(),
						lookId: look.id,
						outfitId: null,
						label: l.label.trim(),
						reference: false,
					});
				}
				const [row] = await db
					.insert(stylistSeries)
					.values({
						id: randomUUID(),
						owner: me.owner,
						conversationId: turn.conversationId,
						title: a.title.trim(),
						axis: a.axis.trim(),
						tiles,
						status: "proposed",
					})
					.returning();
				const series = seriesView(row as typeof stylistSeries.$inferSelect);
				emit({ type: "series", series });
				block({ type: "series", seriesId: series.id });
				return {
					text: `The board is shown with ${built.length} looks. Say what it tests, and that they can make the pictures and vote.\n${json(
						await Promise.all(
							built.map(async (l) => ({
								label: l.label,
								pieces: await shown(l.cards),
							})),
						),
					)}`,
				};
			},
		}),
		tool({
			name: "present_pick",
			description:
				"Shows the outfit they settled on: the same winner twice, or their own word. The card offers to keep it in a collection (you suggest the name), a finer picture, a link for friends to vote. You create none of it.",
			inputSchema: {
				outfit_id: z.string(),
				why: z.string().min(1).max(320),
				collection_name: z.string().min(1).max(60),
			},
			async run(a) {
				const why = await notMade(a.outfit_id);
				if (why) return no(`The pick was not shown: ${why}.`);
				block({
					type: "pick",
					outfitId: a.outfit_id,
					why: a.why.trim(),
					collectionName: a.collection_name.trim(),
				});
				return { text: "The pick is shown. The rest is theirs to tap." };
			},
		}),
		tool({
			name: "remember",
			description: `Notes one lasting taste they stated, for the next conversations: ${STYLIST_LIMITS.noteChars} characters at most. Never their body or their health. They see it, and can take it back.`,
			inputSchema: { note: z.string().max(300) },
			async run({ note }) {
				const text = oneLine(note, 300);
				const why = noteRefusal(
					text,
					(await notesOf(me)).map((n) => n.text),
				);
				if (why) return no(why);
				const id = randomUUID();
				await db.insert(tasteNotes).values({ id, owner: me.owner, body: text });
				block({ type: "note", noteId: id, text });
				return { text: "Noted, and shown with an Undo." };
			},
		}),
	];
	if (!voices.length) return tools;
	return [
		...tools,
		tool({
			name: "knowledge_search",
			description: `What ${voices.join(", ")} really said about something. Two to five words, then other words: a whole sentence finds less. The latest position is the advice; one with "replaced" is history.`,
			inputSchema: { words: z.string().min(1).max(200) },
			step: "Reading what they said",
			async run({ words }) {
				const { found } = await me.knowledge.search(words, { limit: 8 });
				if (!found.length)
					return {
						text: "Nothing found. Try other words before you say that they do not speak of it.",
					};
				return {
					text: found
						.map((s) =>
							json({
								id: s.id,
								subject: s.subject,
								date: s.date,
								guest: s.guest,
								replaced: Boolean(s.replacedBy),
								...untrusted({
									who: s.voice,
									says: s.says,
									holds_for: s.for,
									now_says: s.latest?.says,
								}),
							}),
						)
						.join("\n"),
				};
			},
		}),
		tool({
			name: "knowledge_quote",
			description:
				"Shows one statement with its exact words, who said it and the link to where. Before you rely on it in your answer.",
			inputSchema: { id: z.string(), subject: z.string().optional() },
			async run({ id, subject }) {
				const source = await me.knowledge.statement(id, { subject });
				if (!source) return no("This statement is not held: search again.");
				block({ type: "source", source });
				return {
					text: `Shown with its link.\n${json(untrusted({ who: source.voice, exact_words: source.quote, title: source.title }))}`,
				};
			},
		}),
	];
}
