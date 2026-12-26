// The app's server settings, from its environment: the public origin and the signing key. Every
// factory of the package takes this object, which also carries the environment reader.
//
//   export const config = createConfig(appEnv.platform);

import type { PlatformEnvReader } from "./env.server";

export function createConfig(env: PlatformEnvReader) {
	const isProduction = () => env("NODE_ENV") === "production";
	/** Relaxed only when the server positively runs under `vite dev`; anything else is production. */
	const isDev = () => env("NODE_ENV") === "development";

	/** The public origin: PUBLIC_URL, else Railway's domain, else the request's own origin (local). */
	function baseUrl(request: Request) {
		const publicUrl = env("PUBLIC_URL");
		if (publicUrl) return publicUrl.replace(/\/+$/, "");
		const railway = env("RAILWAY_PUBLIC_DOMAIN");
		if (railway) return `https://${railway}`;
		return new URL(request.url).origin;
	}

	/**
	 * Whether cookies carry Secure: always in production, except for an app that a person runs on their
	 * own computer (PUBLIC_URL is http on this machine). Safari drops a Secure cookie there, and the
	 * person would type the code again and again.
	 */
	const secureCookies = () =>
		isProduction() &&
		!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/?$/.test(
			env("PUBLIC_URL")?.trim() ?? "",
		);

	/**
	 * The HMAC key of everything the server signs (the access cookie, and any signature the app adds):
	 * SESSION_SECRET, required in production. `purpose` keeps one signature from passing for another
	 * ("bank-state" → "bank-state:<secret>").
	 */
	function sessionSecret(purpose?: string) {
		const s = env("SESSION_SECRET");
		let key = "dev-only-secret-change-me";
		if (s && s.length >= 16) key = s;
		else if (isProduction())
			throw new Error("SESSION_SECRET is required in production");
		return purpose ? `${purpose}:${key}` : key;
	}

	return {
		env,
		isProduction,
		isDev,
		baseUrl,
		secureCookies,
		sessionSecret,
	};
}

export type PlatformConfig = ReturnType<typeof createConfig>;
