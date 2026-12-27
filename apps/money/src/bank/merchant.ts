// Turns raw bank descriptions into a clean merchant name, and a merchant into a lookup key.
//   cleanMerchant("CB*CARREFOUR CITY PARIS 3 12/10 X4821") === "Carrefour City"
// The names below are shops and services of several countries: a name that is not there is cleaned and
// kept as it is.

/** Known merchants: first match wins, so specific patterns come before generic ones. */
const ALIASES: [RegExp, string][] = [
	[/uber\s*\*?\s*eats/i, "Uber Eats"],
	[/uber\s*\*?\s*(trip|bv|pending|rides?)\b|^uber$/i, "Uber"],
	[/deliveroo/i, "Deliveroo"],
	[/just\s*eat/i, "Just Eat"],
	[/amazon\s*prime|prime\s*video|amzn\s*prime/i, "Amazon Prime"],
	[/amzn|amazon/i, "Amazon"],
	[
		/google\s*\*?\s*youtube|youtube\s*premium|youtubepremium/i,
		"YouTube Premium",
	],
	[/openai|chatgpt/i, "OpenAI"],
	[/anthropic|claude\.ai/i, "Claude"],
	[/spotify/i, "Spotify"],
	[/netflix/i, "Netflix"],
	[/apple\.com\/bill|itunes/i, "Apple Services"],
	[/apple\s*store/i, "Apple Store"],
	[/sncf|ouigo|tgv\s*inoui/i, "SNCF"],
	[/deutsche\s*bahn|\bdb\s*vertrieb/i, "Deutsche Bahn"],
	[/\btfl\b/i, "TfL"],
	[/trainline/i, "Trainline"],
	[/blablacar/i, "BlaBlaCar"],
	[/free\s*mobile/i, "Free Mobile"],
	[/edf\b/i, "EDF"],
	[/british\s*gas/i, "British Gas"],
	[/octopus\s*energy/i, "Octopus Energy"],
	[/basic[\s-]*fit/i, "Basic-Fit"],
	[/carrefour\s*city/i, "Carrefour City"],
	[/carrefour\s*market/i, "Carrefour Market"],
	[/carrefour/i, "Carrefour"],
	[/monop'?\b|monoprix/i, "Monoprix"],
	[/franprix/i, "Franprix"],
	[/tesco/i, "Tesco"],
	[/sainsbury/i, "Sainsbury's"],
	[/waitrose/i, "Waitrose"],
	[/\bmarks\s*(&|and)\s*spencer\b|\bm\s*&\s*s\b/i, "M&S"],
	[/walmart/i, "Walmart"],
	[/costco/i, "Costco"],
	[/whole\s*foods/i, "Whole Foods"],
	[/trader\s*joe/i, "Trader Joe's"],
	[/\brewe\b/i, "Rewe"],
	[/\bedeka\b/i, "Edeka"],
	[/mercadona/i, "Mercadona"],
	[/albert\s*heijn/i, "Albert Heijn"],
	[/\blidl\b/i, "Lidl"],
	[/\baldi\b/i, "Aldi"],
	[/auchan/i, "Auchan"],
	[/intermarch/i, "Intermarché"],
	[/grand\s*frais/i, "Grand Frais"],
	[/picard/i, "Picard"],
	[/mc\s*do|mcdonald/i, "McDonald's"],
	[/burger\s*king/i, "Burger King"],
	[/\bkfc\b/i, "KFC"],
	[/o'?\s*tacos/i, "O'Tacos"],
	[/starbucks/i, "Starbucks"],
	[/five\s*guys/i, "Five Guys"],
	[/\bikea\b/i, "IKEA"],
	[/leroy\s*merlin/i, "Leroy Merlin"],
	[/decathlon/i, "Decathlon"],
	[/\bfnac\b/i, "Fnac"],
	[/darty/i, "Darty"],
	[/\bzara\b/i, "Zara"],
	[/uniqlo/i, "Uniqlo"],
	[/\bh\s*&\s*m\b|\bh\s*et\s*m\b/i, "H&M"],
	[/primark/i, "Primark"],
	[/path[ée]\b/i, "Pathé"],
	[/\bugc\b/i, "UGC"],
	[/ryanair/i, "Ryanair"],
	[/easyjet/i, "easyJet"],
	[/transavia/i, "Transavia"],
	[/doctolib/i, "Doctolib"],
	[/cpam|ameli/i, "CPAM"],
	[/islamic\s*relief/i, "Islamic Relief"],
	[/red\s*cross|croix[\s-]*rouge/i, "Red Cross"],
	[/oxfam/i, "Oxfam"],
	[/unicef/i, "UNICEF"],
	[/foncia/i, "Foncia"],
];

/** Words kept in capitals when title casing. */
const ACRONYMS = new Set([
	"SNCF",
	"TFL",
	"EDF",
	"IKEA",
	"KFC",
	"UGC",
	"BNP",
	"SFR",
	"CPAM",
	"SAS",
	"SARL",
	"SA",
	"ATM",
	"LCL",
	"CIC",
	"RATP",
	"TGV",
	"USA",
	"UK",
	"FR",
]);

const LOWER_WORDS = new Set([
	"de",
	"du",
	"des",
	"la",
	"le",
	"les",
	"et",
	"en",
	"au",
	"aux",
	"à",
	"d",
	"l",
]);

/** Cities and countries that acquirers append to merchant names: the large ones. */
const PLACE_SUFFIX =
	/\b(london|manchester|birmingham|edinburgh|dublin|paris(\s*\d{1,2}(e|er|eme)?)?|marseille|bordeaux|berlin|hamburg|munich|münchen|frankfurt|madrid|barcelona|lisbo(n|a)|milano?|rom[ae]|amsterdam|brussels|bruxelles|vienna|wien|zurich|new\s*york|great\s*britain|united\s*kingdom|gbr?|france|fra|germany|deutschland|deu|spain|españa|esp|italy|italia|ita)\b/gi;

const PREFIXES: RegExp[] = [
	/^(card\s+payment|paiement\s+(par\s+)?carte|achat\s+cb|carte\s+x?\d{4}|(?:carte|card)(?=\s+\p{L})|cb\s*\*?|apple\s*pay|google\s*pay)\s*[:*-]?\s*/iu,
	/^(prlv|prelevement|pr[ée]l[èe]vement)\s+(sepa\s+)?/i,
	/^(vir(ement)?\s+(sepa\s+)?(inst(antane)?\s+)?(re[cç]u\s+|[ée]mis\s+)?)/i,
	/^(payment\s+from|transfer\s+(from|to)|to|from|refund\s+from|cash\s+withdrawal\s+at|cash\s+at)\s+/i,
	/^(sumup|sq|zettle|ztl|izettle|paypal|pp|lydia|stripe|sp)\s*\*\s*/i,
];

function stripAccents(s: string): string {
	return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

function titleCase(s: string): string {
	return s
		.toLowerCase()
		.split(/\s+/)
		.filter(Boolean)
		.map((w, i, all) => {
			const up = w.toUpperCase();
			if (ACRONYMS.has(stripAccents(up))) return up;
			// "To pocket GBP Savings": the currency
			if (all[i - 1] === "pocket" && /^[a-z]{3}$/.test(w)) return up;
			if (i > 0 && LOWER_WORDS.has(w)) return w;
			// "o'tacos", "mcdonald's": capitalise after an apostrophe only for a leading single letter
			return w
				.replace(/^(\p{L})/u, (c) => c.toUpperCase())
				.replace(/^(\p{L})'(\p{L})/u, (_, a, b) => `${a}'${b.toUpperCase()}`);
		})
		.join(" ");
}

/** What a bank writes before or after the name of a shop that pays back. Not the refund of a loan. */
const REFUND =
	/\b(refund(ed)?|reimbursement|remboursement|rembt|avoir|credit note|erstattung|gutschrift|reembolso|devolucion|rimborso)\b(?!\s+(du\s+|de\s+)?pret\b)/i;

/** Money that comes back from where it was spent. */
export const isRefund = (words: string): boolean =>
	REFUND.test(stripAccents(words));

/** Strips card numbers, dates, references, prefixes and city suffixes, then title cases. */
export function cleanMerchant(raw: string | null | undefined): string {
	if (!raw) return "Unknown";
	let s = raw.replace(/\s+/g, " ").trim();
	// Keep only the part before a reference separator ("Payment from CORNER BOOKS LTD: SALARY 10/2026")
	s = s.split(/\s[·|]\s|:\s/)[0] ?? s;

	for (const [re, name] of ALIASES) if (re.test(s)) return name;

	// the shop is the one that was paid: "Refund Simons" and "Simons" are one name
	if (isRefund(s)) {
		const shop = stripAccents(s)
			.replace(REFUND, " ")
			.replace(/^\s*(from|de|du|von|di)\s+|\s+(from|de)\s*$/i, " ")
			.trim();
		if (shop) s = shop;
	}

	for (let i = 0; i < 3; i++) for (const p of PREFIXES) s = s.replace(p, "");

	s = s
		// card numbers and masked PANs
		.replace(/\b(x|\*{2,}|carte\s*)\d{4}\b/gi, " ")
		.replace(/\b\d{4}\s?\*{2,}\s?\*{0,4}\s?\d{4}\b/g, " ")
		// dates and times
		.replace(/\b\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?\b/g, " ")
		.replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ")
		.replace(/\b\d{1,2}[:h]\d{2}\b/gi, " ")
		// acquirer references after a star: "AMZN Mktp FR*2K3L45"
		.replace(/\*\s*[a-z0-9]{4,}\b/gi, " ")
		// postal codes and store numbers, never a rank: "13. Monatslohn" is the thirteenth pay
		.replace(/\b\d{5}\b/g, " ")
		.replace(/\b\d{2,}\b(?!\.\s\p{L})/gu, " ")
		// domains
		.replace(/\.(com|fr|eu|net|io|co)\b/gi, " ")
		.replace(PLACE_SUFFIX, " ")
		.replace(/[*#_]+/g, " ")
		.replace(/\s+-\s*$|^\s*-\s+/g, " ")
		.replace(/\s+/g, " ")
		.trim();

	if (!s) return titleCase(raw.trim()).slice(0, 40) || "Unknown";
	return titleCase(s).slice(0, 60);
}

/** Lowercase, without accents, letters and digits of any alphabet: the key a person's own rule is kept
 * under. */
export function merchantKey(name: string): string {
	return stripAccents(name)
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
}
