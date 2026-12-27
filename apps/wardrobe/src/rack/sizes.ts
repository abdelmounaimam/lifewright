import { z } from "zod";

/*
 * Sizes: a piece keeps the sizes its page gave, as the shop labels them, and the app compares them with the person's.
 * A canonical form is kept next to each label (`norm`), because the same label means different things from one shop to
 * the next: a "40" is a French trouser size in one (about W31) and a waist in inches in another, a "48" is a suit size
 * (M) here and a French size (W39) there.
 *
 * Canonical forms:
 *   ONE              one size fits all ("TU", "One size")
 *   M, S/M, 2XL      letters, several when the shop sells a double size
 *   W31              waist in inches (the length is dropped: "31/32", "W31 L34", "031")
 *   FR40             French and EU trouser sizes (40 is a W30 or W31)
 *   IT48             Italian and German suit sizes (48 is an M, or a W31 for trousers)
 *   C39-40, C41      shirt collar in centimetres (39-40 is an M)
 *   EU42, EU42.67, EU41-42   shoes (42 2/3 is 42.67)
 */

export const SizeStock = z.enum(["in_stock", "low", "out", "unknown"]);
export type SizeStock = z.infer<typeof SizeStock>;

/** One size of a colour, in shop order. */
export const SizeEntry = z.object({
	/** As the shop writes it: "M", "W31 L32", "42 2/3", "40". */
	label: z.string().max(40),
	/** Canonical form (see above), absent when it is the label itself ("M") or the label could not be read. */
	norm: z.string().max(40).optional(),
	stock: SizeStock,
});
export type SizeEntry = z.infer<typeof SizeEntry>;

/**
 * A person's sizes. `top`: a letter ("M"). `trousers`: a waist ("W31") or a French/EU size ("40"). `shoeEu`: one size
 * ("42", "42.5", "42 2/3") or a range ("41-42").
 */
export const UserSizes = z.object({
	top: z.string().max(20).nullable(),
	trousers: z.string().max(20).nullable(),
	shoeEu: z.string().max(20).nullable(),
});
export type UserSizes = z.infer<typeof UserSizes>;

/** How a shop numbers a size without letters, when the label alone is ambiguous. */
export type SizeSystem = "waist" | "fr" | "it" | "collar";

type Family = "shoes" | "trousers" | "tops";
const familyOf = (category: string): Family =>
	category === "shoes"
		? "shoes"
		: category === "trousers" || category === "skirts"
			? "trousers"
			: "tops";

const LETTERS = [
	"3XS",
	"2XS",
	"XS",
	"S",
	"M",
	"L",
	"XL",
	"2XL",
	"3XL",
	"4XL",
	"5XL",
];
const WORDS: Record<string, string> = {
	XXXS: "3XS",
	XXS: "2XS",
	XXL: "2XL",
	XXXL: "3XL",
	XXXXL: "4XL",
	SMALL: "S",
	MEDIUM: "M",
	LARGE: "L",
	"X-SMALL": "XS",
	XSMALL: "XS",
	"X-LARGE": "XL",
	XLARGE: "XL",
	"XX-LARGE": "2XL",
	XXLARGE: "2XL",
};

function letter(token: string): string | null {
	const t = token.replace(/\.+$/, "");
	const w = WORDS[t] ?? t;
	return LETTERS.includes(w) ? w : null;
}

/** Shop label cleaned for parsing: upper case, no parentheses, no "EU"/"Taille" prefix, single spaces. */
function clean(label: string) {
	return label
		.toUpperCase()
		.replace(/\(.*?\)/g, " ")
		.replace(/INCH(ES)?$/, "")
		.replace(/^(TAILLE|SIZE|EU|FR)\s*:?\s+/, "")
		.replace(/\s+/g, " ")
		.trim();
}

const CANONICAL =
	/^(ONE|W\d{2}|FR\d{2}|IT\d{2}|C\d{2}(-\d{2})?|EU\d{2}(\.\d+)?(-\d{2}(\.\d+)?)?|(3XS|2XS|XS|S|M|L|XL|2XL|3XL|4XL|5XL)(\/(3XS|2XS|XS|S|M|L|XL|2XL|3XL|4XL|5XL))*)$/;

/** 42 2/3 → 42.67, 42,5 → 42.5. Null when the text is not a shoe size. */
function shoeNumber(s: string): number | null {
	const m = /^(\d{2})(?:[.,](\d+))?(?:\s*(\d)\/(\d))?$/.exec(s.trim());
	if (!m) return null;
	let v = Number(m[1]);
	if (m[2]) v += Number(`0.${m[2]}`);
	if (m[3] && m[4] && Number(m[4]) > 0) v += Number(m[3]) / Number(m[4]);
	return v >= 15 && v <= 56 ? Math.round(v * 100) / 100 : null;
}

/**
 * The canonical form of a shop label for a category, or undefined when it cannot be read. `system` says how the shop
 * numbers sizes when the label is a bare number (French trouser sizes, suit sizes). Already
 * canonical forms come back unchanged.
 */
export function normaliseSize(
	category: string,
	label: string,
	system?: SizeSystem,
): string | undefined {
	const family = familyOf(category);
	const raw = label.trim().toUpperCase();
	if (CANONICAL.test(raw)) return raw;
	const s = clean(label);
	if (!s) return undefined;
	if (/^(TU|T\.U\.?|ONE ?SIZE|OS|ONESIZE|UNI|UNIQUE|TAILLE UNIQUE|U)$/.test(s))
		return "ONE";

	if (family === "shoes") {
		const range = /^(\d{2}(?:[.,]\d)?)\s*[-/]\s*(\d{2}(?:[.,]\d)?)$/.exec(s);
		if (range) {
			const a = shoeNumber(range[1]);
			const b = shoeNumber(range[2]);
			if (a !== null && b !== null && b > a && b - a <= 2) return `EU${a}-${b}`;
		}
		const v = shoeNumber(s.replace(/^EU\s*/, ""));
		return v !== null && v >= 30 ? `EU${v}` : undefined;
	}

	// Letters: "M", "M.", "XXL", "S/M", "M-L", "M Long" , "Medium".
	const whole = letter(s);
	if (whole) return whole;
	const pair = /^([A-Z-]+)\s*[/-]\s*([A-Z-]+)$/.exec(s);
	if (pair) {
		const a = letter(pair[1]);
		const b = letter(pair[2]);
		if (a && b) return `${a}/${b}`;
	}
	const head = letter(s.split(" ")[0]);
	if (head) return head;

	if (family === "trousers") {
		// "31inch", "31 in", 31": a waist; "79 cm": a waist in centimetres.
		const inches = /^(\d{2})\s*(INCH(ES)?|IN|")$/.exec(raw);
		if (inches) return `W${Number(inches[1])}`;
		const cm = /^(\d{2,3})\s*CM$/.exec(s);
		if (cm) return `W${Math.round(Number(cm[1]) / 2.54)}`;
		const w =
			/^W\s?(\d{2})\b/.exec(s) ??
			/^(\d{2})\s*(?:[/X]\s*\d{2}|L\s?\d{2}|\s+L\s?\d{2}|L)$/.exec(s) ??
			/^0(\d{2})$/.exec(s);
		if (w) return `W${Number(w[1])}`;
		const n = /^(\d{2})$/.exec(s);
		if (!n) return undefined;
		const v = Number(n[1]);
		if (system === "waist") return `W${v}`;
		if (system === "fr") return `FR${v}`;
		if (system === "it") return `IT${v}`;
		// No hint: waists stop around 38, French sizes start at 34 and run even.
		return v <= 38 ? `W${v}` : v % 2 === 0 ? `FR${v}` : undefined;
	}

	// Tops: collar sizes for shirts, suit sizes otherwise.
	const collar = /^(\d{2})\s*[/-]\s*(\d{2})$/.exec(s);
	if (collar && Number(collar[2]) === Number(collar[1]) + 1)
		return `C${collar[1]}-${collar[2]}`;
	const n = /^(\d{2})$/.exec(s);
	if (!n) return undefined;
	const v = Number(n[1]);
	if (
		system === "collar" ||
		(system === undefined && category === "shirts" && v >= 36 && v <= 43)
	)
		return `C${v}`;
	if (v >= 42 && v <= 62 && v % 2 === 0) return `IT${v}`;
	return undefined;
}

// ---------- Reading canonical forms ----------

type Parsed =
	| { kind: "one" }
	| { kind: "letters"; at: number[] }
	| { kind: "waist"; at: number[] }
	| { kind: "shoe"; lo: number; hi: number };

const letterIndex = (l: string) => LETTERS.indexOf(l);
/** IT 44 = XS, 46 = S, 48 = M, 50 = L... */
const itLetter = (n: number) => (n - 44) / 2 + letterIndex("XS");
/** Collar 37-38 = S, 39-40 = M, 41-42 = L, 43-44 = XL. */
const collarLetter = (c: number) => Math.floor((c - 37) / 2) + letterIndex("S");
/** W31 counts as an M for joggers and shorts sold in letters. */
const waistLetter = (w: number) =>
	w <= 28
		? "XS"
		: w <= 30
			? "S"
			: w <= 32
				? "M"
				: w <= 34
					? "L"
					: w <= 36
						? "XL"
						: w <= 39
							? "2XL"
							: "3XL";

function parse(family: Family, norm: string | undefined): Parsed | null {
	if (!norm) return null;
	if (norm === "ONE") return { kind: "one" };
	let m: RegExpExecArray | null;
	if ((m = /^EU(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?$/.exec(norm)))
		return { kind: "shoe", lo: Number(m[1]), hi: Number(m[2] ?? m[1]) };
	if ((m = /^W(\d{2})$/.exec(norm)))
		return { kind: "waist", at: [Number(m[1])] };
	if ((m = /^FR(\d{2})$/.exec(norm))) {
		const n = Number(m[1]);
		// FR 40 = W30 or W31, FR 42 = W32 or W33, FR 48 = W38 or W39.
		return { kind: "waist", at: [n - 10, n - 9] };
	}
	if ((m = /^IT(\d{2})$/.exec(norm))) {
		const n = Number(m[1]);
		return family === "trousers"
			? { kind: "waist", at: [n / 2 + 7] }
			: { kind: "letters", at: [itLetter(n)] };
	}
	if ((m = /^C(\d{2})(?:-(\d{2}))?$/.exec(norm))) {
		const at = [collarLetter(Number(m[1]))];
		if (m[2]) at.push(collarLetter(Number(m[2])));
		return { kind: "letters", at: [...new Set(at)] };
	}
	const letters = norm.split("/").map(letterIndex);
	if (letters.every((i) => i >= 0)) return { kind: "letters", at: letters };
	return null;
}

/** The person's size for this family, read like a shop label. */
function userSize(family: Family, user: UserSizes): Parsed | null {
	if (family === "shoes") {
		const s = (user.shoeEu ?? "").trim();
		const range = /^(\d{2}(?:[.,]\d+)?)\s*-\s*(\d{2}(?:[.,]\d+)?)$/.exec(s);
		if (range)
			return {
				kind: "shoe",
				lo: Number(range[1].replace(",", ".")),
				hi: Number(range[2].replace(",", ".")),
			};
		const v = shoeNumber(s.replace(/^EU\s*/i, ""));
		return v === null ? null : { kind: "shoe", lo: v, hi: v };
	}
	if (family === "trousers") {
		const s = (user.trousers ?? "").trim().toUpperCase();
		// A bare number from 34 up is a French/EU size, below it a waist.
		const n = /^(\d{2})$/.exec(s);
		const norm =
			n && Number(n[1]) >= 34
				? `FR${n[1]}`
				: normaliseSize("trousers", s, "waist");
		return parse("trousers", norm);
	}
	return parse("tops", user.top ? normaliseSize("tees", user.top) : undefined);
}

const shoeMatch = (
	label: { lo: number; hi: number },
	user: { lo: number; hi: number },
) => {
	// A whole size or range of whole sizes takes the half and third sizes above it (41-42 takes 42.5 and 42 2/3).
	if (Number.isInteger(user.lo) && Number.isInteger(user.hi))
		return Math.floor(label.lo) <= user.hi && Math.floor(label.hi) >= user.lo;
	// A precise size takes the sizes within a third of it (42.5 takes 42 1/3 and 42 2/3).
	return label.lo - 0.3 < user.hi && label.hi + 0.3 > user.lo;
};

/**
 * Does this size fit the person? `label` is the canonical form (`norm`) or a shop label. Trousers in letters are
 * compared with the person's top size (or the letter of their waist), "one size" fits everyone.
 */
export function matchesSize(
	category: string,
	label: string,
	user: UserSizes,
): boolean {
	const family = familyOf(category);
	const size = parse(family, normaliseSize(category, label));
	if (!size) return false;
	if (size.kind === "one") return true;
	const mine = userSize(family, user);
	if (size.kind === "letters") {
		let want: number[] = [];
		if (mine?.kind === "letters") want = mine.at;
		else if (family === "trousers") {
			const top = parse(
				"tops",
				user.top ? normaliseSize("tees", user.top) : undefined,
			);
			if (top?.kind === "letters") want = top.at;
			else if (mine?.kind === "waist")
				want = mine.at.map((w) => letterIndex(waistLetter(w)));
		}
		return size.at.some((i) => want.includes(i));
	}
	if (!mine) return false;
	if (size.kind === "waist")
		return mine.kind === "waist" && size.at.some((w) => mine.at.includes(w));
	return mine.kind === "shoe" && shoeMatch(size, mine);
}

const RANK: Record<SizeStock, number> = {
	unknown: 0,
	out: 1,
	low: 2,
	in_stock: 3,
};

/** Best status among several sizes (a W31 in any length counts). */
export function bestStock(statuses: SizeStock[]): SizeStock {
	return statuses.reduce<SizeStock>(
		(best, s) => (RANK[s] > RANK[best] ? s : best),
		"unknown",
	);
}

/**
 * Stock of the person's size among a colour's sizes: the best of the sizes that fit, "unknown" when none does. A shop
 * that skips the person's waist (one that sells 30 and 32) is read on the next waist up.
 */
export function stockInSize(
	category: string,
	sizes: SizeEntry[],
	user: UserSizes,
): SizeStock {
	const fits = fittingSizes(category, sizes, user);
	return fits.length ? bestStock(fits.map((s) => s.stock)) : "unknown";
}

/** The sizes of a colour that fit the person (see stockInSize): what the size row shows as theirs. */
export function fittingSizes(
	category: string,
	sizes: SizeEntry[],
	user: UserSizes,
): SizeEntry[] {
	const fits = sizes.filter((s) =>
		matchesSize(category, s.norm ?? s.label, user),
	);
	if (fits.length) return fits;
	const mine =
		familyOf(category) === "trousers" ? userSize("trousers", user) : null;
	if (mine?.kind === "waist" && /^W/i.test((user.trousers ?? "").trim())) {
		const next = {
			...user,
			trousers: `W${Math.max(...mine.at) + 1}`,
			top: null,
		};
		return sizes.filter((s) => {
			const p = parse("trousers", normaliseSize(category, s.norm ?? s.label));
			return (
				p?.kind === "waist" && matchesSize(category, s.norm ?? s.label, next)
			);
		});
	}
	return [];
}
