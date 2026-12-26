// Private access: codes -> signed HttpOnly cookie. ACCESS_CODES="me:CODE1,partner:CODE2": the label
// before the colon is who the person is everywhere on the server (their data, push subscriptions, MCP
// tokens); the code is what they type. Removing a pair from ACCESS_CODES revokes that label at once:
// its cookie and its MCP tokens stop working on the next request.
//
// Three questions are kept apart so another way to sign in can join (a Google account mapped to a
// label, google/google.server.ts): who is a valid label (accessLabels, isAccessLabel), which label a
// code opens (labelForCode), and the session cookie of a label (issueCookie). Everything else (the
// cookie check, the OAuth page's "is this person signed in", the purge of unknown owners) asks those.
// With Google sign-in on, the valid labels are those of ACCESS_CODES and those of GOOGLE_ACCOUNTS: a
// label removed from both is revoked the same way.
//
// An app that keeps its own accounts (people sign up, an admin approves them) gives an account
// directory instead of the two static lists (`directory`): a label is then one of its accounts (the
// account id), which the directory checks in its database (asynchronously: isLabel, readSession), and a
// verified Google identity is matched, created or refused by the directory (fromGoogle). ACCESS_CODES
// is not read at all, there is no access code to type, and the synchronous checks of the static lists
// (isAccessLabel, readAccess, requestLabel, labelList, accessLabels, the /api/access handlers) throw:
// they cannot ask a database. What an account may see (a pending one, a revoked one) is the app's gate.
//
//   export const access = createAccess({ app: "food", config });   // cookie food_access
//   export const access = createAccess({ app: "shop", config, directory });   // labels are account ids

import crypto from "node:crypto";

import type { PlatformConfig } from "./config.server";
import type { GoogleErrorCode } from "./google/errors";
import { googleSettings } from "./google/settings";
import { FORM_MAX, jsonResponse, readTextBody } from "./http/json-body";
import { clientIp, createLimiter } from "./http/rate-limit";
import { crossSiteRefusal } from "./http/same-origin";

const MAX_AGE = 60 * 60 * 24 * 60; // 60 days, the default life of the session cookie
/** Shorter production codes get a warning at boot (not a refusal: the owner must never be locked out). */
export const MIN_CODE_LENGTH = 16;

/** The 429 of a refused sign in: this address over its count, or every address together over the
 * global ceiling (then a right code from anywhere waits too, so it says so). */
export const TOO_MANY = {
	address: "Too many attempts. Wait a few minutes.",
	app: "Too many attempts on this app. Try again in a while.",
} as const;

/** A Google account as its ID token says it, checked by the sign-in flow (google/google.server.ts). */
export type GoogleIdentity = {
	/** the provider's stable id of the account (`sub`): it survives a change of email */
	subject: string;
	/** lower case, trimmed */
	email: string;
	/** whether the provider vouches for the email: an unverified one must never find or make an account */
	emailVerified: boolean;
	name: string | null;
	picture: string | null;
};

/** What the directory makes of a Google identity: the label to sign in, or the refusal shown and logged. */
export type AccountDecision =
	| { label: string }
	| { refused: GoogleErrorCode; reason: string };

/**
 * An app's own accounts, in place of ACCESS_CODES and GOOGLE_ACCOUNTS: who is a label (an account that
 * exists, whatever its state: the app's gate decides what each state may see), what a verified Google
 * identity becomes (an existing account, a new one, or a refusal), and the name the connector's consent
 * page shows for a label.
 */
export type AccountDirectory = {
	isLabel(label: string): Promise<boolean>;
	fromGoogle(identity: GoogleIdentity): Promise<AccountDecision>;
	displayName?(label: string): Promise<string | null>;
};

export type AccessOptions = {
	/** the app's name: its cookie is `<app>_access` */
	app: string;
	config: PlatformConfig;
	/** a cookie name other than `<app>_access`; changing it later signs everyone out */
	cookieName?: string;
	/** the app's own accounts instead of the static lists (see the head of this file) */
	directory?: AccountDirectory;
	/** the session cookie's life in seconds (default 60 days) */
	maxAgeSeconds?: number;
};

/** A valid session cookie: whose, and until when (ms). */
export type AccessSession = { label: string; expiresAt: number };

export function createAccess(o: AccessOptions) {
	const COOKIE = o.cookieName ?? `${o.app}_access`;
	const { env, isProduction, secureCookies, sessionSecret } = o.config;
	const directory = o.directory ?? null;
	const maxAge = o.maxAgeSeconds ?? MAX_AGE;

	/** A check of the static lists, which an app with an account directory cannot answer synchronously. */
	function staticLists(name: string) {
		if (directory)
			throw new Error(
				`[access] ${name}: this app has an account directory, ask isLabel or readSession`,
			);
	}

	/**
	 * Wrong access codes, on /api/access and on the OAuth sign-in page alike (they guess the same
	 * secret): 20 per address per 10 minutes, 200 per hour from everyone. A refused address is refused
	 * before its code is even looked at, so the count cannot be used to test guesses.
	 */
	const accessCodeFailures = createLimiter({
		name: "wrong access codes",
		perKey: 20,
		windowMs: 10 * 60 * 1000,
		globalPerHour: 200,
	});

	/** code -> label, in the order of ACCESS_CODES (none with an account directory) */
	function codes(): Map<string, string> {
		const m = new Map<string, string>();
		if (directory) return m;
		for (const pair of (
			env("ACCESS_CODES") ?? (isProduction() ? "" : "dev:dev")
		).split(",")) {
			const [label, code] = pair.split(":").map((x) => x?.trim());
			if (label && code) m.set(code, label);
		}
		return m;
	}

	/** The Google settings in this app's mode (no guest list with an account directory), or null when off. */
	const google = () => googleSettings(env, { guestList: !directory });

	/**
	 * Whether Google sign-in is on (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_ACCOUNTS set; the
	 * first two with an account directory).
	 */
	const googleEnabled = () => google() !== null;

	/** Whether people sign in with an access code here (not with an account directory). */
	const codesEnabled = () => !directory;

	/**
	 * Every valid label: who may own data, hold a session or a token. The labels of ACCESS_CODES first,
	 * in their order, then those of the Google guest list when Google sign-in is on.
	 */
	const accessLabels = (): Set<string> => {
		staticLists("accessLabels");
		return new Set([...codes().values(), ...(google()?.guests.labels ?? [])]);
	};

	/** Whether `label` is someone who may be signed in now (a revoked label is not). */
	const isAccessLabel = (label: string) => accessLabels().has(label);

	/** The same question for every app, the static lists or the account directory. */
	const isLabel = async (label: string): Promise<boolean> =>
		directory ? directory.isLabel(label) : isAccessLabel(label);

	/** The name the connector's consent page shows for a label: the directory's, else the label. */
	const displayName = async (label: string): Promise<string> =>
		(await directory?.displayName?.(label)) ?? label;

	/** The labels in the order of ACCESS_CODES, then the Google-only ones (an app may take the first as its main owner). */
	const labelList = (): string[] => [...accessLabels()];

	/** The label a code opens, or null. */
	const labelForCode = (code: string): string | null =>
		codes().get(code.trim()) ?? null;

	/** The labels whose code is shorter than MIN_CODE_LENGTH (the codes themselves are never logged). */
	const weakAccessLabels = (): string[] =>
		[...codes()]
			.filter(([code]) => code.length < MIN_CODE_LENGTH)
			.map(([, label]) => label);

	/** At boot, in production: a warning for every access code too short to resist guessing. */
	function warnWeakAccessCodes() {
		if (!isProduction()) return;
		const weak = weakAccessLabels();
		if (weak.length)
			console.warn(
				`[access] ACCESS_CODES: the code of ${weak.join(", ")} is shorter than ${MIN_CODE_LENGTH} characters. Use a long random code (openssl rand -base64 18).`,
			);
	}

	function sign(payload: string) {
		return crypto
			.createHmac("sha256", sessionSecret())
			.update(payload)
			.digest("base64url");
	}

	/** The Set-Cookie value of a session for `label` (who it is was decided by the caller). */
	function issueCookie(label: string): string {
		const payload = Buffer.from(
			JSON.stringify({ l: label, e: Date.now() + maxAge * 1000 }),
		).toString("base64url");
		const value = `${payload}.${sign(payload)}`;
		const secure = secureCookies() ? "; Secure" : "";
		return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
	}

	/** The session of the label a code opens, or null for a wrong code. */
	function issue(code: string): { cookie: string; label: string } | null {
		const label = labelForCode(code);
		if (!label) return null;
		return { cookie: issueCookie(label), label };
	}

	const clearCookie = () =>
		`${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

	/** The access cookie's label and expiry when its signature holds and it has not expired; the label unchecked. */
	function verifyCookie(cookieHeader: string | null): AccessSession | null {
		if (!cookieHeader) return null;
		const raw = cookieHeader
			.split(";")
			.map((c) => c.trim())
			.find((c) => c.startsWith(`${COOKIE}=`))
			?.slice(COOKIE.length + 1);
		if (!raw) return null;
		const [payload, sig] = raw.split(".");
		if (!payload || !sig) return null;
		const expected = sign(payload);
		if (
			sig.length !== expected.length ||
			!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
		)
			return null;
		try {
			const { l, e } = JSON.parse(
				Buffer.from(payload, "base64url").toString(),
			) as { l: unknown; e: unknown };
			if (typeof l !== "string" || typeof e !== "number") return null;
			if (Date.now() > e) return null;
			return { label: l, expiresAt: e };
		} catch {
			return null;
		}
	}

	/** Who the access cookie says is signed in: a valid signature, not expired, a label still valid. */
	function readAccess(cookieHeader: string | null): { label: string } | null {
		staticLists("readAccess");
		const session = verifyCookie(cookieHeader);
		// a revoked code (removed from ACCESS_CODES) loses access
		if (!session || !isAccessLabel(session.label)) return null;
		return { label: session.label };
	}

	/**
	 * The same for every app (the static lists or the account directory): the session of a valid cookie
	 * whose label is still valid, with its expiry (an app may renew a cookie close to it), or null.
	 */
	async function readSession(
		cookieHeader: string | null,
	): Promise<AccessSession | null> {
		const session = verifyCookie(cookieHeader);
		if (!session || !(await isLabel(session.label))) return null;
		return session;
	}

	/** The signed-in label of an API request, or null. */
	const requestLabel = (request: Request) =>
		readAccess(request.headers.get("cookie"))?.label ?? null;

	// ---- /api/access ----

	const answer = jsonResponse;

	/**
	 * POST /api/access {code}: the cookie for a right code. Wrong codes are counted per client address
	 * (the one the host's edge saw, see http/rate-limit.ts) and from everyone together; an address over
	 * its count is refused before its code is looked at, so the limit cannot be used to test guesses.
	 */
	async function accessPost(request: Request) {
		const ip = clientIp(request);
		const blocked = accessCodeFailures.blockedBy(ip);
		if (blocked)
			return answer(
				429,
				{ error: blocked === "global" ? TOO_MANY.app : TOO_MANY.address },
				// the address window is 10 min; the app wide ceiling counts over the last hour
				{ "retry-after": blocked === "global" ? "3600" : "600" },
			);
		// the sign-in body is a few bytes: FORM_MAX at most, refused unread beyond
		const text = await readTextBody(request, FORM_MAX);
		if (text === null) return answer(413, { error: "Too large." });
		let code: unknown;
		try {
			code = (JSON.parse(text) as { code?: unknown } | null)?.code;
		} catch {}
		const res = typeof code === "string" && code ? issue(code) : null;
		if (res) {
			accessCodeFailures.clear(ip);
			return answer(
				200,
				{ ok: true, label: res.label },
				{ "set-cookie": res.cookie },
			);
		}
		accessCodeFailures.hit(ip);
		return answer(401, { error: "That code doesn’t work." });
	}

	/**
	 * GET /api/access: who is signed in on this browser ({ ok, label }), never cached. With Google sign-in
	 * on, `google: true` too, so the sign-in page shows its button (the answer is unchanged when off).
	 */
	function accessGet(request: Request) {
		const label = requestLabel(request);
		return Response.json(
			{
				ok: Boolean(label),
				label,
				...(googleEnabled() ? { google: true } : {}),
			},
			{ headers: { "cache-control": "private, no-store" } },
		);
	}

	/** DELETE /api/access: sign out. */
	const accessDelete = () =>
		answer(200, { ok: true }, { "set-cookie": clearCookie() });

	/**
	 * The handlers of the app's /api/access route: who is signed in (GET, the shell's check in the
	 * browser), sign in with an access code (POST), sign out (DELETE). Sign in and sign out come from a
	 * page of this site only (POST as JSON), never from a form or a fetch of another site.
	 */
	const handlers = {
		GET: ({ request }: { request: Request }) => accessGet(request),
		POST: ({ request }: { request: Request }) =>
			crossSiteRefusal(request, { json: true }) ?? accessPost(request),
		DELETE: ({ request }: { request: Request }) =>
			crossSiteRefusal(request, { json: false }) ?? accessDelete(),
	};

	return {
		COOKIE,
		accountDirectory: directory,
		accessCodeFailures,
		accessLabels,
		codesEnabled,
		displayName,
		google,
		googleEnabled,
		isAccessLabel,
		isLabel,
		labelList,
		labelForCode,
		weakAccessLabels,
		warnWeakAccessCodes,
		issueCookie,
		issue,
		clearCookie,
		readAccess,
		readSession,
		requestLabel,
		accessPost,
		accessGet,
		accessDelete,
		handlers,
	};
}

export type PlatformAccess = ReturnType<typeof createAccess>;
