// Scanner text to a normalised GTIN, the key used by Open Food Facts and the foods table.
//   EAN-13          kept (13 digits)
//   EAN-8           kept as 8 digits (Open Food Facts stores them so)
//   UPC-A (12)      "0" + 12 digits -> 13
//   UPC-E (8)       expanded to UPC-A, then 13 (an 8 digit code that fails as EAN-8, or with hint "upc_e")
//   GTIN-14         leading "0" dropped -> 13; 6 leading zeros -> the EAN-8 inside; other indicators
//                   are cases and pallets, not consumer units
//   GS1 Digital Link URL (any host): ".../01/<gtin>/...", ".../gtin/<gtin>" (older links) or "?01=<gtin>"
//   GS1 element string: "(01)<gtin14>(17)...", or raw "01<gtin14>..." with FNC1 / GS separators and an
//                   optional symbology identifier ("]C1", "]d2", "]Q3")
// The GS1 check digit is always validated. In-store codes (GTIN-13 prefixes 02 and 20 to 29: weighed
// items with a price or weight inside) are a distinct result: search by name instead.

export type ScanFailure =
	| "empty"
	| "not_a_barcode" // letters or a length no GTIN has
	| "bad_check_digit"
	| "unsupported_qr" // a URL or text that carries no GTIN
	| "not_consumer_unit" // GTIN-14 with a packaging indicator 1 to 8
	| "not_food"; // ISBN, ISSN, ISMN (prefixes 977, 978, 979)

export type ScanResult =
	| { ok: true; gtin: string }
	| { ok: false; reason: ScanFailure }
	| { ok: false; reason: "store_code"; gtin: string };

/** The format the scanner reported, when it did (BarcodeDetector names). */
export type ScanHint =
	| "ean_13"
	| "ean_8"
	| "upc_a"
	| "upc_e"
	| "qr_code"
	| "data_matrix"
	| (string & {});

/** GS1 check digit of the digits before it (mod 10, weights 3 and 1 from the right). */
export function gs1CheckDigit(body: string): number {
	let sum = 0;
	for (let i = 0; i < body.length; i++) {
		const digit = Number(body[body.length - 1 - i]);
		sum += digit * (i % 2 === 0 ? 3 : 1);
	}
	return (10 - (sum % 10)) % 10;
}

export const hasValidCheckDigit = (code: string) =>
	/^\d{8,14}$/.test(code) &&
	gs1CheckDigit(code.slice(0, -1)) === Number(code[code.length - 1]);

/** UPC-E (8 digits: number system, 6 digits, check) to UPC-A (12 digits), or null. */
export function expandUpcE(code: string): string | null {
	if (!/^[01]\d{7}$/.test(code)) return null;
	const n = code[0];
	const [d1, d2, d3, d4, d5, d6] = code.slice(1, 7);
	const c = code[7];
	let body: string;
	switch (d6) {
		case "0":
		case "1":
		case "2":
			body = `${d1}${d2}${d6}0000${d3}${d4}${d5}`;
			break;
		case "3":
			body = `${d1}${d2}${d3}00000${d4}${d5}`;
			break;
		case "4":
			body = `${d1}${d2}${d3}${d4}00000${d5}`;
			break;
		default:
			body = `${d1}${d2}${d3}${d4}${d5}0000${d6}`;
	}
	return `${n}${body}${c}`;
}

const fail = (reason: ScanFailure): ScanResult => ({ ok: false, reason });

/** A valid GTIN-13 to the final result: books and in-store codes are set apart. */
function classify13(gtin: string): ScanResult {
	if (/^97[789]/.test(gtin)) return fail("not_food");
	if (/^(02|2)/.test(gtin)) return { ok: false, reason: "store_code", gtin };
	return { ok: true, gtin };
}

/** A GTIN of 8, 12, 13 or 14 digits to the stored form. */
function normaliseGtin(digits: string, hint?: ScanHint): ScanResult {
	switch (digits.length) {
		case 8: {
			if (hint !== "upc_e" && hasValidCheckDigit(digits))
				return { ok: true, gtin: digits };
			const upcA = expandUpcE(digits);
			if (upcA && hasValidCheckDigit(upcA)) return classify13(`0${upcA}`);
			return fail("bad_check_digit");
		}
		case 12:
			if (!hasValidCheckDigit(digits)) return fail("bad_check_digit");
			return classify13(`0${digits}`);
		case 13:
			if (!hasValidCheckDigit(digits)) return fail("bad_check_digit");
			return classify13(digits);
		case 14: {
			if (!hasValidCheckDigit(digits)) return fail("bad_check_digit");
			if (digits[0] !== "0") return fail("not_consumer_unit");
			if (digits.startsWith("000000"))
				return { ok: true, gtin: digits.slice(6) };
			return classify13(digits.slice(1));
		}
		default:
			return fail("not_a_barcode");
	}
}

/** The codes to ask Open Food Facts for, in order: the 13 digits, then the 12 digit
 * UPC-A when it starts with 0; an EAN-8 as is. */
export function lookupCandidates(gtin: string): string[] {
	return gtin.length === 13 && gtin.startsWith("0")
		? [gtin, gtin.slice(1)]
		: [gtin];
}

/** The GTIN in a GS1 Digital Link URL, or null when the URL carries none. */
function fromDigitalLink(raw: string): string | null {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return null;
	}
	const segments = url.pathname.split("/").filter(Boolean);
	const i = segments.findIndex((x) => x === "01" || x === "gtin");
	const fromPath = i >= 0 ? segments[i + 1] : undefined;
	const value = fromPath ?? url.searchParams.get("01") ?? undefined;
	return value !== undefined && /^\d{8,14}$/.test(value) ? value : null;
}

/** Raw element string: optional symbology identifier, optional leading FNC1 (GS), AI 01, GTIN-14. */
const GS = String.fromCharCode(0x1d); // the FNC1 separator scanners send as ASCII GS
const ELEMENT_STRING = new RegExp(`^(?:\\][A-Za-z]\\d)?${GS}?01(\\d{14})`);

/** The GTIN in a GS1 element string (AI 01), or null. */
function fromElementString(raw: string): string | null {
	const bracketed = /\(01\)(\d{14})/.exec(raw);
	if (bracketed) return bracketed[1] ?? null;
	const m = ELEMENT_STRING.exec(raw);
	return m ? (m[1] ?? null) : null;
}

export function parseScan(raw: string, hint?: ScanHint): ScanResult {
	const text = raw.trim();
	if (text === "") return fail("empty");

	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
		const gtin = fromDigitalLink(text);
		if (gtin === null) return fail("unsupported_qr");
		return normaliseGtin(gtin.padStart(14, "0"));
	}

	// A bare GTIN has at most 14 digits, so "01" + 14 digits (16 or more) is an element string.
	if (text.includes("(01)") || ELEMENT_STRING.test(text)) {
		const gtin = fromElementString(text);
		if (gtin !== null) return normaliseGtin(gtin);
		return fail("unsupported_qr");
	}

	const digits = text.replace(/[\s-]/g, "");
	if (!/^\d+$/.test(digits))
		return fail(hint === "qr_code" ? "unsupported_qr" : "not_a_barcode");
	return normaliseGtin(digits, hint);
}
