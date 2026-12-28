// An outfit, a list, a link as the assistant reads them. Words that a shop or a person wrote are inside `untrusted_text`.

import type { VoteLinks } from "#/friends/contract";
import {
	isBeingMade,
	type Outfit,
	type ShoppingList,
} from "#/outfits/contract";
import { untrusted } from "#/rack/present";

export const outfitData = (o: Outfit) => ({
	id: o.id,
	day: o.createdAt.slice(0, 10),
	picture:
		o.status === "flat"
			? "none, laid flat"
			: o.status === "queued"
				? `waiting, number ${o.place ?? "?"} in the queue`
				: o.status === "running"
					? "being made"
					: o.status,
	liked: o.liked,
	approved: o.approved,
	setting: o.setting,
	view: o.angle,
	quality: o.quality,
	made_from: o.parentId,
	...(o.changedSlot ? { changed: o.changedSlot } : {}),
	...(o.failure
		? { failed_because: `${o.failure.title}. ${o.failure.message}` }
		: {}),
	...(isBeingMade(o) ? { expected_usd: o.expectedUsd } : {}),
	cost_usd: o.costUsd,
	...(o.styledFor ? { for_person: o.styledFor.id } : {}),
	...untrusted({
		note: o.note,
		made_by: o.styledBy,
		for_name: o.styledFor?.name,
	}),
	pieces: o.pieces.map((p) => ({
		slot: p.slot,
		id: p.pieceId,
		colour: p.colour.code,
		price: p.price,
		currency: p.currency,
		owned: p.owned,
		on_the_rack: p.here,
		...untrusted({ brand: p.brand, name: p.name, colour_name: p.colour.name }),
	})),
});

export const listData = (l: ShoppingList) => ({
	budget: l.budget,
	to_buy: l.toBuy,
	bought: l.bought,
	other_currencies: l.others,
	without_a_price: l.unpriced,
	lines: l.lines.map((x) => ({
		piece_id: x.pieceId,
		colour: x.colour.code,
		price: x.price,
		currency: x.currency,
		read_on: x.readDay,
		bought_on: x.boughtDay,
		in_outfits: x.outfitIds,
		...untrusted({
			brand: x.brand,
			name: x.name,
			colour_name: x.colour.name,
			link: x.url,
		}),
	})),
});

export const linksData = ({ links, origin }: VoteLinks) =>
	links.map((l) => ({
		id: l.id,
		address: `${origin ?? ""}${l.path}`,
		open: l.open,
		ends: l.endsAt,
		closed_by_them: l.revokedAt !== null,
		opened_by: l.views,
		votes: l.voters,
		...untrusted({ title: l.title, name_shown: l.byName }),
		outfits: l.scores.map((s) => ({
			id: s.outfitId,
			likes: s.likes,
			dislikes: s.dislikes,
			points: s.points,
			gold: s.gold,
			silver: s.silver,
			bronze: s.bronze,
		})),
	}));
