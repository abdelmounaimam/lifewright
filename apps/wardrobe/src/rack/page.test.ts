// Reading a link: what is opened, what is refused, and what is found in the HTML of a shop.

import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { gzipSync } from "node:zlib";

import {
	isPublic,
	type Network,
	openAddress,
	WebRefusal,
} from "./address.server";
import { amountOf, categoryOf, cleanAddress, readHtml } from "./page.server";

let handle: RequestListener = (_, res) => res.end();
let asked: string[] = [];
const http = createServer((req, res) => {
	asked.push(`${req.headers.host} ${req.url}`);
	handle(req, res);
});
await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
const { port } = http.address() as AddressInfo;
after(() => http.close());

/** Names of an invented internet, which all end on this computer when they are open. */
const net = (names: Record<string, string[]>): Network => ({
	resolve: async (host) =>
		(names[host] ?? []).map((address) => ({
			address,
			family: address.includes(":") ? 6 : 4,
		})),
	allowed: (ip) => ip === "127.0.0.1" || isPublic(ip),
});
const open = (url: string, network: Network, more = {}) =>
	openAddress(url, {
		types: ["text/html"],
		maxBytes: 50_000,
		timeoutMs: 1000,
		network,
		...more,
	});
const why = async (reading: Promise<unknown>) => {
	try {
		await reading;
	} catch (err) {
		if (err instanceof WebRefusal) return err.why;
		throw err;
	}
	return "read";
};
const shop = net({ "shop.test": ["127.0.0.1"] });
const at = (path: string, host = "shop.test") =>
	`http://${host}:${port}${path}`;

test("only the addresses of the internet are public", () => {
	for (const ip of ["93.184.216.34", "2606:2800:220:1::1"])
		assert.ok(isPublic(ip), ip);
	for (const ip of [
		"127.0.0.1",
		"10.1.2.3",
		"172.20.0.1",
		"192.168.1.1",
		"169.254.169.254",
		"100.64.0.1",
		"0.0.0.0",
		"224.0.0.1",
		"255.255.255.255",
		"::1",
		"::",
		"fd00::1",
		"fe80::1",
		"::ffff:10.0.0.1",
		"::ffff:93.184.216.34",
		"64:ff9b::a00:1",
		"2002:a00:1::",
		"not an address",
	])
		assert.ok(!isPublic(ip), ip);
});

test("a private address is not opened, by its number or by a name", async () => {
	asked = [];
	const inside = net({
		"inside.test": ["10.0.0.5"],
		// one public answer among several does not open the others
		"both.test": ["93.184.216.34", "192.168.0.10"],
	});
	for (const url of [
		"http://169.254.169.254/latest/meta-data",
		"http://[::1]/",
		"http://0x7f000002/",
		"http://2130706434/",
		"http://inside.test/",
		"http://both.test/",
	])
		assert.equal(await why(open(url, inside)), "private", url);
	assert.equal(await why(open("http://nowhere.test/", inside)), "unknown");
	assert.deepEqual(asked, []);
});

test("other protocols, and an address with a password, are refused", async () => {
	for (const url of [
		"file:///etc/hostname",
		"ftp://shop.test/",
		`http://me:secret@shop.test:${port}/`,
	])
		assert.equal(await why(open(url, shop)), "address", url);
});

test("each redirect is checked like a new address", async () => {
	handle = (_, res) => {
		res.writeHead(302, { location: "http://10.0.0.5/admin" });
		res.end();
	};
	assert.equal(await why(open(at("/"), shop)), "private");

	handle = (_, res) => {
		res.writeHead(302, { location: "file:///etc/hostname" });
		res.end();
	};
	assert.equal(await why(open(at("/"), shop)), "address");

	handle = (req, res) => {
		if (req.url === "/old") res.writeHead(301, { location: "/new" });
		else res.writeHead(200, { "content-type": "text/html" });
		res.end("here");
	};
	const page = await open(at("/old"), shop);
	assert.equal(page.url, at("/new"));
	assert.equal(page.body.toString(), "here");

	asked = [];
	handle = (_, res) => {
		res.writeHead(302, { location: "/again" });
		res.end();
	};
	assert.equal(await why(open(at("/"), shop)), "refused");
	assert.equal(asked.length, 6);
});

test("a name whose answer changes is opened where it was checked", async () => {
	let times = 0;
	const changing: Network = {
		...shop,
		resolve: async () => {
			times++;
			return [{ address: times === 1 ? "127.0.0.1" : "10.0.0.5", family: 4 }];
		},
	};
	handle = (_, res) => {
		res.writeHead(200, { "content-type": "text/html" });
		res.end("one answer");
	};
	const page = await open(at("/", "changing.test"), changing);
	assert.equal(page.body.toString(), "one answer");
	// asked once: the connection does not ask the name again
	assert.equal(times, 1);
	assert.equal(await why(open(at("/", "changing.test"), changing)), "private");
});

test("a huge answer stops, announced or not, packed or not", async () => {
	const big = "a".repeat(200_000);
	handle = (_, res) => {
		res.writeHead(200, {
			"content-type": "text/html",
			"content-length": big.length,
		});
		res.end(big);
	};
	assert.equal(await why(open(at("/"), shop)), "big");
	handle = (_, res) => {
		res.writeHead(200, { "content-type": "text/html" });
		for (let i = 0; i < 20; i++) res.write(big.slice(0, 10_000));
		res.end();
	};
	assert.equal(await why(open(at("/"), shop)), "big");
	handle = (_, res) => {
		res.writeHead(200, {
			"content-type": "text/html",
			"content-encoding": "gzip",
		});
		res.end(gzipSync(big));
	};
	assert.equal(await why(open(at("/"), shop)), "big");
});

test("a slow answer stops: before the first word, in the middle, and at the name", async () => {
	const quick = { timeoutMs: 150 };
	handle = () => {};
	assert.equal(await why(open(at("/"), shop, quick)), "slow");
	handle = (_, res) => {
		res.writeHead(200, { "content-type": "text/html" });
		res.write("the start");
	};
	assert.equal(await why(open(at("/"), shop, quick)), "slow");
	const mute: Network = { ...shop, resolve: () => new Promise(() => {}) };
	assert.equal(await why(open(at("/"), mute, quick)), "slow");
	http.closeAllConnections();
});

test("anything but a page is refused, and a refusal is one", async () => {
	const answer = (status: number, type: string) => {
		handle = (_, res) => {
			res.writeHead(status, { "content-type": type });
			res.end("{}");
		};
		return why(open(at("/"), shop));
	};
	assert.equal(await answer(200, "application/json"), "type");
	assert.equal(await answer(403, "text/html"), "refused");
	assert.equal(await answer(429, "text/html"), "refused");
	assert.equal(await answer(404, "text/html"), "gone");
	assert.equal(await answer(200, "text/html; charset=utf-8"), "read");
});

// ---------- What is found ----------

const page = (data: object, head = "") =>
	`<html><head>${head}<script type="application/ld+json">${JSON.stringify(data)}</script></head></html>`;

test("a product with sizes gives the piece", () => {
	const { found, pictures } = readHtml(
		page({
			"@context": "https://schema.org",
			"@graph": [
				{
					"@type": "ProductGroup",
					name: "Wool overcoat",
					brand: { "@type": "Brand", name: "Plain" },
					material: "80% wool",
					description: "Long, <b>single breasted</b> &amp; lined.",
					hasVariant: [
						["48", "InStock"],
						["50", "OutOfStock"],
						["52", "LimitedAvailability"],
					].map(([size, stock]) => ({
						"@type": "Product",
						size,
						color: "Camel",
						image: ["/a.jpg", "https://cdn.test/b.jpg"],
						offers: {
							"@type": "Offer",
							price: "189.00",
							priceCurrency: "EUR",
							availability: `https://schema.org/${stock}`,
						},
					})),
				},
			],
		}),
		"https://shop.test/coats/1",
	);
	assert.equal(found.name, "Wool overcoat");
	assert.equal(found.category, "coats");
	assert.equal(found.brand, "Plain");
	assert.equal(found.price, 189);
	assert.equal(found.currency, "EUR");
	assert.equal(found.material, "80% wool");
	assert.equal(found.visual, "Long, single breasted & lined.");
	assert.deepEqual(found.colour, { name: "Camel", hex: null });
	assert.deepEqual(
		found.sizes.map((s) => [s.label, s.stock]),
		[
			["48", "in_stock"],
			["50", "out"],
			["52", "low"],
		],
	);
	assert.deepEqual(pictures, [
		"https://shop.test/a.jpg",
		"https://cdn.test/b.jpg",
	]);
});

test("a page with only its tags, and one that says nothing", () => {
	const tags = `<meta property="og:type" content="product"><meta property="og:title" content="Linen shirt"><meta property="product:price:amount" content="49,90"><meta property="product:price:currency" content="eur"><meta property="og:image" content="/shirt.jpg">`;
	const { found, pictures } = readHtml(tags, "https://shop.test/x");
	assert.equal(found.name, "Linen shirt");
	assert.equal(found.category, "shirts");
	assert.equal(found.price, 49.9);
	assert.equal(found.currency, "EUR");
	assert.deepEqual(pictures, ["https://shop.test/shirt.jpg"]);

	const article = `<meta property="og:title" content="Ten coats we like"><meta property="og:image" content="/x.jpg">`;
	assert.deepEqual(readHtml(article, "https://news.test/").found, {
		sizes: [],
	});
	assert.deepEqual(readHtml(article, "https://news.test/").pictures, []);
	assert.deepEqual(
		readHtml(
			'<script type="application/ld+json">{broken</script>',
			"https://shop.test/",
		).found,
		{ sizes: [] },
	);
	// an address that is no picture address never gets asked
	assert.deepEqual(
		readHtml(
			page({
				"@type": "Product",
				name: "Knit",
				image: "javascript:alert(1)",
			}),
			"https://shop.test/",
		).pictures,
		[],
	);
});

test("prices, kinds and addresses as shops write them", () => {
	for (const [text, n] of [
		["89", 89],
		["1 299,50 €", 1299.5],
		["1.299,50", 1299.5],
		["1,299.50", 1299.5],
		["1.299", 1299],
		[75, 75],
		["free", null],
		["0", null],
	] as const)
		assert.equal(amountOf(text), n, String(text));
	for (const [text, category] of [
		["Shirt dress", "dresses"],
		["Dress shirt", "shirts"],
		["Knit polo", "knits"],
		["Baskets en cuir", "shoes"],
		["Pantalon droit", "trousers"],
		["Gift card", undefined],
	] as const)
		assert.equal(categoryOf(text), category, text);
	assert.equal(
		cleanAddress("https://shop.test/p?size=48&utm_source=x&gclid=1#reviews"),
		"https://shop.test/p?size=48",
	);
});

test("a page made to keep the server busy is soon over", () => {
	const SIZE = 6_000_000;
	const full = (part: string) => part.repeat(Math.ceil(SIZE / part.length));
	const product = (json: string) =>
		`<script type="application/ld+json">{"@type":"Product","name":"Coat",${json}}</script>`;
	const open_ = '<script type="application/ld+json">';
	const pages: Record<string, string> = {
		"<": full("<"),
		"<script": full("<script"),
		"<script ": full("<script "),
		"scripts never closed": full(open_),
		"scripts with nothing": full(`${open_}</script>`),
		"scripts of something else": full("<script type=x></script>"),
		"wrong scripts": full(`${open_}{"a":</script>`),
		"<meta": full("<meta"),
		"<meta ": full("<meta "),
		"tags of spaces": full(`<meta content${" ".repeat(3900)}>`),
		"tags without quotes": full('<meta name="'),
		"a name of <": product(`"color":"${full("<")}"`),
		"many names of <": product(
			`"image":[${Array.from({ length: 1400 }, () => `"${"<".repeat(1000)}"`).join()}]`,
		),
		"a price of commas": product(
			`"offers":{"price":"${"1,".repeat(700_000)}"}`,
		),
		entities: product(`"description":"${"&#x".repeat(400_000)}"`),
		spaces: product(`"description":"${" ".repeat(1_400_000)}"`),
		"JSON inside JSON": `${open_}${'{"@graph":['.repeat(130_000)}</script>`,
		"arrays inside arrays": `${open_}${"[".repeat(700_000)}${"]".repeat(700_000)}</script>`,
		"a million things": `${open_}[${"{},".repeat(480_000)}{}]</script>`,
		variants: `${open_}{"@type":"ProductGroup","name":"Coat","hasVariant":[${'{"size":"M"},'.repeat(100_000)}{}]}</script>`,
	};
	for (const [name, html] of Object.entries(pages)) {
		const from = performance.now();
		readHtml(html, "https://shop.test/coats/1");
		const ms = performance.now() - from;
		// under a second on a laptop; a reading that goes back over the page takes minutes, on any machine
		assert.ok(ms < 5000, `${name}: ${Math.round(ms)} ms`);
	}
});

test("a page is read in the order it is written, whatever is around", () => {
	const html = `<META NAME='description' content="From here"><script>var a = "<meta property='og:title' content='Not this'>"</script>
<script nonce=x type=application/ld+json><!-- {"@type":["Thing","https://schema.org/Product"],"name":"Navy \\u0000coat \\ud800","image":{"url":"/a.jpg"}} --></SCRIPT>
<meta property="og:title" content="A coat">`;
	const { found, pictures } = readHtml(html, "https://shop.test/x");
	// what the database refuses to hold is not kept: the character 0, half a character
	assert.equal(found.name, "Navy coat \ufffd");
	assert.equal(found.visual, "From here");
	assert.deepEqual(pictures, ["https://shop.test/a.jpg"]);
});
