// The `state` of the bank authorisation: signed with the session secret, bound to the owner, valid 30
// minutes. The callback trusts the owner it names only if the signature holds.

import crypto from "node:crypto";

import { server } from "../app.server";

const TTL_MS = 30 * 60_000;

const sign = (payload: string) =>
	crypto
		.createHmac("sha256", server.config.sessionSecret("bank-state"))
		.update(payload)
		.digest("base64url");

export function signState(owner: string, now = Date.now()): string {
	const payload = Buffer.from(
		JSON.stringify({
			o: owner,
			e: now + TTL_MS,
			n: crypto.randomBytes(8).toString("base64url"),
		}),
	).toString("base64url");
	return `${payload}.${sign(payload)}`;
}

/** The owner the state was issued for, or null (forged, expired, malformed). */
export function verifyState(state: string, now = Date.now()): string | null {
	const [payload, sig] = state.split(".");
	if (!payload || !sig) return null;
	const expected = sign(payload);
	if (
		sig.length !== expected.length ||
		!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
	)
		return null;
	try {
		const { o, e } = JSON.parse(
			Buffer.from(payload, "base64url").toString(),
		) as {
			o: string;
			e: number;
		};
		if (typeof o !== "string" || typeof e !== "number" || now > e) return null;
		return o;
	} catch {
		return null;
	}
}
