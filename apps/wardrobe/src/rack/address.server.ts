// Reading one address of the web, as a person's browser would, from a server that also sees its own network. An address
// is only opened when every name it answers to is public, and the connection goes to the very address that was checked: a
// name whose answer changes between the check and the connection changes nothing. Each redirect is a new address.

import { lookup } from "node:dns/promises";
import { request as overHttp } from "node:http";
import { request as overHttps } from "node:https";
import { BlockList, isIP } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

/** Why an address was not read, in a word: `sentence` of page.server.ts says it. */
export type Refusal =
	| "address"
	| "private"
	| "unknown"
	| "refused"
	| "gone"
	| "slow"
	| "big"
	| "type"
	| "network";
export class WebRefusal extends Error {
	readonly why: Refusal;
	constructor(why: Refusal, detail = "") {
		super(detail ? `${why}: ${detail}` : why);
		this.name = "WebRefusal";
		this.why = why;
	}
}

const closed = new BlockList();
for (const [net, bits] of [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.0.0.0", 24],
	["192.0.2.0", 24],
	["192.88.99.0", 24],
	["192.168.0.0", 16],
	["198.18.0.0", 15],
	["198.51.100.0", 24],
	["203.0.113.0", 24],
	["224.0.0.0", 3],
] as const)
	closed.addSubnet(net, bits, "ipv4");
/** Of IPv6, only what is given to the internet (2000::/3) is open, without the tunnels and the examples in it. */
const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");
for (const [net, bits] of [
	["2001::", 23],
	["2001:db8::", 32],
	["2002::", 16],
	["3fff::", 20],
] as const)
	closed.addSubnet(net, bits, "ipv6");

export function isPublic(ip: string): boolean {
	const kind = isIP(ip);
	if (kind === 4) return !closed.check(ip, "ipv4");
	// a mapped IPv4 (::ffff:10.0.0.1) is outside 2000::/3: refused, whatever it holds
	return kind === 6 && global6.check(ip, "ipv6") && !closed.check(ip, "ipv6");
}

export type WebAnswer = { url: string; type: string; body: Buffer };

/** What a test puts in place of the network of the machine. */
export type Network = {
	resolve: (host: string) => Promise<{ address: string; family: number }[]>;
	allowed: (ip: string) => boolean;
};
const INTERNET: Network = {
	resolve: (host) => lookup(host, { all: true, verbatim: true }),
	allowed: isPublic,
};

const REDIRECTS = 5;
/** Says who asks and why, honestly. */
const AGENT =
	"Mozilla/5.0 (compatible; Lifewright/1.0; reads one page when a person pastes its link)";

type Options = {
	/** the start of the content types that are taken: "text/html" */
	types: readonly string[];
	maxBytes: number;
	/** for all of it, redirects included */
	timeoutMs: number;
	network?: Network;
};

async function openOnce(
	url: URL,
	o: Options & { signal: AbortSignal },
): Promise<WebAnswer | { to: string }> {
	const { resolve, allowed } = o.network ?? INTERNET;
	if (!/^https?:$/.test(url.protocol) || url.username || url.password)
		throw new WebRefusal("address", url.protocol);
	const host = url.hostname.replace(/^\[|\]$/g, "");
	const found = isIP(host)
		? [{ address: host, family: isIP(host) }]
		: await Promise.race([
				resolve(host).catch(() => []),
				new Promise<never>((_, no) =>
					o.signal.addEventListener("abort", () => no(new WebRefusal("slow")), {
						once: true,
					}),
				),
			]);
	const [first] = found;
	if (!first) throw new WebRefusal("unknown", host);
	if (!found.every((a) => allowed(a.address)))
		throw new WebRefusal("private", host);

	return new Promise((yes, no) => {
		const fail = (err: unknown) =>
			no(
				err instanceof WebRefusal
					? err
					: o.signal.aborted
						? new WebRefusal("slow")
						: new WebRefusal(
								"network",
								err instanceof Error ? err.message : String(err),
							),
			);
		const req = (url.protocol === "https:" ? overHttps : overHttp)(
			url,
			{
				signal: o.signal,
				agent: false,
				// the address that was checked, whatever the name says now
				lookup: (_host, options, done) =>
					options.all
						? done(null, [first])
						: done(null, first.address, first.family),
				headers: {
					"user-agent": AGENT,
					accept: o.types.map((t) => (t.endsWith("/") ? `${t}*` : t)).join(","),
					"accept-language": "en,*;q=0.5",
					"accept-encoding": "gzip, deflate, br",
				},
			},
			(res) => {
				res.on("error", fail);
				const status = res.statusCode ?? 0;
				const stop = (why: Refusal, detail: string) => {
					fail(new WebRefusal(why, detail));
					req.destroy();
				};
				if (status >= 300 && status < 400 && res.headers.location) {
					yes({ to: res.headers.location });
					req.destroy();
					return;
				}
				if (status === 404 || status === 410) return stop("gone", `${status}`);
				if (status < 200 || status >= 300) return stop("refused", `${status}`);
				const type = (res.headers["content-type"] ?? "").toLowerCase();
				if (!o.types.some((t) => type.startsWith(t))) return stop("type", type);
				if (Number(res.headers["content-length"] ?? 0) > o.maxBytes)
					return stop("big", "announced");
				const packed = res.headers["content-encoding"];
				const unpack =
					packed === "gzip"
						? createGunzip()
						: packed === "br"
							? createBrotliDecompress()
							: packed === "deflate"
								? createInflate()
								: null;
				const from: Readable = unpack ? res.pipe(unpack) : res;
				unpack?.on("error", fail);
				const parts: Buffer[] = [];
				let size = 0;
				// counted once unpacked: a small answer can hold a very large page
				from.on("data", (part: Buffer) => {
					size += part.length;
					if (size > o.maxBytes) {
						from.destroy();
						stop("big", "received");
					} else parts.push(part);
				});
				from.on("end", () =>
					yes({ url: url.href, type, body: Buffer.concat(parts) }),
				);
			},
		);
		req.on("error", fail);
		req.end();
	});
}

/** One address, its redirects followed. A WebRefusal says why there is nothing. */
export async function openAddress(
	address: string,
	o: Options,
): Promise<WebAnswer> {
	const signal = AbortSignal.timeout(o.timeoutMs);
	let url: URL;
	try {
		url = new URL(address);
		for (let i = 0; i <= REDIRECTS; i++) {
			const answer = await openOnce(url, { ...o, signal });
			if ("body" in answer) return answer;
			url = new URL(answer.to, url);
		}
	} catch (err) {
		throw err instanceof WebRefusal ? err : new WebRefusal("address");
	}
	throw new WebRefusal("refused", "too many redirects");
}
