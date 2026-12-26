// Sign in with Google: whether it is on, and the guest list. Pure (no secret leaves it, no network): the
// environment module checks it at boot, the access module reads its labels, the sign-in flow
// (google.server.ts) maps a verified email to its label.
//
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET   the OAuth client (one "Web application" client)
//   GOOGLE_ACCOUNTS="me:me@example.com,me:other@example.com,partner:p@example.com"
//   GOOGLE_ISSUER                             optional, https://accounts.google.com (a fake one in tests)
//
// On when the first three are all set; none set: off, and the app behaves as if the feature did not
// exist. Some but not all is a boot error, as is the same email under two labels.
//
// An app with an account directory (its own accounts in its database, access.server.ts) has no guest
// list: the client id and its secret turn the feature on, and GOOGLE_ACCOUNTS must stay unset (it would
// say who may sign in, which the directory decides).

import type { PlatformEnvReader } from "../env.server";

export const DEFAULT_GOOGLE_ISSUER = "https://accounts.google.com";

/** The variables that turn the feature on together. */
export const GOOGLE_VARIABLES = [
	"GOOGLE_CLIENT_ID",
	"GOOGLE_CLIENT_SECRET",
	"GOOGLE_ACCOUNTS",
] as const;

/** An issuer the flow may talk to: https, or http on this machine only (a fake provider in tests). */
export function isIssuerUrl(value: string): boolean {
	try {
		const u = new URL(value);
		if (u.username || u.password || u.search || u.hash) return false;
		if (u.protocol === "https:") return true;
		return (
			u.protocol === "http:" &&
			(u.hostname === "localhost" || u.hostname === "127.0.0.1")
		);
	} catch {
		return false;
	}
}

export type GuestList = {
	/** lower-case email -> label; an email listed under two labels maps to nobody */
	byEmail: Map<string, string>;
	/** every label of the list, in its order, once each */
	labels: string[];
	/** what is wrong with the list (names the variable, never a value), or null */
	problem: string | null;
};

/** An email as compared: trimmed, lower case (Google may return any case the person typed). */
export const normalEmail = (email: string) => email.trim().toLowerCase();

/** "label:email,label:email": several emails per label allowed, one label per email. */
export function parseGuests(text: string | undefined): GuestList {
	const byEmail = new Map<string, string>();
	const labels: string[] = [];
	const twice = new Set<string>();
	let problem: string | null = null;
	for (const raw of (text ?? "").split(",")) {
		const entry = raw.trim();
		if (!entry) continue;
		const at = entry.indexOf(":");
		const label = at > 0 ? entry.slice(0, at).trim() : "";
		const email = at > 0 ? normalEmail(entry.slice(at + 1)) : "";
		// labels never hold "@" nor ":" (device keys and ACCESS_CODES rely on it)
		if (!label || label.includes("@") || !/^[^\s@:]+@[^\s@:]+$/.test(email)) {
			problem ??= "GOOGLE_ACCOUNTS: every entry must be label:email";
			continue;
		}
		if (!labels.includes(label)) labels.push(label);
		const known = byEmail.get(email);
		if (known !== undefined && known !== label) twice.add(email);
		else byEmail.set(email, label);
	}
	if (twice.size) {
		problem ??= "GOOGLE_ACCOUNTS: the same email is listed under two labels";
		for (const email of twice) byEmail.delete(email);
	}
	return { byEmail, labels, problem };
}

export type GoogleSettings = {
	clientId: string;
	clientSecret: string;
	issuer: string;
	guests: GuestList;
};

const setValue = (v: string | undefined) => v?.trim() || "";

/** How the app knows its people: a guest list (the default) or an account directory (no guest list). */
export type GoogleMode = { guestList: boolean };
const GUEST_LIST: GoogleMode = { guestList: true };

/** Without a guest list, the two variables that turn the feature on together. */
const CLIENT_VARIABLES = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"] as const;

/** The settings when Google sign-in is on (all its variables set), else null. */
export function googleSettings(
	env: PlatformEnvReader,
	mode: GoogleMode = GUEST_LIST,
): GoogleSettings | null {
	const clientId = setValue(env("GOOGLE_CLIENT_ID"));
	const clientSecret = setValue(env("GOOGLE_CLIENT_SECRET"));
	const accounts = setValue(env("GOOGLE_ACCOUNTS"));
	if (!clientId || !clientSecret || (mode.guestList && !accounts)) return null;
	return {
		clientId,
		clientSecret,
		issuer: env("GOOGLE_ISSUER"),
		guests: parseGuests(mode.guestList ? accounts : ""),
	};
}

/** The boot rules: all three or none, and a guest list that parses (without a guest list: both or none). */
export function googleProblems(
	env: PlatformEnvReader,
	mode: GoogleMode = GUEST_LIST,
): string[] {
	if (!mode.guestList) {
		const out: string[] = [];
		const missing = CLIENT_VARIABLES.filter((k) => !setValue(env(k)));
		if (missing.length === 1)
			out.push(
				`${missing.join(", ")}: required when ${CLIENT_VARIABLES.filter((k) => !missing.includes(k)).join(", ")} is set (Google sign-in needs both, or none)`,
			);
		if (setValue(env("GOOGLE_ACCOUNTS")))
			out.push(
				"GOOGLE_ACCOUNTS: not used by this app (its accounts are in its database): remove it",
			);
		return out;
	}
	const missing = GOOGLE_VARIABLES.filter((k) => !setValue(env(k)));
	if (missing.length === GOOGLE_VARIABLES.length) return [];
	const out: string[] = [];
	if (missing.length)
		out.push(
			`${missing.join(", ")}: required when ${GOOGLE_VARIABLES.filter((k) => !missing.includes(k)).join(", ")} is set (Google sign-in needs all three, or none)`,
		);
	const { problem } = parseGuests(env("GOOGLE_ACCOUNTS"));
	if (problem) out.push(problem);
	return out;
}
