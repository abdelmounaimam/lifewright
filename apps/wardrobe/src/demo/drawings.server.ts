// Clothes drawn by the code, in plain shapes: the pieces of the invented rack, and the pictures the app makes when no
// service makes them (IMAGE_MOCK=1). Nothing here shows a person.

import sharp from "sharp";

import type { Angle } from "#/outfits/contract";
import type { CategoryId } from "#/rack/contract";

export type Drawn = { category: CategoryId; hex: string | null };

const FALLBACK = "#8a8a86";
const tone = (hex: string, by: number) => {
	const n = Number.parseInt(hex.slice(1), 16);
	const part = (shift: number) =>
		Math.max(0, Math.min(255, Math.round(((n >> shift) & 255) + by)))
			.toString(16)
			.padStart(2, "0");
	return `#${part(16)}${part(8)}${part(0)}`;
};

/** Each piece on a grid of 200 by 300, where a body would stand: shoulders at 70, hips at 160, feet at 290. */
const SHAPES: Record<CategoryId, (line: string, open: boolean) => string> = {
	tees: () =>
		'<path d="M78 66 L100 74 L122 66 L150 84 L141 112 L128 106 L128 168 L72 168 L72 106 L59 112 L50 84 Z"/>',
	shirts: (line) =>
		`<path d="M80 64 L100 78 L120 64 L142 78 L150 156 L136 160 L129 104 L130 178 L70 178 L71 104 L64 160 L50 156 L58 78 Z"/><path d="M100 78 V178 M88 66 L100 78 L112 66" fill="none" stroke="${line}" stroke-width="1.500"/>`,
	knits: (line) =>
		`<path d="M80 65 Q100 78 120 65 L146 78 L153 160 L137 163 L130 106 L131 172 L69 172 L70 106 L63 163 L47 160 L54 78 Z"/><path d="M69 166 H131 M81 68 Q100 82 119 68" fill="none" stroke="${line}" stroke-width="2"/>`,
	trousers: (line) =>
		`<path d="M72 156 H128 L133 282 L106 282 L100 186 L94 282 L67 282 Z"/><path d="M72 163 H128" stroke="${line}" stroke-width="1.500"/>`,
	skirts: () => '<path d="M74 156 H126 L142 232 Q100 240 58 232 Z"/>',
	dresses: () =>
		'<path d="M80 66 Q100 82 120 66 L132 78 L125 104 L124 150 L146 244 Q100 254 54 244 L76 150 L75 104 L68 78 Z"/>',
	coats: (line, open) =>
		open
			? '<path d="M78 62 L90 72 L84 236 L58 236 L62 106 L58 164 L42 160 L52 76 Z"/><path d="M122 62 L110 72 L116 236 L142 236 L138 106 L142 164 L158 160 L148 76 Z"/>'
			: `<path d="M78 62 L100 80 L122 62 L148 76 L158 160 L142 164 L138 106 L142 236 L58 236 L62 106 L58 164 L42 160 L52 76 Z"/><path d="M100 80 V236" stroke="${line}" stroke-width="1.500"/>`,
	jackets: (line, open) =>
		open
			? '<path d="M78 62 L90 72 L86 172 L62 172 L64 106 L60 160 L44 157 L53 76 Z"/><path d="M122 62 L110 72 L114 172 L138 172 L136 106 L140 160 L156 157 L147 76 Z"/>'
			: `<path d="M78 62 L100 78 L122 62 L147 76 L156 157 L140 160 L136 106 L138 172 L62 172 L64 106 L60 160 L44 157 L53 76 Z"/><path d="M100 78 V172" stroke="${line}" stroke-width="1.500"/>`,
	shoes: (line) =>
		`<path d="M66 278 L92 278 L94 288 L62 292 Q56 288 66 278 Z M108 278 L134 278 Q144 288 138 292 L106 288 Z"/><path d="M60 291 L94 288 M106 288 L140 291" stroke="${line}" stroke-width="2.500"/>`,
};
/** What is worn over what, from the skin out. */
const ORDER: CategoryId[] = [
	"shoes",
	"tees",
	"shirts",
	"trousers",
	"skirts",
	"dresses",
	"knits",
	"jackets",
	"coats",
];

const shape = (p: Drawn, open: boolean) => {
	const hex = p.hex ?? FALLBACK;
	const line = tone(hex, Number.parseInt(hex.slice(3, 5), 16) > 90 ? -45 : 55);
	return `<g fill="${hex}" stroke="${line}" stroke-width=".6" stroke-linejoin="round">${SHAPES[p.category](line, open)}</g>`;
};

/** Where to look at in the grid to see one piece from close. */
const VIEW: Record<CategoryId, string> = {
	shoes: "44 246 112 60",
	trousers: "30 148 140 146",
	skirts: "34 138 132 116",
	dresses: "4 54 192 206",
	knits: "30 48 140 130",
	tees: "34 50 132 134",
	shirts: "30 50 140 142",
	coats: "4 48 192 200",
	jackets: "30 46 140 140",
};

const jpeg = (svg: string) =>
	sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();

/** One piece, alone on a light ground, 900 by 900. */
export const drawPiece = (p: Drawn) =>
	jpeg(
		`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900" viewBox="0 0 900 900"><rect width="900" height="900" fill="#f1f0ee"/><svg x="70" y="70" width="760" height="760" viewBox="${VIEW[p.category]}">${shape(p, false)}</svg></svg>`,
	);

/** An outfit on a mannequin without a face, 1024 by 1536. */
export function drawOutfit(
	pieces: readonly Drawn[],
	o: { outerOpen: boolean; angle: Angle; street: boolean },
) {
	const ordered = [...pieces].sort(
		(a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category),
	);
	const ground = o.street ? "#cfd2d1" : "#e4e3e0";
	const turn = { front: 1, three_quarter: 0.82, back: -1 }[o.angle];
	return jpeg(
		`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1536" viewBox="0 0 200 300"><rect width="200" height="300" fill="${ground}"/><rect y="262" width="200" height="38" fill="${tone(ground, -14)}"/><ellipse cx="100" cy="291" rx="52" ry="5" fill="${tone(ground, -34)}"/><g transform="translate(100 0) scale(${turn} 1) translate(-100 0)"><g fill="#b9b7b2"><ellipse cx="100" cy="36" rx="12.500" ry="17"/><path d="M94 50 H106 V62 L126 70 L134 150 L126 152 L122 110 L124 160 L114 284 H104 L100 190 L96 284 H86 L76 160 L78 110 L74 152 L66 150 L74 70 L94 62 Z"/></g>${ordered.map((p) => shape(p, o.outerOpen && o.angle !== "back")).join("")}</g></svg>`,
	);
}
