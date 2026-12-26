import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
	expandUpcE,
	gs1CheckDigit,
	hasValidCheckDigit,
	lookupCandidates,
	parseScan,
} from "./barcode";

const GS = String.fromCharCode(0x1d);
const ok = (gtin: string) => ({ ok: true, gtin });
const no = (reason: string) => ({ ok: false, reason });

describe("GS1 check digit", () => {
	it("real codes", () => {
		assert.equal(gs1CheckDigit("501366511571"), 7); // a jar of peanut butter
		assert.equal(gs1CheckDigit("9638507"), 4); // EAN-8
		assert.equal(gs1CheckDigit("03600029145"), 2); // UPC-A
		assert.ok(hasValidCheckDigit("5013665115717"));
		assert.ok(!hasValidCheckDigit("5013665115718"));
		assert.ok(!hasValidCheckDigit("12345"));
	});
	it("UPC-E expansion", () => {
		assert.equal(expandUpcE("04252614"), "042100005264");
		assert.equal(expandUpcE("01234505"), "012000003455");
		assert.equal(expandUpcE("01234531"), "012300000451");
		assert.equal(expandUpcE("01234543"), "012340000053");
		assert.equal(expandUpcE("01234567"), "012345000067");
		assert.equal(expandUpcE("21234567"), null);
	});
});

describe("parseScan", () => {
	it("EAN-13", () => {
		assert.deepEqual(parseScan("5013665115717"), ok("5013665115717"));
		assert.deepEqual(parseScan("  5013665115717\n"), ok("5013665115717"));
		assert.deepEqual(parseScan("5 013665 115717"), ok("5013665115717"));
	});
	it("EAN-8 stays 8 digits", () => {
		assert.deepEqual(parseScan("96385074"), ok("96385074"));
		assert.deepEqual(parseScan("96385074", "ean_8"), ok("96385074"));
	});
	it("UPC-A gets a leading 0", () => {
		assert.deepEqual(parseScan("036000291452"), ok("0036000291452"));
	});
	it("UPC-E expands to 13 digits", () => {
		// fails as EAN-8, valid as UPC-E
		assert.deepEqual(parseScan("04252614"), ok("0042100005264"));
		assert.deepEqual(parseScan("04252614", "upc_e"), ok("0042100005264"));
	});
	it("GTIN-14", () => {
		assert.deepEqual(parseScan("05013665115717"), ok("5013665115717"));
		assert.deepEqual(parseScan("00000096385074"), ok("96385074"));
		assert.deepEqual(parseScan("15013665115714"), no("not_consumer_unit"));
	});
	it("GS1 Digital Link, any host, path or query", () => {
		assert.deepEqual(
			parseScan("https://id.gs1.org/01/05013665115717"),
			ok("5013665115717"),
		);
		assert.deepEqual(
			parseScan("https://id.gs1.org/01/05013665115717/10/ABC123?17=271231"),
			ok("5013665115717"),
		);
		assert.deepEqual(
			parseScan("https://brand.example.fr/qr/01/05013665115717/21/xyz"),
			ok("5013665115717"),
		);
		assert.deepEqual(
			parseScan("https://example.com/?01=05013665115717&10=AB"),
			ok("5013665115717"),
		);
		assert.deepEqual(
			parseScan("https://id.gs1.org/01/036000291452"),
			ok("0036000291452"),
		);
		assert.deepEqual(
			parseScan("https://id.gs1.org/01/96385074"),
			ok("96385074"),
		);
		assert.deepEqual(
			parseScan("https://id.gs1.org/01/05013665115718"),
			no("bad_check_digit"),
		);
		assert.deepEqual(
			parseScan("https://example.com/gtin/05013665115717/lot/AB"),
			ok("5013665115717"),
		); // older links
	});
	it("GS1 element strings", () => {
		assert.deepEqual(
			parseScan("(01)05013665115717(17)271231(10)AB12"),
			ok("5013665115717"),
		);
		assert.deepEqual(parseScan("0105013665115717"), ok("5013665115717"));
		assert.deepEqual(
			parseScan(`0105013665115717172712311010AB12${GS}21XYZ`),
			ok("5013665115717"),
		);
		assert.deepEqual(
			parseScan(`]d20105013665115717${GS}10AB12`),
			ok("5013665115717"),
		);
		assert.deepEqual(
			parseScan(`]Q3${GS}0105013665115717`),
			ok("5013665115717"),
		);
		assert.deepEqual(parseScan("(01)05013665115719"), no("bad_check_digit"));
	});
	it("rejects bad codes and non food codes", () => {
		assert.deepEqual(parseScan("5013665115718"), no("bad_check_digit"));
		assert.deepEqual(parseScan("036000291453"), no("bad_check_digit"));
		assert.deepEqual(parseScan("12345678"), no("bad_check_digit"));
		assert.deepEqual(parseScan("9782070368228"), no("not_food")); // ISBN
		assert.deepEqual(parseScan(""), no("empty"));
		assert.deepEqual(parseScan("   "), no("empty"));
		assert.deepEqual(parseScan("12345"), no("not_a_barcode"));
		assert.deepEqual(parseScan("hello"), no("not_a_barcode"));
		assert.deepEqual(parseScan("hello", "qr_code"), no("unsupported_qr"));
	});
	it("rejects QR codes without a GTIN", () => {
		assert.deepEqual(
			parseScan("https://www.example.com/menu"),
			no("unsupported_qr"),
		);
		assert.deepEqual(
			parseScan("https://id.gs1.org/01/notanumber"),
			no("unsupported_qr"),
		);
		assert.deepEqual(
			parseScan("WIFI:S:home;T:WPA;P:secret;;", "qr_code"),
			no("unsupported_qr"),
		);
		assert.deepEqual(parseScan("(10)AB12"), no("not_a_barcode"));
	});
	it("in-store codes for weighed items (prefixes 02 and 20 to 29)", () => {
		const store = (gtin: string) => ({ ok: false, reason: "store_code", gtin });
		assert.deepEqual(parseScan("2001000007004"), store("2001000007004"));
		assert.deepEqual(parseScan("210000078903"), store("0210000078903")); // UPC-A number system 2
		assert.deepEqual(parseScan("(01)02001000007004"), store("2001000007004"));
		assert.deepEqual(parseScan("2001000007005"), no("bad_check_digit"));
		// company internal prefix 04 is not a store code
		assert.deepEqual(parseScan("0400000000015"), ok("0400000000015"));
	});
});

describe("lookupCandidates", () => {
	it("13 digits, then the UPC-A without its leading 0; EAN-8 as is", () => {
		assert.deepEqual(lookupCandidates("5013665115717"), ["5013665115717"]);
		assert.deepEqual(lookupCandidates("0036000291452"), [
			"0036000291452",
			"036000291452",
		]);
		assert.deepEqual(lookupCandidates("96385074"), ["96385074"]);
	});
});
