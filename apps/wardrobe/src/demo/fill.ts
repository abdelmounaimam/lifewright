// Fills the app on this computer with an invented wardrobe, to look at its screens: in its folder, with the app stopped,
// `node --import @lifewright/app/ts-hooks src/demo/fill.ts dev`. "dev" is the person: the access code of a copy that
// nobody set up. With a second name (`… robin noor`, both in ACCESS_CODES), that one dresses the first. Clothes and
// pictures are drawn by the app, nothing is asked of anyone, and it refuses to touch a rack that exists.

import { randomUUID } from "node:crypto";

import type { CategoryId, NewPiece } from "#/rack/contract";

for (const [name, value] of [
	["IMAGE_MOCK", "1"],
	["IMAGE_MOCK_DELAY_MS", "0"],
	["IMAGE_MOCK_FAIL_RATE", "0"],
	["FAKE_LLM", "1"],
	["FAKE_LLM_DELAY_MS", "0"],
] as const)
	// oxlint-disable-next-line eslint/no-restricted-properties -- the demo asks nothing of a service, whatever the keys
	process.env[name] = value;

const { server } = await import("#/server/app.server");
const { voteVisits } = await import("#/db/schema");
const { NewVoteLink } = await import("#/friends/contract");
const { stylingOf } = await import("#/friends/styling.server");
const { votesOf } = await import("#/friends/votes.server");
const { collectionsOf } = await import("#/outfits/collections.server");
const { listOf } = await import("#/outfits/list.server");
const { outfitsOf } = await import("#/outfits/outfits.server");
const { keepPicture } = await import("#/pictures/files.server");
const { profileOf } = await import("#/profile/profile.server");
const { PieceFields } = await import("#/rack/contract");
const { rackOf } = await import("#/rack/rack.server");
const { stylistOf } = await import("#/stylist/stylist.server");
const { drawPiece } = await import("./drawings.server");

type Piece = [
	key: string,
	category: CategoryId,
	name: string,
	price: number | null,
	colours: readonly (readonly [name: string, hex: string])[],
	more?: Partial<NewPiece>,
];
const PIECES: readonly Piece[] = [
	[
		"sneakers",
		"shoes",
		"Plain leather sneakers",
		95,
		[
			["White", "#e9e7e2"],
			["Black", "#26272b"],
		],
		{
			group: "Sneakers",
			material: "Leather",
			owned: true,
			note: "Resoled last spring.",
		},
	],
	[
		"boots",
		"shoes",
		"Ankle boots",
		160,
		[["Brown", "#5d4033"]],
		{
			group: "Boots",
			material: "Suede",
			visual: "Round toe, elastic sides, low heel.",
		},
	],
	[
		"runners",
		"shoes",
		"Running shoes",
		110,
		[["Grey", "#8f9499"]],
		{ group: "Running", style: "gym", owned: true },
	],
	[
		"jeans",
		"trousers",
		"Straight jeans",
		70,
		[
			["Indigo", "#2f3f5c"],
			["Washed black", "#3b3b3e"],
		],
		{ group: "Jeans", material: "Cotton denim", fit: "Straight", owned: true },
	],
	[
		"wide",
		"trousers",
		"Wide pleated trousers",
		89,
		[
			["Charcoal", "#45474c"],
			["Olive", "#5c5f45"],
		],
		{
			group: "Tailored",
			material: "Wool blend",
			fit: "Wide",
			visual: "Two pleats, long, a sharp crease.",
		},
	],
	[
		"chinos",
		"trousers",
		"Cotton chinos",
		55,
		[["Sand", "#c8b491"]],
		{ group: "Chinos", material: "Cotton twill", fit: "Regular" },
	],
	[
		"skirt",
		"skirts",
		"Long wool skirt",
		78,
		[["Rust", "#8f4a34"]],
		{ material: "Wool", visual: "A-line, to the calf, a side zip." },
	],
	[
		"dress",
		"dresses",
		"Belted shirt dress",
		120,
		[["Forest", "#2f4a3c"]],
		{
			material: "Viscose",
			visual: "Shirt collar, long sleeves, a belt of the same cloth.",
		},
	],
	[
		"tee",
		"tees",
		"Heavy cotton T-shirt",
		25,
		[
			["White", "#efeeea"],
			["Navy", "#28334a"],
		],
		{ material: "Cotton", fit: "Boxy", owned: true },
	],
	[
		"oxford",
		"shirts",
		"Oxford shirt",
		59,
		[
			["Light blue", "#a9bfd6"],
			["White", "#f0efec"],
		],
		{
			material: "Cotton",
			fit: "Regular",
			visual: "Button-down collar, one chest pocket.",
		},
	],
	[
		"cardigan",
		"knits",
		"Merino cardigan",
		85,
		[
			["Grey", "#8a8c91"],
			["Wine", "#5f2836"],
		],
		{ material: "Merino wool", visual: "V neck, five buttons, ribbed cuffs." },
	],
	[
		"rollneck",
		"knits",
		"Roll neck",
		null,
		[["Cream", "#ded5c1"]],
		{ material: "Lambswool" },
	],
	[
		"overcoat",
		"coats",
		"Long wool overcoat",
		240,
		[
			["Camel", "#b48a5a"],
			["Black", "#232428"],
		],
		{
			material: "Wool",
			fit: "Straight, to the knee",
			visual: "Notch lapels, three buttons, two flap pockets.",
		},
	],
	[
		"jacket",
		"jackets",
		"Short work jacket",
		105,
		[["Navy", "#26324a"]],
		{
			material: "Cotton canvas",
			visual: "Boxy, four patch pockets, dark buttons.",
			owned: true,
		},
	],
	[
		"raincoat",
		"coats",
		"Hooded raincoat",
		90,
		[["Yellow", "#cfa63a"]],
		{ material: "Recycled nylon", owned: true },
	],
];
const SIZES: Partial<Record<string, readonly string[]>> = {
	shoes: ["39", "40", "41", "42", "43", "44"],
	bottom: ["W29", "W30", "W31", "W32", "W33", "W34"],
};

const [owner = "dev", friend] = process.argv.slice(2);
const me = await server.as(owner);
const rack = rackOf(me);
if ((await rack.read()).pieces.length) {
	console.error(`"${owner}" has a rack already: nothing was changed.`);
	process.exit(1);
}

const profile = profileOf(me);
await profile.confirmAdult();
await profile.change({
	gender: "unspecified",
	measurements: { heightCm: 174 },
	sizes: { top: "M", trousers: "W32", shoeEu: "42" },
	style: { styles: ["casual"], fit: "regular" },
});
await profile.changeChoices({
	occasions: ["Work, three days a week", "A wedding in June"],
	refuses: ["Skinny cuts"],
	budget: 600,
	monthlyLimitUsd: 5,
});
await profile.finish();

const id: Record<string, string> = {};
for (const [
	i,
	[key, category, name, price, colours, more],
] of PIECES.entries()) {
	const labels = SIZES[
		category === "shoes" ? "shoes" : category === "trousers" ? "bottom" : ""
	] ?? ["XS", "S", "M", "L", "XL"];
	const piece = await rack.add(
		PieceFields.parse({
			category,
			name,
			price,
			...more,
			colours: await Promise.all(
				colours.map(async ([colour, hex], c) => ({
					code: colour.toLowerCase(),
					name: colour,
					hex,
					price: null,
					url: null,
					photos: [
						{
							...(await keepPicture(me, await drawPiece({ category, hex }))),
							kind: "flat",
							from: "person",
						},
					],
					sizes: labels.map((label, s) => ({
						label,
						stock: (["in_stock", "low", "out"] as const)[
							(i + c + s) % 5 === 0 ? 2 : (i + s) % 4 === 0 ? 1 : 0
						],
					})),
				})),
			),
		}),
		"typed",
	);
	id[key] = piece.id;
}
await rack.putAway([id.raincoat ?? ""], true);

const outfits = outfitsOf(me);
const wear = (
	keys: Partial<Record<"shoes" | "bottom" | "base" | "knit" | "outer", string>>,
	colours: Record<string, string> = {},
) => ({
	...Object.fromEntries(Object.entries(keys).map(([s, k]) => [s, id[k]])),
	outerOpen: true,
	colours,
});
/** Waits for the queue, which works in this process. */
async function picture(o: { id: string }) {
	for (let i = 0; i < 1200; i++) {
		const now = await outfits.one(o.id);
		if (now?.picture) return now;
		if (now?.status === "failed") break;
		await new Promise((r) => setTimeout(r, 50));
	}
	throw new Error("a picture was not made");
}
const ask = {
	note: "",
	setting: "studio",
	quality: "medium",
	agreedUsd: 1,
} as const;
const work = await picture(
	await outfits.create({
		...ask,
		slots: wear({
			shoes: "boots",
			bottom: "wide",
			base: "oxford",
			outer: "overcoat",
		}),
	}),
);
const weekend = await picture(
	await outfits.create({
		...ask,
		setting: "street",
		slots: wear({
			shoes: "sneakers",
			bottom: "jeans",
			base: "tee",
			outer: "jacket",
		}),
	}),
);
const wedding = await picture(
	await outfits.create({
		...ask,
		slots: wear(
			{ shoes: "boots", bottom: "dress", outer: "overcoat" },
			{ outer: "black" },
		),
	}),
);
const autumn = await picture(
	await outfits.create({
		...ask,
		note: "The cardigan buttoned",
		slots: wear(
			{ shoes: "boots", bottom: "skirt", knit: "cardigan" },
			{ knit: "wine" },
		),
	}),
);
await picture(
	await outfits.newTake({
		kind: "angle",
		id: work.id,
		angle: "back",
		agreedUsd: 1,
	}),
);
await outfits.keep({
	note: "",
	setting: "studio",
	slots: wear({ shoes: "sneakers", bottom: "chinos", knit: "rollneck" }),
});
await outfits.like(work.id, true);
await outfits.like(autumn.id, true);
await outfits.approve(work.id, true);
await outfits.approve(autumn.id, true);
await collectionsOf(me).create({
	name: "For work",
	outfitIds: [work.id, autumn.id],
});
await listOf(me).setBought({
	pieceId: id.boots ?? "",
	colour: "brown",
	day: me.today,
	price: 139,
});

// a link that five friends opened, and four voted on
const shown = [work.id, weekend.id, wedding.id, autumn.id];
const link = await votesOf(me).create(
	NewVoteLink.parse({
		outfitIds: shown,
		title: "Which one for the office?",
		byName: "Robin",
	}),
);
const VOTES = [
	[0, 3, 1],
	[0, 1],
	[3, 0],
	[2, 0],
];
await me.db.insert(voteVisits).values([
	{ linkId: link.id, owner, visitor: randomUUID() },
	...VOTES.map((liked) => ({
		linkId: link.id,
		owner,
		visitor: randomUUID(),
		votedAt: new Date(),
		liked: liked.map((n) => shown[n] as string),
		disliked: shown.filter((_, n) => !liked.includes(n)),
		podium: liked.map((n) => shown[n] as string),
	})),
]);

const stylist = stylistOf(me);
await stylist.addNote("Likes long coats over short knits");
async function answered(conversationId: string) {
	for (let i = 0; i < 400; i++) {
		if (!(await stylist.thread(conversationId))?.run) return;
		await new Promise((r) => setTimeout(r, 25));
	}
}
const talk = await stylist.send({ text: "Something for a dinner on Friday" });
await answered(talk.conversation.id);
await stylist.send({
	text: "A dinner",
	answers: ["A dinner"],
	conversationId: talk.conversation.id,
});
await answered(talk.conversation.id);
const compare = await stylist.send({
	text: "Give me several options for work",
});
await answered(compare.conversation.id);

if (friend) {
	const them = await server.as(friend);
	await stylingOf(me).ask(friend);
	const [asked] = (await stylingOf(them).read()).received;
	await stylingOf(them).answer(asked?.linkId ?? "", true);
	const o = await picture(
		await outfitsOf(them).create({
			...ask,
			forOwner: owner,
			slots: wear(
				{ shoes: "sneakers", bottom: "wide", base: "tee", knit: "cardigan" },
				{ bottom: "olive", base: "navy" },
			),
		}),
	);
	await stylingOf(them).suggest({
		forOwner: owner,
		outfitIds: [o.id],
		title: "Try green for once",
	});
}

// the title of a conversation is written after its answer
await new Promise((r) => setTimeout(r, 300));
await server.closeDb();
console.log(`An invented wardrobe is there for "${owner}".`);
process.exit(0);
