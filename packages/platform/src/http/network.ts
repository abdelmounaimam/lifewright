// Whose line an address is: what a limit counts by. Pure, and without Node: the browser bundle loads
// this folder too.

/**
 * In IPv6 a home has a whole /64, and changes of address in it as it likes: the first four groups are the
 * home. An IPv4 written as IPv6 is that IPv4. Anything else comes back as it is.
 */
export function networkOf(ip: string): string {
	if (!ip.includes(":")) return ip;
	let host: string;
	try {
		// one way to write it, with the last two groups in hexadecimal
		host = new URL(`http://[${ip.replace(/%.*$/, "")}]/`).hostname;
	} catch {
		return ip;
	}
	const [head = "", tail] = host.slice(1, -1).split("::");
	const before = head ? head.split(":") : [];
	const after = tail ? tail.split(":") : [];
	const groups = [
		...before,
		...Array<string>(
			tail === undefined ? 0 : 8 - before.length - after.length,
		).fill("0"),
		...after,
	];
	if (/^(?:0:){5}ffff:/.test(groups.join(":"))) {
		const [a = 0, b = 0] = groups.slice(6).map((g) => Number.parseInt(g, 16));
		return [a >> 8, a & 255, b >> 8, b & 255].join(".");
	}
	return `${groups.slice(0, 4).join(":")}::/64`;
}
