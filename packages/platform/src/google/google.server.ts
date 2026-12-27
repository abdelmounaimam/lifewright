// Sign in with Google: a second way to get the same session for the same label. The person's verified
// Google email is looked up in the guest list (GOOGLE_ACCOUNTS, google/settings.ts); the label it names
// gets the ordinary session cookie (access.issueCookie). No second identity: data, push subscriptions
// and MCP tokens stay the label's.
//
// OpenID Connect authorization code flow with PKCE (S256), state and nonce, scope "openid email", by
// openid-client: discovery, the code exchange and the ID token checks (signature against the provider's
// keys, issuer, audience, expiry, nonce). Nothing is written by hand but the cookie that carries the
// flow between the two routes.
//
//   GET /api/auth/google?next=/path      a signed HttpOnly cookie (10 minutes) holds state, nonce, PKCE
//                                        verifier and next; then the provider
//   GET /api/auth/google/callback        state against that cookie, code exchange, ID token, email ->
//                                        label, the session cookie, back to next
//
// Every refusal goes back to the sign-in page with a short code (?google_error=not_invited, the
// sentences are in google/errors.ts). The log names the reason, and the email of a refused account;
// never a code or a token. Off (the variables unset): both routes answer 404.
//
// An app with an account directory (access.server.ts) has no guest list: the scope adds "profile", and
// the whole identity (subject, email, whether it is verified, name, picture) goes to the directory,
// which answers the label of an existing account, of one it creates, or a refusal. The directory
// matches by subject first, then by verified email, and never by an unverified one.
//
//   export const google = createGoogleSignIn({ config, access });    // the app's platform.server.ts
//   createFileRoute("/api/auth/google")({ server: { handlers: google.startHandlers } })

import crypto from "node:crypto";

import * as oidc from "openid-client";
import { z } from "zod";

import type {
	AccountDecision,
	GoogleIdentity,
	PlatformAccess,
} from "../access.server";
import type { PlatformConfig } from "../config.server";
import { plainResponse } from "../http/json-body";
import { clientNetwork, createLimiter } from "../http/rate-limit";
import { sameSitePath } from "../same-site-path";
import {
	GOOGLE_CALLBACK_PATH,
	GOOGLE_ERROR_PARAM,
	type GoogleErrorCode,
} from "./errors";
import { type GoogleSettings, normalEmail } from "./settings";

/** How long a started sign-in may take before its cookie is refused. */
export const FLOW_TTL_MS = 10 * 60 * 1000;
export const SCOPE = "openid email";
/** With an account directory: the name and picture of a new account too. */
export const PROFILE_SCOPE = "openid email profile";

export type GoogleSignInOptions = {
	config: PlatformConfig;
	/** the session cookie of a label, who is a valid label, the settings, the app's accounts if it has them */
	access: Pick<
		PlatformAccess,
		"COOKIE" | "issueCookie" | "isLabel" | "google" | "accountDirectory"
	>;
	/** the app's sign-in page, where a refused attempt lands (default /signin) */
	signInPath?: string;
};

/** The flow's cookie, as signed: state, nonce, PKCE verifier, where to go, expiry (ms). */
const flowSchema = z.object({
	s: z.string().min(1),
	n: z.string().min(1),
	v: z.string().min(43),
	r: z.string(),
	e: z.number(),
});
type Flow = z.output<typeof flowSchema>;

/** What the sign-in needs from a validated ID token (subject, name and picture for a directory). */
const claimsSchema = z.object({
	email: z.string().min(3),
	email_verified: z.unknown().optional(),
	sub: z.string().min(1).max(255).optional(),
	name: z.string().max(200).optional(),
	picture: z.string().max(2000).optional(),
});

/** A picture the app may store and show: an https address, else none. */
const httpsUrl = (v: string | undefined) => {
	try {
		return v && new URL(v).protocol === "https:" ? v : null;
	} catch {
		return null;
	}
};

/** An error's kind for the log: its name and code, never what it carries. */
function reasonOf(err: unknown): string {
	if (!(err instanceof Error)) return "unknown error";
	const code =
		"code" in err && typeof err.code === "string" ? ` ${err.code}` : "";
	const cause =
		err.cause instanceof Error ? ` (${err.cause.message.slice(0, 120)})` : "";
	return `${err.name}${code}: ${err.message.slice(0, 160)}${cause}`;
}

function sameText(a: string, b: string) {
	const x = Buffer.from(a);
	const y = Buffer.from(b);
	return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function createGoogleSignIn(o: GoogleSignInOptions) {
	const { secureCookies, sessionSecret, baseUrl } = o.config;
	const signInPath = o.signInPath ?? "/signin";
	/** next to the session cookie, its own name: `food_access_google` */
	const COOKIE = `${o.access.COOKIE}_google`;

	const settings = () => o.access.google();
	const enabled = () => settings() !== null;
	const directory = o.access.accountDirectory;

	/**
	 * Attempts per client address: 30 per 10 minutes. A start counts, and so does a refused callback; a
	 * success forgets the address. No ceiling over every address: there is nothing to guess here, and
	 * anyone could reach it to keep people out.
	 */
	const attempts = createLimiter({
		name: "Google sign-in attempts",
		perKey: 30,
		windowMs: 10 * 60 * 1000,
	});

	// ---- the provider ----

	let provider: { key: string; config: Promise<oidc.Configuration> } | null =
		null;

	/** The provider's configuration (discovery), once per issuer and client; a failure is tried again. */
	function providerConfig(s: GoogleSettings) {
		const key = [s.issuer, s.clientId, s.clientSecret].join("\n");
		if (provider?.key === key) return provider.config;
		const issuer = new URL(s.issuer);
		// http is accepted only for an issuer on this machine (isIssuerUrl): a fake provider in tests
		const execute =
			issuer.protocol === "http:"
				? [oidc.allowInsecureRequests, oidc.enableNonRepudiationChecks]
				: [oidc.enableNonRepudiationChecks];
		const config = oidc.discovery(
			issuer,
			s.clientId,
			s.clientSecret,
			undefined,
			{ execute, timeout: 10 },
		);
		const entry = { key, config };
		provider = entry;
		config.catch(() => {
			if (provider === entry) provider = null;
		});
		return config;
	}

	// ---- the flow's cookie ----

	const sign = (payload: string) =>
		crypto
			.createHmac("sha256", sessionSecret("google-sign-in"))
			.update(payload)
			.digest("base64url");

	const cookieAttrs = () =>
		`Path=${GOOGLE_CALLBACK_PATH}; HttpOnly; SameSite=Lax${secureCookies() ? "; Secure" : ""}`;

	function flowCookie(flow: Flow) {
		const payload = Buffer.from(JSON.stringify(flow)).toString("base64url");
		return `${COOKIE}=${payload}.${sign(payload)}; ${cookieAttrs()}; Max-Age=${FLOW_TTL_MS / 1000}`;
	}

	const clearFlowCookie = () => `${COOKIE}=; ${cookieAttrs()}; Max-Age=0`;

	/** The flow this browser started: a valid signature, not expired; else null. */
	function readFlow(cookieHeader: string | null): Flow | null {
		const raw = (cookieHeader ?? "")
			.split(";")
			.map((c) => c.trim())
			.find((c) => c.startsWith(`${COOKIE}=`))
			?.slice(COOKIE.length + 1);
		const [payload, sig] = (raw ?? "").split(".");
		if (!payload || !sig || !sameText(sig, sign(payload))) return null;
		try {
			const parsed = flowSchema.safeParse(
				JSON.parse(Buffer.from(payload, "base64url").toString()),
			);
			if (!parsed.success || Date.now() > parsed.data.e) return null;
			return parsed.data;
		} catch {
			return null;
		}
	}

	// ---- responses ----

	const notFound = () => plainResponse(404, "Not found.");

	function redirect(location: string, cookies: string[]) {
		const headers = new Headers({
			location,
			"cache-control": "no-store",
			// the callback's address holds the code: never sent on to anyone
			"referrer-policy": "no-referrer",
		});
		for (const c of cookies) headers.append("set-cookie", c);
		return new Response(null, { status: 302, headers });
	}

	/** Back to the sign-in page with the code of what went wrong, and where the person was going. */
	function toSignIn(code: GoogleErrorCode, next: string, cookies: string[]) {
		const q = new URLSearchParams({ [GOOGLE_ERROR_PARAM]: code });
		if (next !== "/") q.set("redirect", next);
		return redirect(`${signInPath}?${q}`, cookies);
	}

	// ---- GET /api/auth/google ----

	async function start(request: Request): Promise<Response> {
		const s = settings();
		if (!s) return notFound();
		const base = baseUrl(request);
		const origin = new URL(base).origin;
		const next = sameSitePath(
			new URL(request.url).searchParams.get("next") ?? undefined,
			origin,
		);
		const ip = clientNetwork(request);
		if (attempts.blocked(ip)) return toSignIn("too_many", next, []);
		attempts.hit(ip);
		let config: oidc.Configuration;
		try {
			config = await providerConfig(s);
		} catch (err) {
			console.error(`[google] provider unavailable: ${reasonOf(err)}`);
			return toSignIn("unavailable", next, []);
		}
		const verifier = oidc.randomPKCECodeVerifier();
		const state = oidc.randomState();
		const nonce = oidc.randomNonce();
		const to = oidc.buildAuthorizationUrl(config, {
			redirect_uri: `${base}${GOOGLE_CALLBACK_PATH}`,
			scope: directory ? PROFILE_SCOPE : SCOPE,
			response_type: "code",
			code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
			code_challenge_method: "S256",
			state,
			nonce,
		});
		return redirect(to.href, [
			flowCookie({
				s: state,
				n: nonce,
				v: verifier,
				r: next,
				e: Date.now() + FLOW_TTL_MS,
			}),
		]);
	}

	// ---- GET /api/auth/google/callback ----

	async function callback(request: Request): Promise<Response> {
		const s = settings();
		if (!s) return notFound();
		const base = baseUrl(request);
		const origin = new URL(base).origin;
		const url = new URL(request.url);
		const ip = clientNetwork(request);
		const flow = readFlow(request.headers.get("cookie"));
		const next = flow ? sameSitePath(flow.r, origin) : "/";
		// the flow's cookie goes whatever happens: a callback is answered once
		const clear = [clearFlowCookie()];
		const refuse = (code: GoogleErrorCode, reason: string) => {
			attempts.hit(ip);
			console.warn(`[google] sign-in refused (${code}): ${reason}`);
			return toSignIn(code, next, clear);
		};
		if (attempts.blocked(ip)) return toSignIn("too_many", next, clear);

		const providerError = url.searchParams.get("error");
		if (providerError) {
			const kind = /^[a-z_]{1,40}$/.test(providerError)
				? providerError
				: "unreadable";
			return refuse(
				kind === "access_denied" ? "cancelled" : "failed",
				`the provider answered ${kind}`,
			);
		}
		// a login CSRF or a replayed callback: this browser holds no flow, or another one
		if (!flow) return refuse("expired", "no sign-in started on this browser");
		if (!sameText(url.searchParams.get("state") ?? "", flow.s))
			return refuse("expired", "the state does not match this browser's");

		let claims: unknown;
		try {
			const config = await providerConfig(s);
			// the address the provider sent the person back to, as registered (not the internal one)
			const current = new URL(`${base}${GOOGLE_CALLBACK_PATH}`);
			current.search = url.search;
			const tokens = await oidc.authorizationCodeGrant(config, current, {
				pkceCodeVerifier: flow.v,
				expectedState: flow.s,
				expectedNonce: flow.n,
				idTokenExpected: true,
			});
			claims = tokens.claims();
		} catch (err) {
			return refuse("failed", reasonOf(err));
		}
		const parsed = claimsSchema.safeParse(claims);
		if (!parsed.success) return refuse("failed", "no email in the ID token");
		const email = normalEmail(parsed.data.email);
		let label: string;
		if (directory) {
			if (!parsed.data.sub)
				return refuse("failed", "no subject in the ID token");
			const identity: GoogleIdentity = {
				subject: parsed.data.sub,
				email,
				emailVerified: parsed.data.email_verified === true,
				name: parsed.data.name?.trim() || null,
				picture: httpsUrl(parsed.data.picture),
			};
			let decision: AccountDecision;
			try {
				decision = await directory.fromGoogle(identity);
			} catch (err) {
				return refuse(
					"failed",
					`the account directory failed: ${reasonOf(err)}`,
				);
			}
			if ("refused" in decision)
				return refuse(decision.refused, decision.reason);
			label = decision.label;
		} else {
			if (parsed.data.email_verified !== true)
				return refuse("unverified", `the email of ${email} is not verified`);
			const listed = s.guests.byEmail.get(email);
			if (!listed || !(await o.access.isLabel(listed)))
				return refuse("not_invited", `${email} is not on the guest list`);
			label = listed;
		}
		attempts.clear(ip);
		console.log(`[google] signed in as ${label}`);
		return redirect(next, [...clear, o.access.issueCookie(label)]);
	}

	return {
		COOKIE,
		attempts,
		enabled,
		start,
		callback,
		/** the handlers of the app's /api/auth/google route */
		startHandlers: {
			GET: ({ request }: { request: Request }) => start(request),
		},
		/** the handlers of the app's /api/auth/google/callback route */
		callbackHandlers: {
			GET: ({ request }: { request: Request }) => callback(request),
		},
	};
}

export type PlatformGoogleSignIn = ReturnType<typeof createGoogleSignIn>;

export {
	GOOGLE_CALLBACK_PATH,
	GOOGLE_ERROR_PARAM,
	GOOGLE_ERRORS,
	GOOGLE_START_PATH,
	type GoogleErrorCode,
	googleErrorMessage,
	googleSignInHref,
} from "./errors";
