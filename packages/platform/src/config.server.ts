// The app's server settings, from its environment: the public origin and the signing key. Every
// factory of the package takes this object, which also carries the environment reader.
//
//   export const config = createConfig(appEnv.platform);

import { isBuilt, type PlatformEnvReader } from "./env.server";

export function createConfig(env: PlatformEnvReader) {
	const isProduction = () => env("NODE_ENV") === "production";
	/** Relaxed only when the server positively runs under `vite dev`. */
	const isDev = () => env("NODE_ENV") === "development";

	/** The public origin: PUBLIC_URL, else Railway's domain, else the request's own origin (local). */
	function baseUrl(request: Request) {
		const publicUrl = env("PUBLIC_URL");
		if (publicUrl) return publicUrl.replace(/\/+$/, "");
		const railway = env("RAILWAY_PUBLIC_DOMAIN");
		if (railway) return `https://${railway}`;
		return new URL(request.url).origin;
	}

	/** The app of a person on their own computer: PUBLIC_URL is http on this machine. */
	const onThisComputer = () =>
		/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/?$/.test(
			env("PUBLIC_URL")?.trim() ?? "",
		);

	/**
	 * Whether cookies carry Secure: always in production, except on the person's own computer. Safari drops
	 * a Secure cookie there, and the person would type the code again and again.
	 */
	const secureCookies = () => isProduction() && !onThisComputer();

	/**
	 * The HMAC key of everything the server signs (the access cookie, and any signature the app adds):
	 * SESSION_SECRET. Only `vite dev` and a test do without one. `purpose` keeps one signature from passing for another
	 * ("bank-state" → "bank-state:<secret>").
	 */
	function sessionSecret(purpose?: string) {
		const s = env("SESSION_SECRET");
		let key = "dev-only-secret-change-me";
		if (s && s.length >= 16) key = s;
		else if (isBuilt(env)) throw new Error("SESSION_SECRET is required");
		return purpose ? `${purpose}:${key}` : key;
	}

	return {
		env,
		isProduction,
		isDev,
		/** a server that may be reached by others than whoever writes its code */
		isBuilt: () => isBuilt(env),
		baseUrl,
		onThisComputer,
		secureCookies,
		sessionSecret,
	};
}

export type PlatformConfig = ReturnType<typeof createConfig>;
