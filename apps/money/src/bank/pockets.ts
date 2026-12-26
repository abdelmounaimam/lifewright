// Revolut Pockets seen from the main account. Enable Banking lists the main account only: a Pocket never
// comes as an account of its own, its moves show on the main account as "To EUR MB:<uuid>" (money put in)
// and "From EUR MB:<uuid>" (money taken back). The app derives one pocket account per uuid from those lines,
// with the same shape as the demo's pockets (an AccountRow of type "pocket" with a role), so every screen
// and the engine read one model. Its balance is the net of the moves seen on the main account, never a
// bank balance call: a Pocket opened before the synced history starts its count at zero.
//
// Revolut also prints two shorter forms:
//  - "To EUR Rent": money put in the Pocket called Rent, by name and with no uuid. It links to the pocket
//    of that name, or makes one of its own;
//  - "To EUR" on a credit: money that came back to the main account. The line does not say which Pocket
//    it left: a move all the same, never income, and the person picks the pocket (pocketId).
//
// The named form ("To pocket EUR Savings", the demo's) links by account name instead.
//
// None of this is read on the lines of another bank (hasPockets): there, "To EUR" is somebody's words.

import type { BankAccount } from "./types";

/** Whether the bank prints its pockets that way. The demo does. */
export function hasPockets(bankName: string | null | undefined): boolean {
	return /^revolut\b/i.test((bankName ?? "").trim());
}

/** "To EUR MB:1a2b3c4d-…" / "From USD MB:…": direction, currency, the Pocket's uuid. */
const MB_RE =
	/\b(to|from)\s+([a-z]{3})\s+mb\s*:\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i;

/** Every id of a derived pocket starts with one of these; nothing else in the app does. */
export const DERIVED_POCKET_PREFIX = "pocket-mb-";
/** A pocket known by the name Revolut printed only (no uuid seen). */
export const NAMED_POCKET_PREFIX = "pocket-name-";

export interface PocketMove {
	/** "to": money put in the Pocket (a debit on the main account); "from": money taken back. */
	direction: "to" | "from";
	/** Currency code Revolut prints (EUR, USD, …). */
	currency: string;
	/** The Pocket's uuid, lowercase. */
	ref: string;
}

type Texts = { description: string; counterparty?: string | null };

/** The Pocket move a main account line describes, or null. */
export function parsePocketMove(tx: Texts): PocketMove | null {
	for (const text of [tx.description, tx.counterparty ?? ""]) {
		const m = MB_RE.exec(text);
		if (m)
			return {
				direction: (m[1] as string).toLowerCase() as "to" | "from",
				currency: (m[2] as string).toUpperCase(),
				ref: (m[3] as string).toLowerCase(),
			};
	}
	return null;
}

export function pocketAccountId(ref: string): string {
	return `${DERIVED_POCKET_PREFIX}${ref.toLowerCase()}`;
}

/** The derived pocket a line moves money to or from, null for any other line. */
export function derivedPocketIdOf(tx: Texts): string | null {
	const m = parsePocketMove(tx);
	return m ? pocketAccountId(m.ref) : null;
}

export function isDerivedPocket(a: Pick<BankAccount, "id">): boolean {
	return a.id.startsWith(DERIVED_POCKET_PREFIX) || isNameOnlyPocket(a);
}

export function isNameOnlyPocket(a: Pick<BankAccount, "id">): boolean {
	return a.id.startsWith(NAMED_POCKET_PREFIX);
}

type MoveLine = Texts & {
	amountCents: number;
	currency?: string;
	/** the pocket the person picked for a line that does not name one */
	pocketId?: string | null;
};

/** Case matters: "To EUR Rent" is a Pocket, "To Eva Martin" is a person. */
const SHORT_RE = /^\s*(To|From) ([A-Z]{3})(?:\s+(\S.*?))?\s*$/;

/**
 * The short forms: "To EUR Rent" (a Pocket by name) and "To EUR" on money that came in (back from a Pocket
 * the line does not name, `name` null). Null for any other line: a party on the line, another currency
 * than the line's, or a direction that contradicts the amount is something else.
 */
export function parseShortMove(tx: MoveLine): { name: string | null } | null {
	if (tx.counterparty || parsePocketMove(tx)) return null;
	const m = SHORT_RE.exec(tx.description);
	if (!m || m[2] !== tx.currency) return null;
	const name = m[3]?.replace(/\s+/g, " ").slice(0, 60).trim() || null;
	const into = m[1] === "To";
	// bare, the currency is the main account's own: only the money coming in reads as a move back
	if (!name) return into && tx.amountCents > 0 ? { name: null } : null;
	if (/^MB\s*:/i.test(name)) return null;
	return into === tx.amountCents < 0 ? { name } : null;
}

/** Whether a main account line moves money with a Pocket, known or not. */
export function isPocketMove(tx: MoveLine): boolean {
	return parsePocketMove(tx) !== null || parseShortMove(tx) !== null;
}

/** Whether only the person can say which pocket the line moved money with: the other forms name theirs. */
export function takesPocket(tx: MoveLine): boolean {
	return parseShortMove(tx)?.name === null;
}

const nameKey = (name: string) =>
	name
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, "-")
		.replace(/^-|-$/g, "");

/** The id of a pocket known by its printed name only, null when the name has no letter or digit. */
export function namedPocketAccountId(
	name: string,
	currency: string,
): string | null {
	const key = nameKey(name);
	return key ? `${NAMED_POCKET_PREFIX}${currency.toLowerCase()}-${key}` : null;
}

/** The name a derived pocket starts with, until the person names it in Settings: "Pocket EUR ef15". */
export function defaultPocketName(m: Pick<PocketMove, "currency" | "ref">) {
	return `Pocket ${m.currency} ${m.ref.slice(0, 4)}`;
}

/** The merchant shown for a Pocket move (the raw text is a uuid). Never a key for an "always" rule:
 * every Pocket would share it. */
export const POCKET_MERCHANT = "Pocket";

/**
 * What a move between the main account and a pocket counts as, from the pocket's role:
 *  - a savings role (the emergency fund, a goal, zakat, tax, travel, purchases): SAVINGS, the main side
 *    is money saved (or taken back from savings when it comes back);
 *  - "spending" (money set aside for bills paid from the main account later): TRANSFER, the bills count
 *    when they are paid, never the move;
 *  - "other", not set yet: TRANSFER, neither savings nor spending, until the person says what the pocket is for.
 */
export function pocketMoveCategory(role: string): {
	category: "SAVINGS" | "TRANSFER";
	confidence: number;
} {
	if (role === "spending" || role === "main")
		return { category: "TRANSFER", confidence: 0.99 };
	if (role === "other") return { category: "TRANSFER", confidence: 0.9 };
	return { category: "SAVINGS", confidence: 0.99 };
}

/** The named form ("To pocket EUR Holidays", "From pocket EUR Savings"): the pocket's name, or null. */
const NAMED_RE = /\b(?:to|from) pocket\s+[a-z]{3}\s+(.+)$/i;

export function namedPocketOf(description: string): string | null {
	const m = NAMED_RE.exec(description.trim());
	return m ? (m[1] as string).trim() : null;
}

/**
 * The pocket account (its id) a main account line moves money with: a derived pocket by uuid, else the
 * one the person picked, else a pocket whose name the line gives (one with a uuid first: naming it as in Revolut
 * brings the "To EUR Rent" lines to it, and the pocket made from the name alone goes away). Null when the
 * line is no pocket move or the pocket is unknown.
 */
export function pocketOf(
	tx: MoveLine,
	accounts: readonly Pick<BankAccount, "id" | "name" | "type">[],
): string | null {
	const derived = derivedPocketIdOf(tx);
	if (derived) return accounts.some((a) => a.id === derived) ? derived : null;
	const short = parseShortMove(tx);
	if (short) {
		const id = short.name
			? namedPocketAccountId(short.name, tx.currency ?? "")
			: (tx.pocketId ?? null);
		if (!id) return null;
		// a pocket known by its name only gives way to the one with a uuid that was given the same name
		const key = isNameOnlyPocket({ id })
			? id.slice(NAMED_POCKET_PREFIX.length + 4)
			: null;
		const named = accounts.filter(
			(a) => key !== null && a.type !== "current" && nameKey(a.name) === key,
		);
		return (
			named.find((a) => !isNameOnlyPocket(a))?.id ??
			accounts.find((a) => a.id === id)?.id ??
			named[0]?.id ??
			null
		);
	}
	const name = namedPocketOf(tx.description)?.toLowerCase();
	if (!name) return null;
	const hit = accounts.find(
		(a) => a.type !== "current" && a.name.trim().toLowerCase() === name,
	);
	return hit?.id ?? null;
}
