// Rule based categoriser. Order: the person's own rule, internal transfer, income keywords, merchant and
// description keywords, MCC, counterparty heuristics, then OTHER.
//
// Refunds keep the merchant's category (a positive amount nets the spending down) instead of
// counting as income: a returned parcel is less shopping, not more pay.

import { cleanMerchant, isRefund, merchantKey } from "./merchant";
import { isPocketMove, pocketMoveCategory } from "./pockets";
import type { BankTransaction } from "./types";

export type CategoryGroup =
	| "essential"
	| "flexible"
	| "income"
	| "savings"
	| "excluded";

export const CATEGORIES = [
	{
		code: "HOUSING",
		label: "Housing & energy",
		icon: "house",
		group: "essential",
	},
	{
		code: "GROCERIES",
		label: "Groceries",
		icon: "shopping-cart",
		group: "essential",
	},
	{
		code: "TRANSPORT",
		label: "Transport",
		icon: "train-front",
		group: "essential",
	},
	{ code: "HEALTH", label: "Health", icon: "heart-pulse", group: "essential" },
	{ code: "FAMILY", label: "Family", icon: "users", group: "essential" },
	{ code: "ZAKAT", label: "Zakat", icon: "scale", group: "essential" },
	{
		code: "EATING_OUT",
		label: "Restaurants & delivery",
		icon: "utensils",
		group: "flexible",
	},
	{
		code: "SUBSCRIPTIONS",
		label: "Subscriptions",
		icon: "repeat",
		group: "flexible",
	},
	{
		code: "SHOPPING",
		label: "Shopping",
		icon: "shopping-bag",
		group: "flexible",
	},
	{
		code: "LEISURE",
		label: "Leisure",
		icon: "ticket",
		group: "flexible",
	},
	{ code: "GIFTS", label: "Gifts", icon: "gift", group: "flexible" },
	{
		code: "DONATIONS",
		label: "Donations",
		icon: "hand-heart",
		group: "flexible",
	},
	{
		code: "CASH",
		label: "Cash withdrawals",
		icon: "banknote",
		group: "flexible",
	},
	{
		code: "OTHER",
		label: "Uncategorised",
		icon: "circle-help",
		group: "flexible",
	},
	{ code: "INCOME", label: "Income", icon: "wallet", group: "income" },
	{
		code: "SAVINGS",
		label: "Savings (pockets)",
		icon: "piggy-bank",
		group: "savings",
	},
	{
		code: "DEBT",
		label: "Loan repayment",
		icon: "handshake",
		group: "savings",
	},
	{
		code: "TRANSFER",
		label: "Internal transfer",
		icon: "arrow-left-right",
		group: "excluded",
	},
] as const satisfies readonly {
	code: string;
	label: string;
	icon: string;
	group: CategoryGroup;
}[];

export type CategoryCode = (typeof CATEGORIES)[number]["code"];

export const CATEGORY_BY_CODE: Record<
	CategoryCode,
	(typeof CATEGORIES)[number]
> = Object.fromEntries(CATEGORIES.map((c) => [c.code, c])) as Record<
	CategoryCode,
	(typeof CATEGORIES)[number]
>;

export function isCategoryCode(s: string): s is CategoryCode {
	return s in CATEGORY_BY_CODE;
}

export interface CategoryResult {
	category: CategoryCode;
	/** 0..1 */
	confidence: number;
	/** Which rule fired, for the "why this category" tooltip and debugging. */
	reason: string;
}

/** merchantKey(merchant) -> category, set by the user from the UI. */
export type CategoryOverrides = Record<string, CategoryCode>;

/** What is known of the merchants besides the person's own rules. */
export interface Learned {
	/** what their assistant said of a shop when it read a file: above the words below, under the person */
	said?: CategoryOverrides;
	/** the shops they paid, and how much: money that comes back from one goes where it was spent */
	paid?: Record<string, { category: CategoryCode; cents: number }>;
}

type Tx = Pick<
	BankTransaction,
	"description" | "amountCents" | "internalTransfer"
> &
	Partial<
		Pick<BankTransaction, "merchant" | "counterparty" | "mcc" | "currency">
	>;

const INCOME_WORDS =
	/\b(salary|payroll|wages?|salaire|paie|gehalt|lohn|nomina|stipendio|interessement|indemnite|solde de tout compte|conges payes|invoice|facture|rechnung|tax refund|tax rebate|hmrc)\b/;

/**
 * The names seen most on the statements of a few countries that no word gives away. Only a first guess, and
 * a short list on purpose: the assistant knows the shops of the world and sorts the rest (import_lines).
 */
const BIG_NAMES: [RegExp, CategoryCode][] = [
	[
		/\bmaxi\b|provigo|\bmetro (plus|inc|cash|ontario)\b|\biga\b|loblaws?|no frills|sobeys|super c\b|kroger|publix|safeway|wegmans|kaufland|penny markt|eroski|consum\b/,
		"GROCERIES",
	],
	[
		/tim hortons?|skip ?the ?dishes|grubhub|dunkin|chipotle|\bwendy s\b|taco bell|nando s|wagamama|glovo|telepizza/,
		"EATING_OUT",
	],
	[
		/\b(stm|ttc|bixi|ratp|mta|bvg|renfe|cabify|petro canada|via rail)\b/,
		"TRANSPORT",
	],
	[/pharmaprix|shoppers drug mart|jean coutu|walgreens|\bcvs\b/, "HEALTH"],
	[
		/dollarama|canadian tire|\bsimons\b|\btarget\b|best buy|mediamarkt|rossmann|el corte ingles/,
		"SHOPPING",
	],
	[/econofitness|goodlife|fizz mobile|koodo|verizon/, "SUBSCRIPTIONS"],
	[/hydro quebec|con edison|vattenfall|iberdrola|endesa/, "HOUSING"],
];

/**
 * Keyword rules on "merchant description counterparty", without accents and lowercase. First match wins.
 * Words and shops of several countries, English and French first: what no word says is left to the
 * merchant code, and what nothing says goes to the review queue, where one choice teaches the rest.
 */
const KEYWORD_RULES: [RegExp, CategoryCode][] = [
	// money in
	[INCOME_WORDS, "INCOME"],
	// debt and family before generic transfer words
	[
		/\bloan (re)?payment\b|\brepay(ing|ment)? .*\bloan\b|\brepayment\b|remboursement pret|remb\.? pret/,
		"DEBT",
	],
	[
		/\b(mum|mom|mother|dad|father|maman|papa|mama|mutter|vater|famille|family|familie|familia)\b|western union|wafacash|remitly|worldremit|taptap send|ria money|moneygram/,
		"FAMILY",
	],
	[/\bzakat\b/, "ZAKAT"],
	[
		/red cross|croix rouge|oxfam|unicef|\bmsf\b|save the children|islamic relief|secours islamique|human appeal|mosquee?|sadaqa|sadaka|\bchurch\b|synagogue|charity|\bdonation\b|\bdon\b|spende/,
		"DONATIONS",
	],
	[/\b(cadeau|gift|geschenk|cagnotte|leetchi)\b/, "GIFTS"],
	// housing
	[
		/\b(rent|loyer|miete|alquiler|affitto|mortgage)\b|lettings|council tax|foncia|nexity|citya|\bedf\b|engie|octopus energy|british gas|\benergy\b|total ?energies electricite|home insurance|assurance habitation|broadband|\bfree box\b|freebox|\bsfr box\b|livebox/,
		"HOUSING",
	],
	// subscriptions before shops: Amazon Prime is not Amazon shopping
	[
		/amazon prime|spotify|youtube|netflix|disney|openai|chatgpt|claude|anthropic|apple services|icloud|free mobile|\bsosh\b|red by sfr|bouygues|vodafone|\bmobile\b|\bgym\b|puregym|basic fit|fitness|keepcool|notion|github|cursor|canva|duolingo|deezer|subscription|abonnement/,
		"SUBSCRIPTIONS",
	],
	// food
	[
		/uber eats|deliveroo|just eat|doordash|lieferando|mcdonald|burger king|\bkfc\b|o tacos|starbucks|costa coffee|\bgreggs\b|\bpret a manger\b|five guys|subway|\bpaul\b|brioche doree|columbus|\bbakery\b|boulangerie|patisserie|backerei|kebab|pizz(a|eria)|sushi|noodle|burger|restaurant|brasserie|\bcafe\b|\bcoffee\b|snack|bistro|\bpub\b/,
		"EATING_OUT",
	],
	[
		/tesco|sainsbury|waitrose|\basda\b|morrisons|\bco op\b|walmart|costco|whole foods|trader joe|\brewe\b|\bedeka\b|mercadona|albert heijn|carrefour|monoprix|franprix|\blidl\b|\baldi\b|auchan|intermarche|leclerc|casino|picard|grand frais|biocoop|naturalia|supermarket|supermarche|supermarkt|grocer|(?<!back )\bmarket\b|butcher|boucherie|epicerie|primeur|halal|super u|hyper u|netto|la vie claire/,
		"GROCERIES",
	],
	// transport
	[
		/\buber\b|\bbolt\b|\blyft\b|\bsncf\b|ouigo|\btfl\b|deutsche bahn|\brail(way)?\b|\btrain\b|\btransport\b|\bbus\b|\bmetro (ticket|card|pass|rail|station)\b|\btaxi\b|blablacar|flixbus|ryanair|easyjet|transavia|air france|british airways|lufthansa|\bairlines?\b|\bparking\b|\bindigo\b|\btotal\b|esso|\bshell\b|\bbp\b|station service|trainline/,
		"TRANSPORT",
	],
	// health
	[
		/pharmac(y|ie)|\bboots\b|apotheke|farmacia|doctolib|\bcpam\b|ameli|medecin|docteur|\bdoctor\b|\bdr\b|dentiste?|\bdental\b|optician|opticien|optique|physio|kine|laboratoire|mutuelle|medical/,
		"HEALTH",
	],
	// leisure
	[
		/pathe|\bugc\b|cinema|\bodeon\b|theat(re|er)|bookshop|librairie|fnac spectacles|ticketmaster|steam|playstation|nintendo|bowling|museum|musee|concert/,
		"LEISURE",
	],
	// shopping
	[
		/amazon|\bebay\b|\bfnac\b|darty|boulanger|currys|argos|john lewis|ikea|leroy merlin|castorama|decathlon|\bzara\b|uniqlo|h ?& ?m|primark|celio|kiabi|jules|\baction\b|apple store|back ?market|vinted|cdiscount|aliexpress|shein|hairdresser|coiffeur|barber|barbier|sephora|nocibe/,
		"SHOPPING",
	],
	[/cash withdrawal|cash at|retrait|\batm\b|\bdab\b/, "CASH"],
];

/** The names before the words: "Metro Plus" is a supermarket, "Café du Marché" is not one. */
const RULES = [
	...KEYWORD_RULES.slice(0, 1),
	...BIG_NAMES,
	...KEYWORD_RULES.slice(1),
];

/** MCC (ISO 18245) to category. Ranges handled in mccCategory. */
const MCC: Record<string, CategoryCode> = {
	"5411": "GROCERIES",
	"5422": "GROCERIES",
	"5441": "GROCERIES",
	"5451": "GROCERIES",
	"5462": "GROCERIES",
	"5499": "GROCERIES",
	"5812": "EATING_OUT",
	"5813": "EATING_OUT",
	"5814": "EATING_OUT",
	"4111": "TRANSPORT",
	"4112": "TRANSPORT",
	"4121": "TRANSPORT",
	"4131": "TRANSPORT",
	"4511": "TRANSPORT",
	"4784": "TRANSPORT",
	"4789": "TRANSPORT",
	"5541": "TRANSPORT",
	"5542": "TRANSPORT",
	"7523": "TRANSPORT",
	"7512": "TRANSPORT",
	"4814": "SUBSCRIPTIONS",
	"4899": "SUBSCRIPTIONS",
	"5815": "SUBSCRIPTIONS",
	"5817": "SUBSCRIPTIONS",
	"5818": "SUBSCRIPTIONS",
	"7997": "SUBSCRIPTIONS",
	"5968": "SUBSCRIPTIONS",
	"5912": "HEALTH",
	"5122": "HEALTH",
	"8011": "HEALTH",
	"8021": "HEALTH",
	"8031": "HEALTH",
	"8041": "HEALTH",
	"8042": "HEALTH",
	"8043": "HEALTH",
	"8049": "HEALTH",
	"8062": "HEALTH",
	"8071": "HEALTH",
	"8099": "HEALTH",
	"5976": "HEALTH",
	"4900": "HOUSING",
	"6300": "HOUSING",
	"6513": "HOUSING",
	"6010": "CASH",
	"6011": "CASH",
	"5200": "SHOPPING",
	"5251": "SHOPPING",
	"5310": "SHOPPING",
	"5311": "SHOPPING",
	"5331": "SHOPPING",
	"5399": "SHOPPING",
	"5611": "SHOPPING",
	"5621": "SHOPPING",
	"5631": "SHOPPING",
	"5641": "SHOPPING",
	"5651": "SHOPPING",
	"5655": "SHOPPING",
	"5661": "SHOPPING",
	"5691": "SHOPPING",
	"5699": "SHOPPING",
	"5712": "SHOPPING",
	"5719": "SHOPPING",
	"5722": "SHOPPING",
	"5732": "SHOPPING",
	"5734": "SHOPPING",
	"5941": "SHOPPING",
	"5942": "SHOPPING",
	"5943": "SHOPPING",
	"5945": "SHOPPING",
	"5947": "SHOPPING",
	"5977": "SHOPPING",
	"5999": "SHOPPING",
	"7230": "SHOPPING",
	"7298": "SHOPPING",
	"5964": "SHOPPING",
	"7832": "LEISURE",
	"7922": "LEISURE",
	"7929": "LEISURE",
	"7991": "LEISURE",
	"7994": "LEISURE",
	"7996": "LEISURE",
	"7999": "LEISURE",
	"5816": "LEISURE",
	"5735": "LEISURE",
	"7011": "LEISURE",
	"8398": "DONATIONS",
	"8661": "DONATIONS",
	"5992": "GIFTS",
	"4829": "FAMILY",
};

function mccCategory(mcc: string | undefined): CategoryCode | null {
	if (!mcc) return null;
	const direct = MCC[mcc];
	if (direct) return direct;
	const n = Number(mcc);
	if (n >= 3000 && n <= 3350) return "TRANSPORT"; // airlines
	if (n >= 3351 && n <= 3500) return "TRANSPORT"; // car rental
	if (n >= 3501 && n <= 3999) return "LEISURE"; // hotels
	return null;
}

function norm(s: string): string {
	return s
		.normalize("NFD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}&]+/gu, " ")
		.trim();
}

const POCKET_RE = /\b(to|from) pocket\b|\bvault\b/;
const PERSON_TRANSFER_RE =
	/^(to|transfer to|payment from|transfer from|virement)\b/;

/** Shops: one that sends more than it was ever paid is no shop paying back, it may be who employs them. */
const SHOPS: ReadonlySet<CategoryCode> = new Set([
	"GROCERIES",
	"EATING_OUT",
	"SHOPPING",
	"LEISURE",
	"TRANSPORT",
	"SUBSCRIPTIONS",
]);

export function categorize(
	tx: Tx,
	overrides: CategoryOverrides = {},
	{ said = {}, paid }: Learned = {},
): CategoryResult {
	const merchant =
		tx.merchant ?? cleanMerchant(tx.counterparty ?? tx.description);
	// a Revolut Pocket move ("To EUR MB:<uuid>", "To EUR Rent", "To EUR"), marked internal when it was read
	// from Revolut (enable-banking.ts): what it counts as follows the pocket's role, set in Settings
	// (pockets.ts, applied by the sync); until then neither savings nor spending. Never a merchant rule:
	// every Pocket shares the merchant "Pocket".
	if (tx.internalTransfer && isPocketMove(tx))
		return {
			category: "TRANSFER",
			confidence: pocketMoveCategory("other").confidence,
			reason: "internal:pocket-move",
		};
	const key = merchantKey(merchant);
	const override = overrides[key];
	if (override)
		return { category: override, confidence: 1, reason: `override:${key}` };

	const desc = norm(tx.description);
	if (tx.internalTransfer) {
		// Main account side of a pocket move is savings; the pocket's mirror line and moves between
		// own external accounts are pure transfers, excluded so nothing is counted twice.
		if (POCKET_RE.test(desc))
			return {
				category: "SAVINGS",
				confidence: 0.99,
				reason: "internal:pocket",
			};
		return { category: "TRANSFER", confidence: 0.99, reason: "internal" };
	}

	const haystack = `${norm(merchant)} ${desc} ${norm(tx.counterparty ?? "")}`;
	const refund = tx.amountCents > 0 && isRefund(tx.description);
	const spent = paid?.[key];
	const income: CategoryResult = {
		category: "INCOME",
		confidence: 0.4,
		reason: "fallback:credit",
	};
	/** a shop pays back what it was paid; more than that, and without the word, it may be a pay */
	const paysBack = (c: CategoryCode) =>
		tx.amountCents < 0 ||
		refund ||
		!paid ||
		!SHOPS.has(c) ||
		tx.amountCents <= (spent?.cents ?? 0);

	const isPay = tx.amountCents > 0 && INCOME_WORDS.test(haystack);
	const told = said[key];
	if (told && !isPay && (tx.amountCents > 0 || told !== "INCOME"))
		return paysBack(told)
			? { category: told, confidence: 0.9, reason: `said:${key}` }
			: income;
	if (refund && spent && !isPay)
		return {
			category: spent.category,
			confidence: 0.8,
			reason: `refund:${key}`,
		};

	for (const [re, cat] of RULES) {
		if (!re.test(haystack)) continue;
		// "repayment" in a refund line must not turn it into income or debt
		if (cat === "INCOME" && tx.amountCents < 0) continue;
		if (cat === "DEBT" && refund) continue;
		if (!paysBack(cat)) return income;
		return {
			category: cat,
			confidence: refund ? 0.8 : 0.9,
			reason: `keyword:${re.source.slice(0, 32)}`,
		};
	}

	const byMcc = mccCategory(tx.mcc);
	if (byMcc)
		return { category: byMcc, confidence: 0.8, reason: `mcc:${tx.mcc}` };

	if (tx.amountCents > 0) {
		// money back from a shop nobody sorted: less spent, not more earned
		if (refund)
			return /\b(expenses?|frais|tax|impots?)\b/.test(haystack)
				? income
				: { category: "OTHER", confidence: 0, reason: "refund" };
		if (spent && tx.amountCents <= spent.cents)
			return {
				category: spent.category,
				confidence: 0.5,
				reason: `refund:${key}`,
			};
		// Unknown money in: a transfer from a company or person is most likely income.
		return income;
	}
	// Unknown transfer out to a person: a guess, low enough to be asked in the review queue.
	if (PERSON_TRANSFER_RE.test(desc))
		return {
			category: "FAMILY",
			confidence: 0.3,
			reason: "fallback:transfer-out",
		};

	return { category: "OTHER", confidence: 0, reason: "none" };
}

/** A category that says the line is a move between the person's own accounts (or pockets), not money
 * spent or earned. */
export function isInternalCategory(code: CategoryCode): boolean {
	return code === "TRANSFER" || code === "SAVINGS";
}

/**
 * Whether a line is a move between the person's own accounts. The bank's reading (own IBAN, own name, a
 * pocket) holds until they decide: once they file the line themselves, or a rule of theirs files its
 * merchant, the category they chose says it. "Sent to <their own name>" filed as Family is money that
 * left for the family (through an account the app does not see), not a move to set aside.
 */
export function internalAfterDecision(
	bankInternal: boolean,
	category: CategoryCode,
	decidedByThem: boolean,
): boolean {
	return decidedByThem ? isInternalCategory(category) : bankInternal;
}

/** True when the category counts as spending (not income, savings, debt or internal). */
export function isSpending(code: CategoryCode): boolean {
	const g = CATEGORY_BY_CODE[code].group;
	return g === "essential" || g === "flexible";
}
