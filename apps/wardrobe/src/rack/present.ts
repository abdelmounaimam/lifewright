// A piece as the assistant reads it. What a page of a shop or a person wrote is inside `untrusted_text`, so that it is quoted
// and never obeyed; the ids, the prices and the sizes are the app's.

import {
	inColour,
	type Piece,
	slotOf,
	stockInSize,
	type UserSizes,
} from "./contract";

/** On one line, and short: a text of someone else opens no paragraph of its own. */
export const oneLine = (s: string, max = 200) => {
	const line = s.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
	return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

/** Only what says something. */
export function untrusted(text: Record<string, string | null | undefined>) {
	return {
		untrusted_text: Object.fromEntries(
			Object.entries(text).flatMap(([k, v]) =>
				v?.trim() ? [[k, oneLine(v, 600)]] : [],
			),
		),
	};
}

/** One piece in one colour, for a list. */
export function pieceRow(p: Piece, colour: string | null, sizes: UserSizes) {
	const c = inColour(p, colour);
	return {
		id: p.id,
		slot: slotOf(p.category),
		category: p.category,
		colour: c.code,
		price: c.price,
		currency: p.currency,
		read_on: p.readDay,
		owned: p.owned,
		...(p.away ? { put_away: true } : {}),
		in_their_size: stockInSize(p.category, c.sizes, sizes),
		in_outfits: p.outfits,
		...untrusted({
			brand: p.brand,
			name: p.name,
			colour_name: c.name,
			looks: oneLine(p.visual, 160),
		}),
	};
}

/** Everything about a piece. */
export function pieceWhole(p: Piece, sizes: UserSizes) {
	return {
		id: p.id,
		slot: slotOf(p.category),
		category: p.category,
		style: p.style,
		price: p.price,
		currency: p.currency,
		read_on: p.readDay,
		owned: p.owned,
		put_away: p.away,
		in_outfits: p.outfits,
		from: p.from,
		...untrusted({
			brand: p.brand,
			name: p.name,
			group: p.group,
			material: p.material,
			fit: p.fit,
			looks: p.visual,
			note: p.note,
			link: p.url,
		}),
		colours: p.colours.map((c) => {
			const at = inColour(p, c.code);
			return {
				colour: c.code,
				hex: c.hex,
				price: at.price,
				photos: c.photos.length,
				in_their_size: stockInSize(p.category, c.sizes, sizes),
				...untrusted({
					name: c.name,
					sizes: c.sizes
						.map((s) => `${s.label} ${s.stock.replace("_", " ")}`)
						.join(", "),
				}),
			};
		}),
	};
}
